#!/usr/bin/env bash
set -euo pipefail

resources="$1"
app="$2"

java_home="$app/lib"
if [[ -d "$resources/lib/lib" ]]; then
  host="$app/JavaHost"
  required_files=(lib/lib/modules lib/conf/security/java.security JavaHost/host.jar JavaHost/apple-bindings.jar)
else
  host="$java_home/JavaHost"
  required_files=(lib/modules conf/security/java.security JavaHost/host.jar)
fi
for required in "${required_files[@]}"; do
  if [[ ! -s "$resources/$required" ]]; then
    printf '[MarcoJVM] Missing runtime resource: %s\n' "$resources/$required" >&2
    exit 1
  fi
done
mkdir -p "$java_home"
if [[ "$host" == "$app/JavaHost" ]]; then
  mkdir -p "$host"
  cp -R "$resources/lib/." "$java_home/"
  cp -R "$resources/JavaHost/." "$host/"
  for resource in "$resources"/*; do
    case "${resource##*/}" in
      lib|JavaHost) continue ;;
    esac
    cp -R "$resource" "$java_home/"
  done
else
  cp -R "$resources/." "$java_home/"
fi
test -s "$java_home/lib/modules"
test -s "$host/host.jar"
