#!/usr/bin/env bash
set -euo pipefail

resources="$1"
app="$2"

# Static OpenJDK derives Java home from the executable before reading VM options.
java_home="$app/lib"
for required in lib/modules conf/security/java.security JavaHost/host.jar; do
  if [[ ! -s "$resources/$required" ]]; then
    printf '[MarcoJVM] Missing runtime resource: %s\n' "$resources/$required" >&2
    exit 1
  fi
done
mkdir -p "$java_home"
cp -R "$resources/." "$java_home/"
test -s "$app/lib/lib/modules"
test -s "$app/lib/JavaHost/host.jar"
