#include "MarcoJVMBridge.h"
#include <jni.h>
#include <stdlib.h>
#include <string.h>

extern int marco_jvm_run_worker(void *(*run)(void *), void *context);

typedef struct {
    const char *request;
    char *response;
} JVMInvocation;

static void *invoke(void *context) {
    JVMInvocation *call = context;
    JavaVM *vm = NULL;
    jsize count = 0;
    if (JNI_GetCreatedJavaVMs(&vm, 1, &count) != JNI_OK || count != 1) return NULL;

    JNIEnv *env = NULL;
    jint status = (*vm)->GetEnv(vm, (void **)&env, JNI_VERSION_1_8);
    const int attach = status == JNI_EDETACHED;
    if (attach) status = (*vm)->AttachCurrentThread(vm, (void **)&env, NULL);
    if (status != JNI_OK) return NULL;

    char *result = NULL;
    if ((*env)->PushLocalFrame(env, 4) == JNI_OK) {
        jclass bridge = (*env)->FindClass(env, "com/marco/jvm/CspPluginInvocation");
        jmethodID dispatch = bridge ? (*env)->GetStaticMethodID(env, bridge, "dispatch", "(Ljava/lang/String;)Ljava/lang/String;") : NULL;
        jstring input = dispatch ? (*env)->NewStringUTF(env, call->request) : NULL;
        jstring output = input ? (*env)->CallStaticObjectMethod(env, bridge, dispatch, input) : NULL;
        if (output && !(*env)->ExceptionCheck(env)) {
            const char *bytes = (*env)->GetStringUTFChars(env, output, NULL);
            if (bytes) {
                size_t length = strlen(bytes) + 1;
                result = malloc(length);
                if (result) memcpy(result, bytes, length);
                (*env)->ReleaseStringUTFChars(env, output, bytes);
            }
        }
        (*env)->PopLocalFrame(env, NULL);
    }
    if ((*env)->ExceptionCheck(env)) (*env)->ExceptionClear(env);
    if (attach) (*vm)->DetachCurrentThread(vm);
    call->response = result;
    return NULL;
}

char *marco_jvm_invoke(const char *request) {
    if (!request) return NULL;
    JVMInvocation call = { request, NULL };
    if (marco_jvm_run_worker(invoke, &call) != 0) return NULL;
    return call.response;
}

void marco_jvm_free_response(char *response) {
    free(response);
}
