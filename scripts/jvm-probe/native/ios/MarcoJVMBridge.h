#ifndef MARCO_JVM_BRIDGE_H
#define MARCO_JVM_BRIDGE_H

int marco_jvm_run_startup_probe(const char *home, const char *fixture, const char *trace_path,
                                const char *error_path, const char *tmp_dir);

/* The request and response contain only ASCII wire fields. Free the returned buffer with the pair below. */
char *marco_jvm_invoke(const char *request);
void marco_jvm_free_response(char *response);

#endif
