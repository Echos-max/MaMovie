#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob

apps=(ios/build/Build/Products/*simulator/*.app)
[[ ${#apps[@]} -eq 1 ]]
app="${apps[0]}"
id=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist")
output="$PWD/build/jvm-link-probe/app-simulator"
mkdir -p "$output"
test -s "$app/lib/lib/modules"

xcrun simctl install booted "$app"
container=$(xcrun simctl get_app_container booted "$id" data)
results="$container/Library/Caches/MarcoJVM"
formats=(jar dex multidex)
collect_results() {
  for log in "$results"/*.txt "$results"/*.log "$results"/*.stderr; do
    cp "$log" "$output/$(basename "$log").txt"
  done
}
trap collect_results EXIT
xcrun simctl launch --terminate-running-process --stdout="$output/stdout.txt" \
  --stderr="$output/stderr.txt" booted "$id"

for ((attempt = 0; attempt < 60; attempt++)); do
  if [[ -s "$results/csp-source-probe.txt" ]]; then break; fi
  sleep 2
done
for format in "${formats[@]}"; do
  if ! grep -Fxq '测试:search:星际:false:2' "$results/fixture-$format.txt"; then
    echo "React Native CSP invocation was not verified for $format." >&2
    exit 1
  fi
done
if ! grep -Fxq passed "$results/csp-source-probe.txt"; then
  echo 'The Expo app did not complete the CSP source routing probe.' >&2
  exit 1
fi
echo 'The Expo app verified the native bridge and source operations for JAR, raw DEX and multidex.'
