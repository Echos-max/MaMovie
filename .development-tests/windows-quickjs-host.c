// MSYS2 UCRT test shim. Match the system CSPRNG contract of arc4random_buf.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <bcrypt.h>
#include <stdint.h>
#include <stdlib.h>
static void test_random_buf(void *bytes, size_t length) {
  if (length > UINT32_MAX ||
      BCryptGenRandom(NULL, bytes, (ULONG)length, BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0)
    abort();
}
#define arc4random_buf test_random_buf
#include "../modules/marco-quickjs/ios/QuickJSRuntime.c"
