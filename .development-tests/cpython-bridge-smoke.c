// Exercise the actual C bridge against an installed host CPython. It does
// not validate the bundled Apple XCFramework or iOS module registration.
#include "MarcoCPythonBridge.h"
#include <stdio.h>
#include <string.h>

static int eval_check(const char *session, const char *code, int timeout,
                      const char *expected_output, const char *expected_error) {
    char *out = NULL, *err = NULL;
    int ok = mc_python_evaluate(session, code, timeout, &out, &err);
    int pass = expected_error
        ? !ok && err && strstr(err, expected_error)
        : ok && out && strcmp(out, expected_output) == 0;
    if (!pass) fprintf(stderr, "CPython test failed: %s | output=%s error=%s\n",
                       code, out ? out : "(null)", err ? err : "(null)");
    mc_python_free_string(out);
    mc_python_free_string(err);
    return pass;
}

int main(int argc, char **argv) {
    char *err = NULL;
    if (argc != 2) return 1;
    if (!mc_python_initialize(argv[1], &err)) {
        fprintf(stderr, "CPython init failed: %s\n", err ? err : "(null)");
        mc_python_free_string(err);
        return 2;
    }
    if (!mc_python_create_session("a", &err) || !mc_python_create_session("b", &err)) {
        fprintf(stderr, "CPython session failed: %s\n", err ? err : "(null)");
        mc_python_free_string(err);
        return 3;
    }
    int pass = 1;
    pass &= eval_check("a", "token = 'state-a'\nprint(token)", 1000, "state-a\n", NULL);
    pass &= eval_check("b", "print('token' in globals())", 1000, "False\n", NULL);
    pass &= eval_check("a", "print(token)", 1000, "state-a\n", NULL);
    pass &= eval_check("a", "raise ValueError('bridge-test')", 1000, NULL, "bridge-test");
    pass &= eval_check("a", "while True:\n    pass", 100, NULL, "timed out");
    pass &= eval_check("a", "print('recovered')", 1000, "recovered\n", NULL);
    // Verify isolation and restored stdout/stderr still work after timeout.
    pass &= eval_check("b", "import sys\nprint('second', file=sys.stderr)", 1000, "second\n", NULL);
    if (!mc_python_destroy_session("a", &err)) return 4;
    pass &= eval_check("a", "print('gone')", 1000, NULL, "session not found");
    if (!mc_python_destroy_session("b", &err)) return 5;
    if (pass) puts("CPython native C bridge host smoke passed: init, sessions, isolation, timeout, recovery, stderr and destroy.");
    return pass ? 0 : 6;
}
