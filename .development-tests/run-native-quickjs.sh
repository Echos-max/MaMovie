#!/bin/sh
# Run from the project root on macOS or Linux with a C11 compiler.
set -eu
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
q=modules/marco-quickjs/ios
for test in quickjs-module-loader-smoke quickjs-bridge; do
  "${CC:-cc}" -std=c11 -D_GNU_SOURCE -D_DARWIN_C_SOURCE -I"$q" -I"$q/quickjs-ng" \
    ".development-tests/$test.c" "$q/QuickJSRuntime.c" \
    "$q/quickjs-ng/quickjs.c" "$q/quickjs-ng/dtoa.c" \
    "$q/quickjs-ng/libregexp.c" "$q/quickjs-ng/libunicode.c" -lm -o "$out/$test"
done
"$out/quickjs-module-loader-smoke"
node .development-tests/quickjs-port.test.cjs "$out/quickjs-bridge"
