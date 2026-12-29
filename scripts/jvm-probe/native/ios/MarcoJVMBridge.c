#include "MarcoJVMBridge.h"
#include <jni.h>
#include <pthread.h>
#include <stddef.h>
#include <stdio.h>

extern int marco_jvm_check_with_fixture(const char *home, jboolean keep_vm, const char *fixture,
                                       const char *error_file, const char *tmp_dir, FILE *trace);

typedef struct {
    const char *home;
    const char *fixture;
    const char *error_path;
    const char *tmp_dir;
    FILE *trace;
    int result;
} JVMProbe;

static void *start_jvm(void *context) {
    JVMProbe *probe = context;
    probe->result = marco_jvm_check_with_fixture(probe->home, JNI_TRUE, probe->fixture,
                                                 probe->error_path, probe->tmp_dir, probe->trace);
    return NULL;
}

int marco_jvm_run_worker(void *(*run)(void *), void *context) {
    pthread_attr_t attributes;
    if (pthread_attr_init(&attributes) != 0) return -110;

    pthread_t thread;
    int status = pthread_attr_setstacksize(&attributes, 8 * 1024 * 1024);
    if (status == 0) status = pthread_create(&thread, &attributes, run, context);
    pthread_attr_destroy(&attributes);
    if (status != 0) return -112;
    return pthread_join(thread, NULL) == 0 ? 0 : -113;
}

int marco_jvm_run_startup_probe(const char *home, const char *fixture, const char *trace_path,
                                const char *error_path, const char *tmp_dir) {
    FILE *trace = fopen(trace_path, "a");
    if (!trace) return -114;
    JVMProbe probe = { home, fixture, error_path, tmp_dir, trace, -111 };
    int status = marco_jvm_run_worker(start_jvm, &probe);
    fclose(trace);
    return status == 0 ? probe.result : status;
}
