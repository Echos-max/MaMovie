#include "MarcoCPythonBridge.h"

#include <Python.h>
#include <pthread.h>
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define MC_MAX_ERROR_BUFFER 4096

typedef struct MCSessionNode {
    char *session_id;
    PyObject *globals;
    struct MCSessionNode *next;
} MCSessionNode;

static pthread_mutex_t mc_runtime_mutex = PTHREAD_MUTEX_INITIALIZER;
static pthread_mutex_t mc_sessions_mutex = PTHREAD_MUTEX_INITIALIZER;

static MCSessionNode *mc_sessions = NULL;
static int mc_runtime_initialized = 0;

static uint64_t mc_execution_deadline_ns = 0;

static uint64_t mc_monotonic_time_ns(void) {
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) return 0;
    return ((uint64_t)now.tv_sec * 1000000000ULL) + (uint64_t)now.tv_nsec;
}

static int mc_python_timeout_trace(
    PyObject *trace_context, PyFrameObject *frame, int event, PyObject *argument
) {
    (void)trace_context; (void)frame; (void)event; (void)argument;
    if (mc_execution_deadline_ns != 0 && mc_monotonic_time_ns() >= mc_execution_deadline_ns) {
        PyErr_SetString(PyExc_TimeoutError, "Python Spider execution timed out");
        return -1;
    }
    return 0;
}

static char *mc_copy_string(const char *value) {
    if (value == NULL) {
        return NULL;
    }

    size_t length = strlen(value);
    char *copy = (char *)malloc(length + 1);

    if (copy != NULL) {
        memcpy(copy, value, length + 1);
    }

    return copy;
}

static void mc_set_error(char **destination, const char *message) {
    if (destination == NULL) {
        return;
    }

    *destination = mc_copy_string(
        message != NULL ? message : "Unknown CPython error"
    );
}

static void mc_set_python_error(char **destination) {
    PyObject *type = NULL;
    PyObject *value = NULL;
    PyObject *traceback = NULL;

    PyErr_Fetch(&type, &value, &traceback);
    PyErr_NormalizeException(&type, &value, &traceback);

    PyObject *traceback_module = PyImport_ImportModule("traceback");
    PyObject *formatted = NULL;

    if (traceback_module != NULL) {
        PyObject *format_exception = PyObject_GetAttrString(
            traceback_module,
            "format_exception"
        );

        if (format_exception != NULL) {
            PyObject *result = PyObject_CallFunctionObjArgs(
                format_exception,
                type != NULL ? type : Py_None,
                value != NULL ? value : Py_None,
                traceback != NULL ? traceback : Py_None,
                NULL
            );

            if (result != NULL) {
                PyObject *separator = PyUnicode_FromString("");
                if (separator != NULL) {
                    formatted = PyUnicode_Join(separator, result);
                    Py_DECREF(separator);
                }
                Py_DECREF(result);
            }

            Py_XDECREF(format_exception);
        }

        Py_DECREF(traceback_module);
    }

    if (formatted != NULL) {
        const char *utf8 = PyUnicode_AsUTF8(formatted);
        mc_set_error(destination, utf8);
        Py_DECREF(formatted);
    } else {
        PyErr_Clear();
        mc_set_error(destination, "Python execution failed");
    }

    Py_XDECREF(type);
    Py_XDECREF(value);
    Py_XDECREF(traceback);
}

static MCSessionNode *mc_find_session(const char *session_id) {
    MCSessionNode *current = mc_sessions;

    while (current != NULL) {
        if (strcmp(current->session_id, session_id) == 0) {
            return current;
        }

        current = current->next;
    }

    return NULL;
}

int mc_python_initialize(const char *home_path, char **error_message) {
    if (error_message != NULL) {
        *error_message = NULL;
    }

    if (home_path == NULL || home_path[0] == '\0') {
        mc_set_error(error_message, "Python home path is required");
        return 0;
    }

    pthread_mutex_lock(&mc_runtime_mutex);

    if (mc_runtime_initialized) {
        pthread_mutex_unlock(&mc_runtime_mutex);
        return 1;
    }

    PyPreConfig preconfig;
    PyPreConfig_InitIsolatedConfig(&preconfig);
    preconfig.utf8_mode = 1;

    PyStatus status = Py_PreInitialize(&preconfig);

    if (PyStatus_Exception(status)) {
        mc_set_error(
            error_message,
            status.err_msg != NULL ? status.err_msg : "Python pre-initialization failed"
        );
        pthread_mutex_unlock(&mc_runtime_mutex);
        return 0;
    }

    PyConfig config;
    PyConfig_InitIsolatedConfig(&config);

    config.use_environment = 0;
    config.site_import = 1;
    config.write_bytecode = 0;
    config.install_signal_handlers = 0;
    config.parse_argv = 0;

    wchar_t *wide_home = Py_DecodeLocale(home_path, NULL);

    if (wide_home == NULL) {
        PyConfig_Clear(&config);
        mc_set_error(error_message, "Unable to decode Python home path");
        pthread_mutex_unlock(&mc_runtime_mutex);
        return 0;
    }

    status = PyConfig_SetString(&config, &config.home, wide_home);
    PyMem_RawFree(wide_home);

    if (!PyStatus_Exception(status)) {
        status = Py_InitializeFromConfig(&config);
    }

    if (PyStatus_Exception(status)) {
        mc_set_error(
            error_message,
            status.err_msg != NULL ? status.err_msg : "Python initialization failed"
        );
        PyConfig_Clear(&config);
        pthread_mutex_unlock(&mc_runtime_mutex);
        return 0;
    }

    PyConfig_Clear(&config);

    /* Add app-bundled pure-Python packages to sys.path. */
    PyObject *sys_module = PyImport_ImportModule("sys");
    PyObject *sys_path = sys_module != NULL ? PyObject_GetAttrString(sys_module, "path") : NULL;
    PyObject *app_packages_path = PyUnicode_FromFormat("%s/app_packages", home_path);
    if (sys_path != NULL && app_packages_path != NULL && PyList_Check(sys_path)) {
        int already_present = PySequence_Contains(sys_path, app_packages_path);
        if (already_present == 0) {
            if (PyList_Insert(sys_path, 0, app_packages_path) != 0) PyErr_Clear();
        } else if (already_present < 0) {
            PyErr_Clear();
        }
    } else if (PyErr_Occurred()) {
        PyErr_Clear();
    }
    Py_XDECREF(app_packages_path);
    Py_XDECREF(sys_path);
    Py_XDECREF(sys_module);

    mc_runtime_initialized = 1;

    /*
     * Keep the interpreter alive for the application lifetime.
     * Each subsequent operation acquires the GIL explicitly.
     */
    PyEval_SaveThread();

    pthread_mutex_unlock(&mc_runtime_mutex);
    return 1;
}

int mc_python_create_session(
    const char *session_id,
    char **error_message
) {
    if (error_message != NULL) {
        *error_message = NULL;
    }

    if (!mc_runtime_initialized) {
        mc_set_error(error_message, "CPython runtime is not initialized");
        return 0;
    }

    if (session_id == NULL || session_id[0] == '\0') {
        mc_set_error(error_message, "Session ID is required");
        return 0;
    }

    pthread_mutex_lock(&mc_sessions_mutex);

    if (mc_find_session(session_id) != NULL) {
        pthread_mutex_unlock(&mc_sessions_mutex);
        mc_set_error(error_message, "Session already exists");
        return 0;
    }

    PyGILState_STATE gil = PyGILState_Ensure();

    PyObject *globals = PyDict_New();

    if (globals != NULL) {
        PyObject *builtins = PyEval_GetBuiltins();

        int globals_status = PyDict_SetItemString(
            globals,
            "__builtins__",
            builtins
        );

        if (globals_status == 0) {
            PyObject *module_name = PyUnicode_FromString("__main__");

            if (module_name == NULL) {
                globals_status = -1;
            } else {
                globals_status = PyDict_SetItemString(
                    globals,
                    "__name__",
                    module_name
                );

                Py_DECREF(module_name);
            }
        }

        if (globals_status != 0) {
            Py_DECREF(globals);
            globals = NULL;
        }
    }

    if (globals == NULL) {
        mc_set_python_error(error_message);
        PyGILState_Release(gil);
        pthread_mutex_unlock(&mc_sessions_mutex);
        return 0;
    }

    MCSessionNode *node = (MCSessionNode *)calloc(1, sizeof(MCSessionNode));

    if (node == NULL) {
        Py_DECREF(globals);
        PyGILState_Release(gil);
        pthread_mutex_unlock(&mc_sessions_mutex);
        mc_set_error(error_message, "Unable to allocate Python session");
        return 0;
    }

    node->session_id = mc_copy_string(session_id);
    node->globals = globals;

    if (node->session_id == NULL) {
        Py_DECREF(globals);
        free(node);
        PyGILState_Release(gil);
        pthread_mutex_unlock(&mc_sessions_mutex);
        mc_set_error(error_message, "Unable to allocate session identifier");
        return 0;
    }

    node->next = mc_sessions;
    mc_sessions = node;

    PyGILState_Release(gil);
    pthread_mutex_unlock(&mc_sessions_mutex);

    return 1;
}

int mc_python_evaluate(
    const char *session_id,
    const char *source,
    int timeout_ms,
    char **output,
    char **error_message
) {
    if (output != NULL) {
        *output = NULL;
    }

    if (error_message != NULL) {
        *error_message = NULL;
    }

    if (!mc_runtime_initialized) {
        mc_set_error(error_message, "CPython runtime is not initialized");
        return 0;
    }

    if (session_id == NULL || source == NULL) {
        mc_set_error(error_message, "Session ID and source are required");
        return 0;
    }

    pthread_mutex_lock(&mc_sessions_mutex);

    MCSessionNode *session = mc_find_session(session_id);

    if (session == NULL) {
        pthread_mutex_unlock(&mc_sessions_mutex);
        mc_set_error(error_message, "Python session not found");
        return 0;
    }

    PyGILState_STATE gil = PyGILState_Ensure();

    PyObject *io_module = PyImport_ImportModule("io");
    PyObject *string_io_class = io_module != NULL
        ? PyObject_GetAttrString(io_module, "StringIO")
        : NULL;

    PyObject *capture = string_io_class != NULL
        ? PyObject_CallNoArgs(string_io_class)
        : NULL;

    PyObject *sys_module = PyImport_ImportModule("sys");
    PyObject *old_stdout = sys_module != NULL
        ? PyObject_GetAttrString(sys_module, "stdout")
        : NULL;
    PyObject *old_stderr = sys_module != NULL
        ? PyObject_GetAttrString(sys_module, "stderr")
        : NULL;

    int success = 0;

    if (capture == NULL || sys_module == NULL ||
        old_stdout == NULL || old_stderr == NULL) {
        mc_set_python_error(error_message);
    } else if (PyObject_SetAttrString(sys_module, "stdout", capture) != 0) {
        mc_set_python_error(error_message);
    } else if (PyObject_SetAttrString(sys_module, "stderr", capture) != 0) {
        mc_set_python_error(error_message);
    } else {
        if (timeout_ms < 100) timeout_ms = 100;
        if (timeout_ms > 60000) timeout_ms = 60000;

        mc_execution_deadline_ns = mc_monotonic_time_ns() + ((uint64_t)timeout_ms * 1000000ULL);
        PyEval_SetTrace(mc_python_timeout_trace, NULL);

        PyObject *result = PyRun_StringFlags(
            source, Py_file_input, session->globals, session->globals, NULL
        );

        PyEval_SetTrace(NULL, NULL);
        mc_execution_deadline_ns = 0;

        if (result != NULL) {
            Py_DECREF(result);
            success = 1;
        } else {
            mc_set_python_error(error_message);
        }
    }

    if (sys_module != NULL && old_stdout != NULL) {
        if (PyObject_SetAttrString(sys_module, "stdout", old_stdout) != 0) {
            if (error_message == NULL || *error_message == NULL) {
                mc_set_python_error(error_message);
            } else {
                PyErr_Clear();
            }
            success = 0;
        }
    }

    if (sys_module != NULL && old_stderr != NULL) {
        if (PyObject_SetAttrString(sys_module, "stderr", old_stderr) != 0) {
            if (error_message == NULL || *error_message == NULL) {
                mc_set_python_error(error_message);
            } else {
                PyErr_Clear();
            }
            success = 0;
        }
    }

    if (capture != NULL && output != NULL) {
        PyObject *captured_text = PyObject_CallMethod(capture, "getvalue", NULL);

        if (captured_text == NULL) {
            if (error_message == NULL || *error_message == NULL) {
                mc_set_python_error(error_message);
            } else {
                PyErr_Clear();
            }
            success = 0;
        } else {
            const char *utf8 = PyUnicode_AsUTF8(captured_text);

            if (utf8 == NULL) {
                if (error_message == NULL || *error_message == NULL) {
                    mc_set_python_error(error_message);
                } else {
                    PyErr_Clear();
                }
                success = 0;
            } else {
                *output = mc_copy_string(utf8);

                if (*output == NULL) {
                    if (error_message == NULL || *error_message == NULL) {
                        mc_set_error(error_message, "Unable to allocate captured Python output");
                    }
                    PyErr_Clear();
                    success = 0;
                }
            }

            Py_DECREF(captured_text);
        }
    }

    Py_XDECREF(old_stdout);
    Py_XDECREF(old_stderr);
    Py_XDECREF(sys_module);
    Py_XDECREF(capture);
    Py_XDECREF(string_io_class);
    Py_XDECREF(io_module);

    if (PyErr_Occurred()) {
        PyErr_Clear();
    }

    PyGILState_Release(gil);
    pthread_mutex_unlock(&mc_sessions_mutex);

    return success;
}

int mc_python_destroy_session(
    const char *session_id,
    char **error_message
) {
    if (error_message != NULL) {
        *error_message = NULL;
    }

    if (!mc_runtime_initialized) {
        mc_set_error(error_message, "CPython runtime is not initialized");
        return 0;
    }

    if (session_id == NULL) {
        mc_set_error(error_message, "Session ID is required");
        return 0;
    }

    pthread_mutex_lock(&mc_sessions_mutex);

    MCSessionNode **cursor = &mc_sessions;

    while (*cursor != NULL) {
        MCSessionNode *node = *cursor;

        if (strcmp(node->session_id, session_id) == 0) {
            PyGILState_STATE gil = PyGILState_Ensure();

            *cursor = node->next;
            Py_DECREF(node->globals);

            PyGILState_Release(gil);

            free(node->session_id);
            free(node);

            pthread_mutex_unlock(&mc_sessions_mutex);
            return 1;
        }

        cursor = &node->next;
    }

    pthread_mutex_unlock(&mc_sessions_mutex);
    mc_set_error(error_message, "Python session not found");
    return 0;
}

void mc_python_free_string(char *value) {
    free(value);
}

