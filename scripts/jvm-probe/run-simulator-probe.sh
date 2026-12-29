#!/usr/bin/env bash
set -euo pipefail

module_dir="$1/ios"
output="$2"
script_dir=$(cd "$(dirname "$0")" && pwd)
app="$output/MarcoJVMSimulator.app"
id=com.guinn.marcomovie.jvm-simulator
mkdir -p "$app"
bash "$script_dir/install-java-home.sh" "$module_dir/vendor/MarcoJVMHome.bundle" "$app"

xcrun --sdk iphonesimulator clang -target arm64-apple-ios17.0-simulator -fobjc-arc \
  -isysroot "$(xcrun --sdk iphonesimulator --show-sdk-path)" -DMARCO_JVM_APP=1 \
  -I "$module_dir" -I "$module_dir/vendor/include" "$script_dir/SimulatorProbe.m" \
  "$module_dir/MarcoJVMBridge.c" "$module_dir/MarcoJVMCheck.c" "$module_dir/MarcoJVMSession.c" \
  "-Wl,-force_load,$module_dir/vendor/libMarcoJVM.a" -Wl,-export_dynamic -lc++ -lz -liconv \
  -framework UIKit -framework Foundation -framework Security -framework CoreGraphics \
  -o "$app/MarcoJVMSimulator"

python3 - "$app/Info.plist" "$id" <<'PY'
import plistlib, sys
info = dict(CFBundleIdentifier=sys.argv[2], CFBundleExecutable='MarcoJVMSimulator',
            CFBundleName='Marco JVM Simulator Probe', CFBundleVersion='1',
            CFBundleShortVersionString='1.0', CFBundlePackageType='APPL',
            MinimumOSVersion='17.0', UIDeviceFamily=[1], UILaunchScreen={},
            UIApplicationSceneManifest={'UIApplicationSupportsMultipleScenes': False,
                'UISceneConfigurations': {'UIWindowSceneSessionRoleApplication': [
                    {'UISceneConfigurationName': 'Probe', 'UISceneDelegateClassName': 'ProbeScene'}]}})
with open(sys.argv[1], 'wb') as target:
    plistlib.dump(info, target)
PY

codesign --force --sign - "$app"
xcrun simctl install booted "$app"
container=$(xcrun simctl get_app_container booted "$id" data)
logs="$container/Library/Caches"
xcrun simctl launch --terminate-running-process \
  --stdout="$output/simulator-stdout.txt" --stderr="$output/simulator-stderr.txt" booted "$id"

for ((attempt = 0; attempt < 60; attempt++)); do
  if [[ -s "$logs/marco-jvm-result.txt" ]]; then break; fi
  sleep 2
done
if [[ -f "$logs/marco-jvm-fatal.txt.stderr" ]]; then
  cp "$logs/marco-jvm-fatal.txt.stderr" "$output/jvm-stderr.txt"
fi
for name in startup fatal result; do
  if [[ -f "$logs/marco-jvm-$name.txt" ]]; then
    cp "$logs/marco-jvm-$name.txt" "$output/"
  fi
done
if [[ ! -s "$logs/marco-jvm-result.txt" ]] || [[ "$(cat "$logs/marco-jvm-result.txt")" != 42 ]]; then
  xcrun simctl spawn booted log show --last 5m --style compact \
    --predicate 'process == "MarcoJVMSimulator"' > "$output/simulator-system-log.txt" 2>&1 || true
  echo 'The iOS simulator JVM probe did not report success. Check the stage and JVM error logs.' >&2
  exit 1
fi
echo 'iOS Simulator ran the JAR, single DEX and multi DEX fixture successfully.'
