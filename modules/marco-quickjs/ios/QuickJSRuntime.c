#include "QuickJSRuntime.h"

#include "quickjs.h"

#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/*
 * Conservative limits for the first embedded runtime.
 * Zero configuration values select these defaults.
 */
#define MARCO_DEFAULT_MEMORY_LIMIT (64U * 1024U * 1024U)
#define MARCO_MAX_MEMORY_LIMIT     (256U * 1024U * 1024U)
#define MARCO_DEFAULT_STACK_LIMIT  (1024U * 1024U)
#define MARCO_MAX_STACK_LIMIT      (8U * 1024U * 1024U)

#define MARCO_MAX_SOURCE_LENGTH    (2U * 1024U * 1024U)
#define MARCO_MAX_PENDING_JOBS     10000U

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
    uint64_t now = marco_monotonic_time_ns();

    if (now == 0 || session->deadline_ns == 0) {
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

    if (atomic_load_explicit(
            &session->state,
            memory_order_acquire
        ) == MARCO_SESSION_CANCELLED) {
        return 1;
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

    return session;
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

    evaluation_result = JS_Eval(
        session->context,
        source_copy,
        source_length,
        "marco-source.js",
        JS_EVAL_TYPE_GLOBAL
    );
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
    while (JS_IsJobPending(session->runtime)) {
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