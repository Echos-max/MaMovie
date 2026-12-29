#ifndef MARCO_CPYTHON_BRIDGE_H
#define MARCO_CPYTHON_BRIDGE_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

int mc_python_initialize(const char *home_path, char **error_message);

int mc_python_create_session(
    const char *session_id,
    char **error_message
);

int mc_python_evaluate(
    const char *session_id,
    const char *source,
    int timeout_ms,
    char **output,
    char **error_message
);

int mc_python_destroy_session(
    const char *session_id,
    char **error_message
);

void mc_python_free_string(char *value);

#ifdef __cplusplus
}
#endif

#endif
