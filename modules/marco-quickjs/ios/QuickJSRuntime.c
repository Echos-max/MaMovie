#include "QuickJSRuntime.h"

#include "quickjs.h"

#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include "BundledScriptAssets.h"

/*
 * Conservative limits for the first embedded runtime.
 * Zero configuration values select these defaults.
 */
#define MARCO_DEFAULT_MEMORY_LIMIT (64U * 1024U * 1024U)
#define MARCO_MAX_MEMORY_LIMIT     (256U * 1024U * 1024U)
#define MARCO_DEFAULT_STACK_LIMIT  (256U * 1024U)
#define MARCO_MAX_STACK_LIMIT      (8U * 1024U * 1024U)

#define MARCO_MAX_SOURCE_LENGTH    (2U * 1024U * 1024U)
#define MARCO_MAX_PENDING_JOBS     10000U
#define MARCO_MAX_MODULE_COUNT     128U
#define MARCO_MAX_MODULE_BYTES     (8U * 1024U * 1024U)

#define MARCO_SESSION_IDLE         0
#define MARCO_SESSION_RUNNING      1
#define MARCO_SESSION_CANCELLED    2
#define MARCO_SESSION_DESTROYING   3

struct MarcoQuickJSSession {
    JSRuntime *runtime;
    JSContext *context;

    /*
     * State transitions:
     * IDLE -> RUNNING -> IDLE
     * IDLE -> RUNNING -> CANCELLED -> IDLE
     * IDLE -> DESTROYING
     *
     * DESTROYING prevents a new evaluation from starting.
     * Cancellation never touches QuickJS objects.
     */
    atomic_int state;

    uint64_t deadline_ns;
    MarcoQuickJSHTTPRequestHandler http_handler;
    void *http_context;
    size_t module_bytes_loaded;
    uint32_t module_count_loaded;
};

static uint64_t marco_monotonic_time_ns(void)
{
    struct timespec value;

    if (clock_gettime(CLOCK_MONOTONIC, &value) != 0) {
        return 0;
    }

    return ((uint64_t)value.tv_sec * 1000000000ULL)
        + (uint64_t)value.tv_nsec;
}

static bool marco_deadline_reached(
    const MarcoQuickJSSession *session
)
{
    uint64_t now;

    if (session == NULL) {
        return true;
    }

    /*
     * A zero deadline means no JavaScript evaluation is active yet.
     * Session creation evaluates the HTTP bootstrap after installing the
     * interrupt handler, so treating zero as expired prevents every
     * session from being created.
     */
    if (session->deadline_ns == 0) {
        return false;
    }

    now = marco_monotonic_time_ns();
    if (now == 0) {
        return true;
    }

    return now >= session->deadline_ns;
}

static int marco_interrupt_handler(
    JSContext *context,
    void *opaque
)
{
    MarcoQuickJSSession *session =
        (MarcoQuickJSSession *)opaque;

    (void)context;

    if (session == NULL) {
        return 1;
    }

    int state = atomic_load_explicit(
        &session->state,
        memory_order_acquire
    );

    if (state == MARCO_SESSION_CANCELLED) {
        return 1;
    }

    /* Initialization/bootstrap work is not subject to an eval deadline. */
    if (state != MARCO_SESSION_RUNNING) {
        return 0;
    }

    return marco_deadline_reached(session) ? 1 : 0;
}

static char *marco_copy_string(
    const char *value,
    size_t length
)
{
    char *copy;

    if (value == NULL) {
        return NULL;
    }

    if (length == SIZE_MAX) {
        return NULL;
    }

    copy = (char *)malloc(length + 1);

    if (copy == NULL) {
        return NULL;
    }

    if (length > 0) {
        memcpy(copy, value, length);
    }

    copy[length] = '\0';

    return copy;
}

static void marco_set_message(
    char **message_utf8,
    const char *message
)
{
    if (message_utf8 == NULL) {
        return;
    }

    free(*message_utf8);
    *message_utf8 = NULL;

    if (message != NULL) {
        *message_utf8 = marco_copy_string(
            message,
            strlen(message)
        );
    }
}

static void marco_set_exception_message(
    JSContext *context,
    char **message_utf8
)
{
    JSValue exception;
    const char *text;
    size_t length = 0;

    exception = JS_GetException(context);

    if (message_utf8 == NULL) {
        JS_FreeValue(context, exception);
        return;
    }

    free(*message_utf8);
    *message_utf8 = NULL;
    text = JS_ToCStringLen(context, &length, exception);

    if (text != NULL) {
        *message_utf8 = marco_copy_string(text, length);
        JS_FreeCString(context, text);
    }

    JS_FreeValue(context, exception);

    if (*message_utf8 == NULL) {
        marco_set_message(
            message_utf8,
            "JavaScript execution failed."
        );
    }
}

static MarcoQuickJSStatus marco_current_interrupt_status(
    const MarcoQuickJSSession *session
)
{
    if (atomic_load_explicit(
            &session->state,
            memory_order_acquire
        ) == MARCO_SESSION_CANCELLED) {
        return MARCO_QUICKJS_STATUS_CANCELLED;
    }

    if (marco_deadline_reached(session)) {
        return MARCO_QUICKJS_STATUS_TIMEOUT;
    }

    return MARCO_QUICKJS_STATUS_ERROR;
}

static bool marco_begin_evaluation(
    MarcoQuickJSSession *session
)
{
    int expected = MARCO_SESSION_IDLE;

    return atomic_compare_exchange_strong_explicit(
        &session->state,
        &expected,
        MARCO_SESSION_RUNNING,
        memory_order_acq_rel,
        memory_order_acquire
    );
}

static bool marco_end_evaluation(
    MarcoQuickJSSession *session
)
{
    int previous_state;

    /*
     * Clear the deadline before publishing IDLE. Otherwise a new
     * evaluation could start and have its deadline cleared by this one.
     */
    session->deadline_ns = 0;

    previous_state = atomic_exchange_explicit(
        &session->state,
        MARCO_SESSION_IDLE,
        memory_order_acq_rel
    );

    return previous_state == MARCO_SESSION_CANCELLED;
}


static JSValue marco_js_native_request(
    JSContext *context,
    JSValueConst this_value,
    int argc,
    JSValueConst *argv
)
{
    MarcoQuickJSSession *session =
        (MarcoQuickJSSession *)JS_GetContextOpaque(context);
    JSValue request_object = JS_UNDEFINED;
    JSValue options = JS_UNDEFINED;
    JSValue json_value = JS_UNDEFINED;
    const char *request_text = NULL;
    size_t request_length = 0;
    char *response_text = NULL;
    JSValue response_value = JS_UNDEFINED;

    (void)this_value;

    if (session == NULL || session->http_handler == NULL) {
        return JS_ThrowInternalError(
            context,
            "The native HTTP bridge is not available."
        );
    }

    if (argc < 1 || JS_IsNull(argv[0]) || JS_IsUndefined(argv[0])) {
        return JS_ThrowTypeError(context, "request URL is required.");
    }

    request_object = JS_NewObject(context);
    if (JS_IsException(request_object)) {
        return request_object;
    }

    JS_SetPropertyStr(
        context,
        request_object,
        "url",
        JS_ToString(context, argv[0])
    );

    options = JS_NewObject(context);
    if (!JS_IsException(options) && argc > 1 && JS_IsObject(argv[1])) {
        JSPropertyEnum *properties = NULL;
        uint32_t count = 0;
        if (JS_GetOwnPropertyNames(context, &properties, &count, argv[1], JS_GPN_STRING_MASK | JS_GPN_ENUM_ONLY) < 0) {
            JS_FreeValue(context, options);
            JS_FreeValue(context, request_object);
            return JS_EXCEPTION;
        }
        int failed = 0;
        for (uint32_t i=0; i<count; i++) {
            if (!failed && JS_SetProperty(context, options, properties[i].atom, JS_GetProperty(context, argv[1], properties[i].atom)) < 0) failed=1;
            JS_FreeAtom(context, properties[i].atom);
        }
        js_free(context, properties);
        if (failed) { JS_FreeValue(context, options); JS_FreeValue(context, request_object); return JS_EXCEPTION; }
    }

    if (JS_IsException(options)) {
        JS_FreeValue(context, request_object);
        return options;
    }

    if (session->deadline_ns != 0) {
        uint64_t now = marco_monotonic_time_ns();
        if (now == 0 || now >= session->deadline_ns) {
            JS_FreeValue(context, options); JS_FreeValue(context, request_object);
            return JS_ThrowInternalError(context, "HTTP request execution deadline exceeded");
        }
        double limit = (double)(session->deadline_ns-now)/1000000.0;
        if (limit > 20000) limit = 20000;
        JSValue value = JS_GetPropertyStr(context, options, "timeoutMs");
        if (JS_IsUndefined(value)) {
            JS_FreeValue(context, value);
            value = JS_GetPropertyStr(context, options, "timeout");
            double seconds = 0;
            if (!JS_IsUndefined(value) && JS_ToFloat64(context, &seconds, value)==0 && seconds > 0 && seconds*1000 < limit) limit=seconds*1000;
        } else {
            double milliseconds = 0;
            if (JS_ToFloat64(context, &milliseconds, value)==0 && milliseconds > 0 && milliseconds < limit) limit=milliseconds;
        }
        JS_FreeValue(context, value);
        JS_SetPropertyStr(context, options, "timeoutMs", JS_NewFloat64(context, limit));
    }
    JS_SetPropertyStr(context, request_object, "options", options);

    json_value = JS_JSONStringify(
        context,
        request_object,
        JS_UNDEFINED,
        JS_UNDEFINED
    );
    JS_FreeValue(context, request_object);

    if (JS_IsException(json_value)) {
        return json_value;
    }

    request_text = JS_ToCStringLen(context, &request_length, json_value);
    if (request_text == NULL) {
        JS_FreeValue(context, json_value);
        return JS_ThrowInternalError(
            context,
            "Unable to serialize the HTTP request."
        );
    }

    if (request_length > 256U * 1024U) {
        JS_FreeCString(context, request_text);
        JS_FreeValue(context, json_value);
        return JS_ThrowRangeError(
            context,
            "HTTP request description exceeds 256 KiB."
        );
    }

    if (session->http_handler(
            session->http_context,
            request_text,
            &response_text
        ) != 0 || response_text == NULL) {
        JS_FreeCString(context, request_text);
        JS_FreeValue(context, json_value);
        free(response_text);
        return JS_ThrowInternalError(
            context,
            "The native HTTP request failed."
        );
    }

    JS_FreeCString(context, request_text);
    JS_FreeValue(context, json_value);

    response_value = JS_ParseJSON(
        context,
        response_text,
        strlen(response_text),
        "marco-http-response.json"
    );
    free(response_text);

    return response_value;
}

/*
 * QuickJS ES Module loader. Static imports are fetched synchronously through
 * the same bounded native HTTP bridge used by Spider requests. QuickJS keeps
 * the compiled module graph in its own module table, so repeated imports are
 * not fetched again within a session.
 */
static bool marco_is_absolute_module_url(const char *value)
{
    return value != NULL && (
        strncmp(value, "https://", 8) == 0 ||
        strncmp(value, "http://", 7) == 0 ||
        strncmp(value, "assets://", 9) == 0
    );
}

static char *marco_normalize_url_path(const char *url)
{
    const char *scheme_end = strstr(url, "://");
    const char *path_start;
    const char *query_start;
    char *prefix = NULL;
    char *path = NULL;
    char *output = NULL;
    char **segments = NULL;
    size_t segment_count = 0;
    size_t segment_capacity = 0;
    size_t prefix_length;
    size_t path_length;
    size_t output_length;

    if (scheme_end == NULL) return NULL;
    path_start = strchr(scheme_end + 3, '/');
    query_start = strpbrk(scheme_end + 3, "?#");
    if (path_start == NULL || (query_start != NULL && query_start < path_start)) {
        path_start = query_start != NULL ? query_start : url + strlen(url);
    }
    prefix_length = (size_t)(path_start - url);
    prefix = (char *)malloc(prefix_length + 1);
    if (prefix == NULL) return NULL;
    memcpy(prefix, url, prefix_length);
    prefix[prefix_length] = '\0';

    query_start = strpbrk(path_start, "?#");
    path_length = query_start ? (size_t)(query_start - path_start) : strlen(path_start);
    path = (char *)malloc(path_length + 1);
    if (path == NULL) { free(prefix); return NULL; }
    memcpy(path, path_start, path_length);
    path[path_length] = '\0';

    char *cursor = path;
    while (*cursor == '/') cursor++;
    while (*cursor) {
        char *next = strchr(cursor, '/');
        size_t length = next ? (size_t)(next - cursor) : strlen(cursor);
        if (length == 1 && cursor[0] == '.') {
            /* ignore */
        } else if (length == 2 && cursor[0] == '.' && cursor[1] == '.') {
            if (segment_count > 0) segment_count--;
        } else if (length > 0) {
            if (segment_count == segment_capacity) {
                size_t next_capacity = segment_capacity == 0 ? 8 : segment_capacity * 2;
                char **next_segments = (char **)realloc(segments, next_capacity * sizeof(char *));
                if (next_segments == NULL) goto fail;
                segments = next_segments;
                segment_capacity = next_capacity;
            }
            segments[segment_count++] = cursor;
        }
        if (!next) break;
        *next = '\0';
        cursor = next + 1;
    }

    output_length = prefix_length + 2 + (query_start ? strlen(query_start) : 0);
    for (size_t index = 0; index < segment_count; index++) {
        output_length += strlen(segments[index]) + 1;
    }
    output = (char *)malloc(output_length + 1);
    if (output == NULL) goto fail;
    memcpy(output, prefix, prefix_length);
    size_t offset = prefix_length;
    output[offset++] = '/';
    for (size_t index = 0; index < segment_count; index++) {
        size_t length = strlen(segments[index]);
        memcpy(output + offset, segments[index], length);
        offset += length;
        if (index + 1 < segment_count) output[offset++] = '/';
    }
    if (segment_count > 0 && path_length > 0 && path_start[path_length - 1] == '/') {
        output[offset++] = '/';
    }
    if (query_start != NULL) {
        size_t length = strlen(query_start);
        memcpy(output + offset, query_start, length);
        offset += length;
    }
    output[offset] = '\0';
    free(segments);
    free(path);
    free(prefix);
    return output;

fail:
    free(output);
    free(segments);
    free(path);
    free(prefix);
    return NULL;
}

static const char marco_zip_module_root[] = "https://local-spider.invalid/";

static JSValue marco_module_helper(JSContext *context, const char *name,
                                       const char *first, const char *second)
{
    JSValue global = JS_GetGlobalObject(context);
    JSValue function = JS_GetPropertyStr(context, global, name);
    JS_FreeValue(context, global);
    if (JS_IsException(function)) return function;
    if (!JS_IsFunction(context, function)) {
        JS_FreeValue(context, function);
        return JS_UNDEFINED;
    }
    JSValue args[] = { JS_NewString(context, first), second ? JS_NewString(context, second) : JS_UNDEFINED };
    JSValue result = JS_IsException(args[0]) || JS_IsException(args[1])
        ? JS_EXCEPTION : JS_Call(context, function, JS_UNDEFINED, second ? 2 : 1, args);
    JS_FreeValue(context, args[0]);
    JS_FreeValue(context, args[1]);
    JS_FreeValue(context, function);
    return result;
}

static char *marco_module_normalize(
    JSContext *context,
    const char *module_base_name,
    const char *module_name,
    void *opaque
)
{
    MarcoQuickJSSession *session = (MarcoQuickJSSession *)opaque;
    char *combined = NULL;
    char *normalized = NULL;
    const char *base_path;
    const char *last_slash;
    size_t base_length;
    size_t name_length;

    if (session == NULL || module_name == NULL || module_name[0] == '\0') {
        JS_ThrowTypeError(context, "Invalid ES Module specifier.");
        return NULL;
    }

    if (strcmp(module_name, "catvod") == 0) return js_strdup(context, "assets://js/lib/marco-catvod.js");
    const char *aliases[][2] = {
        {"cat", "cat.js"}, {"cheerio", "cheerio.min.js"}, {"crypto-js", "crypto-js.js"},
        {"pako", "pako.min.js"}, {"jsencrypt", "jsencrypt.js"}, {"gbk", "gbk.js"}, {"similarity", "similarity.js"}
    };
    for (size_t i = 0; i < sizeof(aliases)/sizeof(aliases[0]); i++) {
        if (strcmp(module_name, aliases[i][0]) == 0) {
            char path[128]; snprintf(path, sizeof(path), "assets://js/lib/%s", aliases[i][1]);
            return js_strdup(context, path);
        }
    }
    if (strncmp(module_name, "assets://", 9) == 0) return js_strdup(context, module_name);
    if (module_base_name && strncmp(module_base_name, "assets://js/lib/", 16) == 0 && strncmp(module_name, "./", 2) == 0) {
        char path[256];
        if (strlen(module_name) < 200 && strchr(module_name + 2, '/') == NULL) {
            snprintf(path, sizeof(path), "assets://js/lib/%s", module_name + 2);
            return js_strdup(context, path);
        }
    }
    if (module_base_name && strncmp(module_base_name, marco_zip_module_root, sizeof(marco_zip_module_root) - 1) == 0) {
        JSValue resolved = marco_module_helper(context, "__marcoResolveZipModule", module_name, module_base_name);
        if (JS_IsException(resolved)) return NULL;
        if (JS_IsString(resolved)) {
            const char *url = JS_ToCString(context, resolved);
            char *result = NULL;
            if (url && strncmp(url, marco_zip_module_root, sizeof(marco_zip_module_root) - 1) == 0) {
                result = js_strdup(context, url);
            } else if (url) {
                JS_ThrowTypeError(context, "ZIP module resolver returned an invalid address.");
            }
            if (url) JS_FreeCString(context, url);
            JS_FreeValue(context, resolved);
            return result;
        }
        JS_FreeValue(context, resolved);
    }
    if (module_base_name) {
        JSValue redirected = marco_module_helper(context, "__marcoResolveRedirectedImport", module_name, module_base_name);
        if (JS_IsException(redirected)) return NULL;
        if (JS_IsString(redirected)) {
            const char *url = JS_ToCString(context, redirected);
            char *result = url ? js_strdup(context, url) : NULL;
            if (url) JS_FreeCString(context, url);
            JS_FreeValue(context, redirected);
            return result;
        }
        JS_FreeValue(context, redirected);
    }
    if (marco_is_absolute_module_url(module_name)) {
        combined = marco_copy_string(module_name, strlen(module_name));
    } else if (module_name[0] == '.' || module_name[0] == '/') {
        if (module_base_name == NULL || !marco_is_absolute_module_url(module_base_name)
            || strncmp(module_base_name, "assets://", 9) == 0) {
            JS_ThrowTypeError(context, "Relative module import requires an HTTP(S) module URL.");
            return NULL;
        }
        const char *scheme = strstr(module_base_name, "://");
        const char *authority = scheme + 3;
        const char *path_end = strpbrk(authority, "?#");
        if (path_end == NULL) path_end = module_base_name + strlen(module_base_name);
        base_path = memchr(authority, '/', (size_t)(path_end - authority));
        if (base_path == NULL) base_path = path_end;
        name_length = strlen(module_name);
        if (module_name[0] == '/' && module_name[1] == '/') {
            // A network-path reference inherits only the scheme, not the host.
            size_t scheme_length = (size_t)(scheme - module_base_name) + 1;
            combined = (char *)malloc(scheme_length + name_length + 1);
            if (combined != NULL) {
                memcpy(combined, module_base_name, scheme_length);
                memcpy(combined + scheme_length, module_name, name_length + 1);
            }
        } else if (module_name[0] == '/') {
            size_t origin_length = (size_t)(base_path - module_base_name);
            combined = (char *)malloc(origin_length + name_length + 1);
            if (combined != NULL) {
                memcpy(combined, module_base_name, origin_length);
                memcpy(combined + origin_length, module_name, name_length + 1);
            }
        } else {
            // Never use a slash from the query/fragment as a directory.
            last_slash = NULL;
            for (const char *cursor = base_path; cursor < path_end; cursor++) {
                if (*cursor == '/') last_slash = cursor;
            }
            base_length = last_slash != NULL
                ? (size_t)(last_slash - module_base_name) + 1
                : (size_t)(base_path - module_base_name);
            size_t separator = last_slash == NULL ? 1 : 0;
            combined = (char *)malloc(base_length + separator + name_length + 1);
            if (combined != NULL) {
                memcpy(combined, module_base_name, base_length);
                if (separator) combined[base_length] = '/';
                memcpy(combined + base_length + separator, module_name, name_length + 1);
            }
        }
    } else {
        JS_ThrowTypeError(context, "Bare ES Module imports are not supported: %s", module_name);
        return NULL;
    }

    if (combined == NULL) {
        JS_ThrowOutOfMemory(context);
        return NULL;
    }
    normalized = marco_normalize_url_path(combined);
    free(combined);
    if (normalized == NULL) {
        JS_ThrowOutOfMemory(context);
        return NULL;
    }
    if (strncmp(normalized, "http://", 7) != 0 && strncmp(normalized, "https://", 8) != 0) {
        free(normalized);
        JS_ThrowTypeError(context, "Only HTTP(S) ES Module URLs are supported.");
        return NULL;
    }

    char *result = (char *)js_malloc(context, strlen(normalized) + 1);
    if (result != NULL) strcpy(result, normalized);
    free(normalized);
    return result;
}

static int marco_set_module_metadata(JSContext *context, JSModuleDef *module, const char *url)
{
    JSValue metadata = JS_GetImportMeta(context, module);
    if (JS_IsException(metadata)) return -1;
    JSValue value = JS_NewString(context, url);
    int result = JS_IsException(value)
        ? -1 : JS_DefinePropertyValueStr(context, metadata, "url", value, JS_PROP_C_W_E);
    JS_FreeValue(context, metadata);
    return result;
}

static JSModuleDef *marco_module_loader(
    JSContext *context,
    const char *module_name,
    void *opaque
)
{
    MarcoQuickJSSession *session = (MarcoQuickJSSession *)opaque;
    JSValue request_argument = JS_UNDEFINED;
    JSValue response = JS_UNDEFINED;
    JSValue ok_value = JS_UNDEFINED;
    JSValue body_value = JS_UNDEFINED;
    JSValue meta_value = JS_UNDEFINED;
    const char *meta_url = NULL;
    const char *body = NULL;
    size_t body_length = 0;
    JSValue compiled = JS_UNDEFINED;
    JSModuleDef *module = NULL;
    char *message = NULL;

    if (session == NULL) {
        JS_ThrowInternalError(context, "The ES Module runtime is unavailable.");
        return NULL;
    }
    if (session->module_count_loaded >= MARCO_MAX_MODULE_COUNT) {
        JS_ThrowRangeError(context, "The ES Module count limit was reached.");
        return NULL;
    }

    if (strncmp(module_name, "assets://", 9) == 0) {
        for (size_t i = 0; i < sizeof(marco_assets)/sizeof(marco_assets[0]); i++) {
            if (strcmp(module_name, marco_assets[i].name) == 0) {
                body_value = JS_NewStringLen(context, marco_assets[i].body, marco_assets[i].size);
                if (JS_IsException(body_value)) goto cleanup;
                goto compile_body;
            }
        }
        JS_ThrowTypeError(context, "Bundled ES Module is unavailable: %s", module_name);
        goto cleanup;
    }
    if (strncmp(module_name, marco_zip_module_root, sizeof(marco_zip_module_root) - 1) == 0) {
        body_value = marco_module_helper(context, "__marcoReadZipModule", module_name, NULL);
        if (JS_IsException(body_value)) goto cleanup;
        if (JS_IsString(body_value)) goto compile_body;
        JS_FreeValue(context, body_value);
        body_value = JS_UNDEFINED;
        JSValue global = JS_GetGlobalObject(context);
        JSValue package = JS_GetPropertyStr(context, global, "__marcoZipModules");
        JS_FreeValue(context, global);
        if (JS_IsObject(package)) body_value = JS_GetPropertyStr(context, package, module_name);
        JS_FreeValue(context, package);
        if (JS_IsException(body_value)) goto cleanup;
        if (JS_IsString(body_value)) goto compile_body;
        JS_ThrowTypeError(context, "ZIP ES Module dependency not found: %s", module_name);
        goto cleanup;
    }
    JSValue checked = marco_module_helper(context, "__marcoRememberRemoteModule", module_name, NULL);
    if (JS_IsException(checked)) goto cleanup;
    request_argument = JS_IsString(checked) ? JS_DupValue(context, checked) : JS_NewString(context, module_name);
    JS_FreeValue(context, checked);
    if (JS_IsException(request_argument)) goto cleanup;
    JSValue options = JS_NewObject(context);
    if (JS_IsException(options)) goto cleanup;
    JS_SetPropertyStr(context, options, "method", JS_NewString(context, "GET"));
    uint64_t remaining_ms = 20000;
    if (session->deadline_ns != 0) {
        uint64_t now = marco_monotonic_time_ns();
        if (now == 0 || now >= session->deadline_ns) {
            JS_FreeValue(context, options);
            JS_ThrowInternalError(context, "ES Module loading exceeded the execution deadline.");
            goto cleanup;
        }
        uint64_t available_ms = (session->deadline_ns - now) / 1000000ULL;
        if (available_ms < remaining_ms) remaining_ms = available_ms;
    }
    if (remaining_ms < 1) remaining_ms = 1;
    JS_SetPropertyStr(context, options, "timeoutMs", JS_NewInt32(context, (int32_t)remaining_ms));
    JSValue global_object = JS_GetGlobalObject(context);
    JSValue default_headers = JS_GetPropertyStr(context, global_object, "__marcoDependencyHeaders");
    if (JS_IsObject(default_headers)) {
        JS_SetPropertyStr(context, options, "cookies", JS_FALSE);
    } else {
        JS_FreeValue(context, default_headers);
        default_headers = JS_GetPropertyStr(context, global_object, "__marcoDefaultHeaders");
    }
    if (JS_IsObject(default_headers)) {
        JS_SetPropertyStr(context, options, "headers", JS_DupValue(context, default_headers));
    }
    JS_FreeValue(context, default_headers);
    JS_FreeValue(context, global_object);
    JSValue arguments[2] = { request_argument, options };
    response = marco_js_native_request(context, JS_UNDEFINED, 2, arguments);
    JS_FreeValue(context, request_argument);
    JS_FreeValue(context, options);
    request_argument = JS_UNDEFINED;
    if (JS_IsException(response)) goto cleanup;

    ok_value = JS_GetPropertyStr(context, response, "ok");
    if (JS_ToBool(context, ok_value) <= 0) {
        JSValue error_value = JS_GetPropertyStr(context, response, "error");
        const char *error_text = JS_ToCString(context, error_value);
        JS_ThrowInternalError(context, "Unable to load ES Module %s: %s", module_name,
            error_text != NULL ? error_text : "HTTP request failed");
        if (error_text != NULL) JS_FreeCString(context, error_text);
        JS_FreeValue(context, error_value);
        goto cleanup;
    }
    JSValue final_value = JS_GetPropertyStr(context, response, "url");
    if (JS_IsString(final_value)) {
        const char *final_url = JS_ToCString(context, final_value);
        if (final_url) {
            meta_value = marco_module_helper(context, "__marcoRememberRemoteModule", module_name, final_url);
            JS_FreeCString(context, final_url);
        }
    }
    JS_FreeValue(context, final_value);
    if (JS_IsException(meta_value)) goto cleanup;
    if (JS_IsString(meta_value)) {
        meta_url = JS_ToCString(context, meta_value);
        if (!meta_url) goto cleanup;
    }
    body_value = JS_GetPropertyStr(context, response, "body");
compile_body:
    body = JS_ToCStringLen(context, &body_length, body_value);
    if (body == NULL) goto cleanup;
    if (body_length == 0 || body_length > MARCO_MAX_SOURCE_LENGTH
        || session->module_bytes_loaded > MARCO_MAX_MODULE_BYTES - body_length) {
        JS_ThrowRangeError(context, "ES Module source is empty or exceeds the module size budget.");
        goto cleanup;
    }

    compiled = JS_Eval(
        context,
        body,
        body_length,
        module_name,
        JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY
    );
    if (JS_IsException(compiled)) goto cleanup;
    if (!JS_IsModule(compiled)) {
        JS_ThrowInternalError(context, "QuickJS did not compile the dependency as a module.");
        goto cleanup;
    }
    module = (JSModuleDef *)JS_VALUE_GET_PTR(compiled);
    if (marco_set_module_metadata(context, module, meta_url ? meta_url : module_name) < 0) {
        module = NULL;
        goto cleanup;
    }
    session->module_bytes_loaded += body_length;
    session->module_count_loaded++;
    JS_FreeValue(context, compiled);
    compiled = JS_UNDEFINED;

cleanup:
    if (body != NULL) JS_FreeCString(context, body);
    if (meta_url) JS_FreeCString(context, meta_url);
    JS_FreeValue(context, meta_value);
    JS_FreeValue(context, request_argument);
    JS_FreeValue(context, response);
    JS_FreeValue(context, ok_value);
    JS_FreeValue(context, body_value);
    JS_FreeValue(context, compiled);
    free(message);
    return module;
}

static void marco_dynamic_import(
    JSContext *context,
    const char *module_base_name,
    const char *module_name,
    JSValue token,
    JSValueConst attributes,
    void *opaque
)
{
    (void)opaque;
    JSValue promise = JS_LoadModule(
        context,
        module_base_name,
        module_name,
        attributes
    );
    if (JS_IsException(promise)) {
        JSValue exception = JS_GetException(context);
        JS_FinishDynamicImport(
            context,
            token,
            JS_EXCEPTION,
            exception
        );
    } else {
        JS_FinishDynamicImport(
            context,
            token,
            promise,
            JS_UNDEFINED
        );
    }
}

static JSValue marco_random_bytes(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self;
    int32_t count;
    if (argc != 1 || JS_ToInt32(ctx, &count, argv[0]) < 0 || count < 1 || count > 65536)
        return JS_ThrowRangeError(ctx, "Invalid random byte count");
    uint8_t bytes[65536];
    arc4random_buf(bytes, (size_t)count);
    JSValue buffer = JS_NewArrayBufferCopy(ctx, bytes, (size_t)count);
    if (JS_IsException(buffer)) return buffer;
    JSValue result = JS_NewTypedArray(ctx, 1, &buffer, JS_TYPED_ARRAY_UINT8);
    JS_FreeValue(ctx, buffer);
    return result;
}

static const char marco_http_bootstrap[] =
    "(function(){"
    "globalThis.__marcoNativeModules=true;"
    "globalThis.crypto={getRandomValues:function(array){const bytes=__marcoRandomBytes(array.byteLength);new Uint8Array(array.buffer,array.byteOffset,array.byteLength).set(bytes);return array;}};"
    "const timers=new Map();let nextTimer=0;"
    "function schedule(fn,delay,repeat,args){if(typeof fn!=='function')throw TypeError('timer callback');"
    "if(timers.size>=256)throw RangeError('timer limit');"
    "delay=Math.max(1,Math.min(2147483647,Number(delay)||0));const id=++nextTimer;"
    "timers.set(id,{fn,args,delay,repeat,due:Date.now()+delay});return id;}"
    "globalThis.setTimeout=(fn,delay,...args)=>schedule(fn,delay,false,args);"
    "globalThis.setInterval=(fn,delay,...args)=>schedule(fn,delay,true,args);"
    "globalThis.clearTimeout=globalThis.clearInterval=id=>timers.delete(id);"
    "globalThis.__marcoTickTimers=()=>{let wait=-1;const now=Date.now();"
    "for(const [id,t] of timers){if(t.due<=now){if(t.repeat)t.due=now+t.delay;else timers.delete(id);t.fn(...t.args);return 0;}"
    "const d=t.due-now;wait=wait<0?d:Math.min(wait,d);}return wait;};"
    "globalThis.__marcoClearTimers=()=>timers.clear();"
    "const nativeRequest=globalThis.__marcoNativeRequest;"
    "function withDefaults(init){const options=Object.assign({},init||{});"
    "options.headers=Object.assign({},globalThis.__marcoDefaultHeaders||{},options.headers||{});"
    "return options;}"
    "function makeResponse(url,init){"
    "const raw=nativeRequest(String(url),withDefaults(init));"
    "const headers=raw.headers||{};"
    "return {ok:!!raw.ok,status:raw.status||0,statusText:raw.statusText||'',"
    "url:raw.url||String(url),headers:{get:function(name){"
    "const key=String(name).toLowerCase();"
    "for(const k of Object.keys(headers)){if(k.toLowerCase()===key)return headers[k];}"
    "return null;}},text:function(){return Promise.resolve(raw.body||'');},"
    "json:function(){return Promise.resolve(JSON.parse(raw.body||'null'));}};"
    "}"
    "globalThis.fetch=function(url,init){return Promise.resolve(makeResponse(url,init));};"
    "globalThis.request=function(url,options){const r=nativeRequest(String(url),withDefaults(options));"
    "if(!r.ok)throw new Error(r.error||('HTTP '+(r.status||0)));return r.body||'';};"
    "globalThis.req=function(url,options){const r=nativeRequest(String(url),withDefaults(options));"
    "return {content:r.body||'',statusCode:r.status||0,"
    "headers:r.headers||{},url:r.url||String(url)};};"
    "globalThis.get=function(url,headers){return globalThis.request(url,{method:'GET',headers:headers||{}});};"
    "globalThis.post=function(url,body,headers){return globalThis.request(url,{method:'POST',body:body,headers:headers||{}});};"
    "})();";

MarcoQuickJSSession *MarcoQuickJSCreateSession(
    size_t memory_limit_bytes,
    size_t stack_limit_bytes
)
{
    MarcoQuickJSSession *session;

    if (memory_limit_bytes == 0) {
        memory_limit_bytes = MARCO_DEFAULT_MEMORY_LIMIT;
    }

    if (stack_limit_bytes == 0) {
        stack_limit_bytes = MARCO_DEFAULT_STACK_LIMIT;
    }

    if (memory_limit_bytes > MARCO_MAX_MEMORY_LIMIT
        || stack_limit_bytes > MARCO_MAX_STACK_LIMIT) {
        return NULL;
    }

    session = (MarcoQuickJSSession *)calloc(
        1,
        sizeof(MarcoQuickJSSession)
    );

    if (session == NULL) {
        return NULL;
    }

    atomic_init(&session->state, MARCO_SESSION_IDLE);

    session->runtime = JS_NewRuntime();

    if (session->runtime == NULL) {
        free(session);
        return NULL;
    }

    /*
     * Do not allow scripts to block the runtime worker with Atomics.wait().
     */
    JS_SetCanBlock(session->runtime, false);

    JS_SetMemoryLimit(
        session->runtime,
        memory_limit_bytes
    );

    JS_SetMaxStackSize(
        session->runtime,
        stack_limit_bytes
    );

    JS_SetInterruptHandler(
        session->runtime,
        marco_interrupt_handler,
        session
    );

    session->context = JS_NewContext(session->runtime);

    if (session->context == NULL) {
        JS_FreeRuntime(session->runtime);
        free(session);
        return NULL;
    }

    JS_UpdateStackTop(session->runtime);
    JS_SetContextOpaque(session->context, session);
    JS_SetModuleLoaderFunc(session->runtime, marco_module_normalize, marco_module_loader, session);
    JS_SetDynamicImportFunc(session->runtime, marco_dynamic_import, session);

    JSValue global = JS_GetGlobalObject(session->context);
    JS_SetPropertyStr(
        session->context,
        global,
        "__marcoNativeRequest",
        JS_NewCFunction(
            session->context,
            marco_js_native_request,
            "__marcoNativeRequest",
            2
        )
    );
    JS_SetPropertyStr(session->context, global, "__marcoRandomBytes", JS_NewCFunction(session->context, marco_random_bytes, "__marcoRandomBytes", 1));
    JS_FreeValue(session->context, global);

    JSValue bootstrap_result = JS_Eval(
        session->context,
        marco_http_bootstrap,
        sizeof(marco_http_bootstrap) - 1,
        "marco-http-bootstrap.js",
        JS_EVAL_TYPE_GLOBAL
    );
    if (JS_IsException(bootstrap_result)) {
        JS_FreeValue(session->context, bootstrap_result);
        JS_FreeContext(session->context);
        JS_FreeRuntime(session->runtime);
        free(session);
        return NULL;
    }
    JS_FreeValue(session->context, bootstrap_result);

    return session;
}

void MarcoQuickJSSetHTTPRequestHandler(
    MarcoQuickJSSession *session,
    MarcoQuickJSHTTPRequestHandler handler,
    void *context
)
{
    if (session == NULL) {
        return;
    }

    session->http_handler = handler;
    session->http_context = context;
}

static MarcoQuickJSStatus marco_quickjs_evaluate_internal(
    MarcoQuickJSSession *session,
    const char *source,
    size_t source_length,
    uint64_t timeout_ms,
    const char *filename,
    bool is_module,
    char **result_utf8,
    char **message_utf8
)
{
    char *source_copy = NULL;
    JSValue evaluation_result = JS_UNDEFINED;
    JSValue json_result = JS_UNDEFINED;
    bool has_evaluation_result = false;
    bool has_json_result = false;
    const char *result_text = NULL;
    size_t result_length = 0;
    uint64_t now;
    uint64_t timeout_ns;
    uint32_t executed_jobs = 0;
    JSContext *job_context = NULL;
    MarcoQuickJSStatus status = MARCO_QUICKJS_STATUS_ERROR;

    if (result_utf8 != NULL) {
        *result_utf8 = NULL;
    }

    if (message_utf8 != NULL) {
        *message_utf8 = NULL;
    }

    if (session == NULL
        || session->runtime == NULL
        || session->context == NULL
        || source == NULL
        || timeout_ms == 0
        || source_length > MARCO_MAX_SOURCE_LENGTH
        || memchr(source, '\0', source_length) != NULL) {
        marco_set_message(
            message_utf8,
            "Invalid QuickJS evaluation arguments."
        );

        return MARCO_QUICKJS_STATUS_INVALID_ARGUMENT;
    }

    if (!marco_begin_evaluation(session)) {
        marco_set_message(
            message_utf8,
            "The QuickJS session is already executing."
        );

        return MARCO_QUICKJS_STATUS_BUSY;
    }

    now = marco_monotonic_time_ns();

    if (now == 0) {
        if (marco_end_evaluation(session)) {
            marco_set_message(
                message_utf8,
                "JavaScript execution was cancelled."
            );
            return MARCO_QUICKJS_STATUS_CANCELLED;
        }

        marco_set_message(
            message_utf8,
            "Unable to read the monotonic clock."
        );
        return MARCO_QUICKJS_STATUS_ERROR;
    }

    if (timeout_ms > UINT64_MAX / 1000000ULL) {
        timeout_ns = UINT64_MAX;
    } else {
        timeout_ns = timeout_ms * 1000000ULL;
    }

    if (timeout_ns > UINT64_MAX - now) {
        session->deadline_ns = UINT64_MAX;
    } else {
        session->deadline_ns = now + timeout_ns;
    }

    source_copy = marco_copy_string(source, source_length);

    if (source_copy == NULL) {
        marco_set_message(
            message_utf8,
            "Unable to allocate the JavaScript source buffer."
        );

        status = MARCO_QUICKJS_STATUS_OUT_OF_MEMORY;
        goto cleanup;
    }

    /*
     * The runtime may have been created on a different worker thread.
     * Refresh its stack boundary before executing JavaScript.
     */
    JS_UpdateStackTop(session->runtime);

    if (is_module) {
        JSValue compiled_module = JS_Eval(
            session->context,
            source_copy,
            source_length,
            filename,
            JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY
        );
        if (JS_IsException(compiled_module)) {
            evaluation_result = compiled_module;
        } else if (!JS_IsModule(compiled_module)) {
            JS_FreeValue(session->context, compiled_module);
            evaluation_result = JS_ThrowInternalError(
                session->context,
                "QuickJS did not compile the entry source as an ES Module."
            );
        } else {
            JSModuleDef *module_definition = (JSModuleDef *)JS_VALUE_GET_PTR(compiled_module);
            if (marco_set_module_metadata(session->context, module_definition, filename) < 0) {
                JS_FreeValue(session->context, compiled_module);
                evaluation_result = JS_EXCEPTION;
            } else {
                evaluation_result = JS_EvalFunction(session->context, compiled_module);
            }
            if (!JS_IsException(evaluation_result)) {
                JSValue module_namespace = JS_GetModuleNamespace(
                    session->context,
                    module_definition
                );
                if (JS_IsException(module_namespace)) {
                    JS_FreeValue(session->context, evaluation_result);
                    evaluation_result = module_namespace;
                } else {
                    JSValue global_object = JS_GetGlobalObject(session->context);
                    JS_SetPropertyStr(
                        session->context,
                        global_object,
                        "__marcoModuleNamespace",
                        module_namespace
                    );
                    JS_FreeValue(session->context, global_object);
                }
            }
        }
    } else {
        evaluation_result = JS_Eval(
            session->context,
            source_copy,
            source_length,
            filename,
            JS_EVAL_TYPE_GLOBAL
        );
    }
    has_evaluation_result = true;

    free(source_copy);
    source_copy = NULL;

    if (JS_IsException(evaluation_result)) {
        status = marco_current_interrupt_status(session);

        if (status == MARCO_QUICKJS_STATUS_ERROR) {
            marco_set_exception_message(
                session->context,
                message_utf8
            );
        } else {
            marco_set_message(
                message_utf8,
                status == MARCO_QUICKJS_STATUS_CANCELLED
                    ? "JavaScript execution was cancelled."
                    : "JavaScript execution timed out."
            );
        }

        goto cleanup;
    }

    /*
     * Drain Promise microtasks synchronously.
     * The interrupt handler enforces the same deadline inside jobs.
     */
    while (JS_IsJobPending(session->runtime) || (JS_IsPromise(evaluation_result) && JS_PromiseState(session->context, evaluation_result) == JS_PROMISE_PENDING)) {
        int job_result;

        if (atomic_load_explicit(
                &session->state,
                memory_order_acquire
            ) == MARCO_SESSION_CANCELLED
            || marco_deadline_reached(session)) {
            status = marco_current_interrupt_status(session);

            marco_set_message(
                message_utf8,
                status == MARCO_QUICKJS_STATUS_CANCELLED
                    ? "JavaScript execution was cancelled."
                    : "JavaScript execution timed out."
            );

            goto cleanup;
        }

        if (executed_jobs >= MARCO_MAX_PENDING_JOBS) {
            marco_set_message(
                message_utf8,
                "The Promise job execution limit was reached."
            );

            status = MARCO_QUICKJS_STATUS_ERROR;
            goto cleanup;
        }

        if (!JS_IsJobPending(session->runtime)) {
            JSValue global = JS_GetGlobalObject(session->context);
            JSValue tick = JS_GetPropertyStr(session->context, global, "__marcoTickTimers");
            JSValue result = JS_Call(session->context, tick, JS_UNDEFINED, 0, NULL);
            JS_FreeValue(session->context, tick);
            JS_FreeValue(session->context, global);
            int32_t delay = -1;
            if (JS_IsException(result) || JS_ToInt32(session->context, &delay, result) < 0) {
                JS_FreeValue(session->context, result);
                status = marco_current_interrupt_status(session);
                marco_set_exception_message(session->context, message_utf8);
                goto cleanup;
            }
            JS_FreeValue(session->context, result);
            if (delay < 0) break;
            if (delay > 0) {
                struct timespec pause = {0, (delay > 10 ? 10 : delay) * 1000000L};
                nanosleep(&pause, NULL);
            } else {
                executed_jobs++;
            }
            continue;
        }
        job_context = NULL;

        job_result = JS_ExecutePendingJob(
            session->runtime,
            &job_context
        );

        if (job_result < 0) {
            status = marco_current_interrupt_status(session);

            if (status == MARCO_QUICKJS_STATUS_ERROR
                && job_context != NULL) {
                marco_set_exception_message(
                    job_context,
                    message_utf8
                );
            } else {
                marco_set_message(
                    message_utf8,
                    status == MARCO_QUICKJS_STATUS_CANCELLED
                        ? "Promise job execution was cancelled."
                        : "Promise job execution timed out."
                );
            }

            goto cleanup;
        }

        if (job_result == 0) {
            break;
        }

        executed_jobs++;
    }

    if (atomic_load_explicit(
            &session->state,
            memory_order_acquire
        ) == MARCO_SESSION_CANCELLED
        || marco_deadline_reached(session)) {
        status = marco_current_interrupt_status(session);

        marco_set_message(
            message_utf8,
            status == MARCO_QUICKJS_STATUS_CANCELLED
                ? "JavaScript execution was cancelled."
                : "JavaScript execution timed out."
        );

        goto cleanup;
    }

    /*
     * Spider entry points are commonly async functions. Since native HTTP
     * requests are completed synchronously on the dedicated runtime queue,
     * their Promise chains can settle within the current evaluation.
     */
    if (JS_IsPromise(evaluation_result)) {
        JSPromiseStateEnum promise_state = JS_PromiseState(
            session->context,
            evaluation_result
        );

        if (promise_state == JS_PROMISE_PENDING) {
            marco_set_message(
                message_utf8,
                "The JavaScript result is still pending. No scheduled timer or native job can resolve it."
            );
            status = MARCO_QUICKJS_STATUS_ERROR;
            goto cleanup;
        }

        if (promise_state == JS_PROMISE_REJECTED) {
            JSValue rejection = JS_PromiseResult(
                session->context,
                evaluation_result
            );
            const char *rejection_text = JS_ToCString(
                session->context,
                rejection
            );
            marco_set_message(
                message_utf8,
                rejection_text != NULL ? rejection_text : "JavaScript Promise rejected."
            );
            if (rejection_text != NULL) {
                JS_FreeCString(session->context, rejection_text);
            }
            JS_FreeValue(session->context, rejection);
            status = MARCO_QUICKJS_STATUS_ERROR;
            goto cleanup;
        }

        if (promise_state == JS_PROMISE_FULFILLED) {
            JSValue fulfilled = JS_PromiseResult(
                session->context,
                evaluation_result
            );
            JS_FreeValue(session->context, evaluation_result);
            evaluation_result = fulfilled;
        }
    }

    /*
     * Return structured JSON rather than JavaScript's default object
     * string representation. The returned buffer is independently owned
     * by the caller and contains a complete JSON value.
     */
    if (result_utf8 != NULL) {
        json_result = JS_JSONStringify(
            session->context,
            evaluation_result,
            JS_UNDEFINED,
            JS_UNDEFINED
        );
        has_json_result = true;

        if (JS_IsException(json_result)) {
            status = marco_current_interrupt_status(session);

            if (status == MARCO_QUICKJS_STATUS_ERROR) {
                marco_set_exception_message(
                    session->context,
                    message_utf8
                );
            } else {
                marco_set_message(
                    message_utf8,
                    status == MARCO_QUICKJS_STATUS_CANCELLED
                        ? "JavaScript execution was cancelled."
                        : "JavaScript execution timed out."
                );
            }

            goto cleanup;
        }

        /*
         * JSON.stringify(undefined), functions and symbols returns
         * undefined. Normalize these top-level results to JSON null.
         */
        if (JS_IsUndefined(json_result)) {
            *result_utf8 = marco_copy_string("null", 4);
        } else {
            result_text = JS_ToCStringLen(
                session->context,
                &result_length,
                json_result
            );

            if (result_text == NULL) {
                status = MARCO_QUICKJS_STATUS_ERROR;

                marco_set_exception_message(
                    session->context,
                    message_utf8
                );

                goto cleanup;
            }

            *result_utf8 = marco_copy_string(
                result_text,
                result_length
            );

            JS_FreeCString(
                session->context,
                result_text
            );
            result_text = NULL;
        }

        if (*result_utf8 == NULL) {
            status = MARCO_QUICKJS_STATUS_OUT_OF_MEMORY;

            marco_set_message(
                message_utf8,
                "Unable to allocate the JSON result buffer."
            );

            goto cleanup;
        }
    }

    status = MARCO_QUICKJS_STATUS_OK;

cleanup:
    if (source_copy != NULL) {
        free(source_copy);
    }

    if (has_json_result) {
        JS_FreeValue(
            session->context,
            json_result
        );
    }

    if (has_evaluation_result) {
        JS_FreeValue(
            session->context,
            evaluation_result
        );
    }

    if (marco_end_evaluation(session)) {
        status = MARCO_QUICKJS_STATUS_CANCELLED;
        marco_set_message(
            message_utf8,
            "JavaScript execution was cancelled."
        );
    }

    if (status != MARCO_QUICKJS_STATUS_OK
        && result_utf8 != NULL
        && *result_utf8 != NULL) {
        free(*result_utf8);
        *result_utf8 = NULL;
    }

    return status;
}

MarcoQuickJSStatus MarcoQuickJSEvaluate(
    MarcoQuickJSSession *session,
    const char *source,
    size_t source_length,
    uint64_t timeout_ms,
    char **result_utf8,
    char **message_utf8
)
{
    return marco_quickjs_evaluate_internal(
        session, source, source_length, timeout_ms,
        "marco-source.js", false, result_utf8, message_utf8
    );
}

MarcoQuickJSStatus MarcoQuickJSEvaluateModule(
    MarcoQuickJSSession *session,
    const char *source,
    size_t source_length,
    const char *module_url,
    uint64_t timeout_ms,
    char **result_utf8,
    char **message_utf8
)
{
    if (module_url == NULL ||
        (strncmp(module_url, "https://", 8) != 0 &&
         strncmp(module_url, "http://", 7) != 0)) {
        marco_set_message(message_utf8, "ES Module entry URL must use HTTP or HTTPS.");
        return MARCO_QUICKJS_STATUS_INVALID_ARGUMENT;
    }
    return marco_quickjs_evaluate_internal(
        session, source, source_length, timeout_ms,
        module_url, true, result_utf8, message_utf8
    );
}

void MarcoQuickJSCancel(
    MarcoQuickJSSession *session
)
{
    int expected = MARCO_SESSION_RUNNING;

    if (session == NULL) {
        return;
    }

    /*
     * Cancellation only changes the atomic state.
     * It never calls QuickJS APIs or frees runtime resources.
     */
    atomic_compare_exchange_strong_explicit(
        &session->state,
        &expected,
        MARCO_SESSION_CANCELLED,
        memory_order_acq_rel,
        memory_order_acquire
    );
}

void MarcoQuickJSDestroySession(
    MarcoQuickJSSession *session
)
{
    int expected = MARCO_SESSION_IDLE;

    if (session == NULL) {
        return;
    }

    /*
     * Atomically claim an idle session before releasing its resources.
     * Evaluate can no longer transition IDLE to RUNNING after this CAS.
     *
     * The host must still serialize all API calls against destruction:
     * no C state flag can make a concurrently freed raw pointer safe.
     */
    if (!atomic_compare_exchange_strong_explicit(
            &session->state,
            &expected,
            MARCO_SESSION_DESTROYING,
            memory_order_acq_rel,
            memory_order_acquire
        )) {
        return;
    }

    if (session->context != NULL) {
        JS_FreeContext(session->context);
        session->context = NULL;
    }

    if (session->runtime != NULL) {
        JS_FreeRuntime(session->runtime);
        session->runtime = NULL;
    }

    free(session);
}

void MarcoQuickJSFreeString(char *value)
{
    free(value);
}
