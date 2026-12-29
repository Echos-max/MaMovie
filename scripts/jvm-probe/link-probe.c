#include <jni.h>
#include <stdarg.h>
#include <stdio.h>

int marco_jvm_check(const char *home, jboolean keep_vm);
int marco_jvm_check_with_fixture(const char *home, jboolean keep_vm, const char *fixture,
                                const char *error_file, const char *tmp_dir, FILE *trace);

static void write_stage(FILE *trace, const char *stage) {
    if (trace) {
        fprintf(trace, "%s\n", stage);
        fflush(trace);
    }
}

static int write_option(char *buffer, size_t size, const char *key, const char *value) {
    int length = snprintf(buffer, size, "%s%s", key, value);
    return length >= 0 && (size_t)length < size;
}

static char vm_output_path[4096];

static int record_vm_output(FILE *destination, const char *format, va_list arguments) {
    if (vm_output_path[0] != '\0') {
        FILE *log = fopen(vm_output_path, "a");
        if (log) {
            va_list copy;
            va_copy(copy, arguments);
            vfprintf(log, format, copy);
            va_end(copy);
            fclose(log);
        }
    }
    return vfprintf(destination, format, arguments);
}

#ifndef MARCO_JVM_APP
int main(int argc, char *argv[]) {
    if (argc != 2) {
        fprintf(stderr, "Usage: %s JAVA_HOME\n", argv[0]);
        return 2;
    }

    return marco_jvm_check(argv[1], JNI_FALSE) == 42 ? 0 : 1;
}
#endif

int marco_jvm_check(const char *home, jboolean keep_vm) {
    return marco_jvm_check_with_fixture(home, keep_vm, NULL, NULL, NULL, NULL);
}

int marco_jvm_check_with_fixture(const char *home, jboolean keep_vm, const char *fixture,
                                const char *error_file, const char *tmp_dir, FILE *trace) {
    char java_home[4096];
    if (!write_option(java_home, sizeof(java_home), "-Djava.home=", home)) {
        fprintf(stderr, "Java home path is too long.\n");
        return -100;
    }

    JavaVMOption options[15] = {
        { java_home, NULL },
        { "-Xint", NULL },
        { "-Xms16m", NULL },
        { "-Xmx128m", NULL },
        { "-Xss2m", NULL },
        { "-XX:+UseSerialGC", NULL },
        { "-XX:+DisableAttachMechanism", NULL },
        { "-Xrs", NULL },
        { "-XX:+DisplayVMOutputToStderr", NULL },
        { "-XX:-CreateCoredumpOnCrash", NULL },
        { "-XX:CompressedClassSpaceSize=128m", NULL },
    };
    jint option_count = 11;
    char class_path[4096], crash_log[4096], temp_path[4096];
    if (fixture) {
        if (!write_option(class_path, sizeof(class_path), "-Djava.class.path=", fixture)) return -102;
        options[option_count++].optionString = class_path;
    }
    if (error_file) {
        if (!write_option(crash_log, sizeof(crash_log), "-XX:ErrorFile=", error_file)) return -102;
        options[option_count++].optionString = crash_log;
        if (!write_option(vm_output_path, sizeof(vm_output_path), error_file, ".stderr")) return -102;
        options[option_count++] = (JavaVMOption){ "vfprintf", (void *)record_vm_output };
    }
    if (tmp_dir) {
        if (!write_option(temp_path, sizeof(temp_path), "-Djava.io.tmpdir=", tmp_dir)) return -102;
        options[option_count++].optionString = temp_path;
    }
    JavaVMInitArgs init = {
        .version = JNI_VERSION_1_8,
        .nOptions = option_count,
        .options = options,
        .ignoreUnrecognized = JNI_FALSE,
    };
    JavaVM *vm = NULL;
    JNIEnv *env = NULL;
    write_stage(trace, "jni-create");
    jint status = JNI_CreateJavaVM(&vm, (void **)&env, &init);
    if (status != JNI_OK) {
        fprintf(stderr, "JNI_CreateJavaVM returned %d.\n", (int)status);
        return (int)status;
    }

    write_stage(trace, "jni-created");
    jclass target = (*env)->FindClass(env, fixture ? "com/marco/jvm/StartupFixture" : "java/lang/Math");
    jmethodID method = target ? (*env)->GetStaticMethodID(env, target, fixture ? "run" : "abs", "(I)I") : NULL;
    write_stage(trace, "java-call");
    jint result = method ? (*env)->CallStaticIntMethod(env, target, method, (jint)-42) : 0;
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionDescribe(env);
        (*env)->ExceptionClear(env);
        result = 0;
    }
    if (target) (*env)->DeleteLocalRef(env, target);

    write_stage(trace, "jni-detach");
    status = keep_vm ? (*vm)->DetachCurrentThread(vm) : (*vm)->DestroyJavaVM(vm);
    if (result != 42 || status != JNI_OK) {
        fprintf(stderr, "Java smoke check failed (%d, shutdown %d).\n", (int)result, (int)status);
        return -101;
    }

    puts("Embedded JVM returned the expected Java result (42).");
    return (int)result;
}
