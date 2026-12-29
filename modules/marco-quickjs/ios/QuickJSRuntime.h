#ifndef MARCO_QUICKJS_RUNTIME_H
#define MARCO_QUICKJS_RUNTIME_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct MarcoQuickJSSession MarcoQuickJSSession;

/* Synchronous host HTTP bridge used by the embedded JavaScript context.
 * The callback receives a JSON request and returns a heap-allocated JSON
 * response through response_json. The runtime frees that response buffer.
 */
typedef int (*MarcoQuickJSHTTPRequestHandler)(
    void *context,
    const char *request_json,
    char **response_json
);

typedef enum MarcoQuickJSStatus {
    MARCO_QUICKJS_STATUS_OK = 0,
    MARCO_QUICKJS_STATUS_ERROR = 1,
    MARCO_QUICKJS_STATUS_CANCELLED = 2,
    MARCO_QUICKJS_STATUS_TIMEOUT = 3,
    MARCO_QUICKJS_STATUS_OUT_OF_MEMORY = 4,
    MARCO_QUICKJS_STATUS_BUSY = 5,
    MARCO_QUICKJS_STATUS_INVALID_ARGUMENT = 6
} MarcoQuickJSStatus;

/*
 * Creates an isolated QuickJS session.
 * Memory and stack limits are specified in bytes.
 * The returned session must be destroyed with MarcoQuickJSDestroySession.
 */
MarcoQuickJSSession *MarcoQuickJSCreateSession(
    size_t memory_limit_bytes,
    size_t stack_limit_bytes
);

/* Registers the native HTTP callback for this session. */
void MarcoQuickJSSetHTTPRequestHandler(
    MarcoQuickJSSession *session,
    MarcoQuickJSHTTPRequestHandler handler,
    void *context
);

/*
 * Evaluates source code in the session's persistent global context.
 * The source buffer does not need to be NUL-terminated.
 *
 * timeout_ms must be greater than zero.
 * Promise jobs are processed synchronously after evaluation, subject to
 * the runtime deadline and an implementation-defined job-count limit.
 * This function does not wait for timers or external asynchronous work.
 *
 * On success, result_utf8 receives a heap-allocated UTF-8 string and
 * message_utf8 is set to NULL.
 *
 * On failure, result_utf8 is set to NULL and message_utf8 receives a
 * heap-allocated UTF-8 diagnostic string when one can be produced.
 *
 * Both returned strings must be released with MarcoQuickJSFreeString.
 * Either output pointer may be NULL if the caller does not need it.
 *
 * A session supports only one active evaluation at a time.
 */
MarcoQuickJSStatus MarcoQuickJSEvaluate(
    MarcoQuickJSSession *session,
    const char *source,
    size_t source_length,
    uint64_t timeout_ms,
    char **result_utf8,
    char **message_utf8
);

/* Evaluates a remote ES Module entry point and resolves static HTTP(S) imports. */
MarcoQuickJSStatus MarcoQuickJSEvaluateModule(
    MarcoQuickJSSession *session,
    const char *source,
    size_t source_length,
    const char *module_url,
    uint64_t timeout_ms,
    char **result_utf8,
    char **message_utf8
);

/*
 * Requests cancellation of the currently executing evaluation.
 * This function is safe to call from a different thread.
 * It does not destroy or release the session.
 */
void MarcoQuickJSCancel(MarcoQuickJSSession *session);

/*
 * Destroys a session after all evaluations have exited.
 * Must be called on the session's owning execution queue.
 */
void MarcoQuickJSDestroySession(MarcoQuickJSSession *session);

/* Releases a string returned by MarcoQuickJSEvaluate. */
void MarcoQuickJSFreeString(char *value);

#ifdef __cplusplus
}
#endif

#endif /* MARCO_QUICKJS_RUNTIME_H */