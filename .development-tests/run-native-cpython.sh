#!/bin/sh
# Run in project root with a host CPython development library and C compiler.
set -eu
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
py=${PYTHON:-python3}
config=${PYTHON_CONFIG:-python3-config}
bridge=modules/marco-cpython/ios
# python3-config emits shell words for include and library flags.
# shellcheck disable=SC2046
"${CC:-cc}" -std=c11 -D_GNU_SOURCE -I"$bridge" $("$config" --embed --cflags) \
  .development-tests/cpython-bridge-smoke.c "$bridge/MarcoCPythonBridge.c" \
  $("$config" --embed --ldflags) -o "$out/cpython-smoke"
# Some relocatable host Python installations require a library search path.
libdir=$("$py" -c 'import sys,sysconfig,os; print(os.pathsep.join([os.path.join(sys.base_prefix,"lib"),sysconfig.get_config_var("LIBDIR") or ""]))')
LD_LIBRARY_PATH="$libdir:${LD_LIBRARY_PATH:-}" DYLD_LIBRARY_PATH="$libdir:${DYLD_LIBRARY_PATH:-}" \
  "$out/cpython-smoke" "$("$py" -c 'import sys; print(sys.base_prefix)')"
