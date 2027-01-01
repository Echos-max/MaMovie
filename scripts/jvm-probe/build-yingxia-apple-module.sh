#!/usr/bin/env bash
set -euo pipefail

# Builds the same interpreter-only Apple Java runtime used by Yingxia. The
# pinned checkout is fetched into build/, never edited in place outside build/.
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo 'The Yingxia Apple runtime requires an Apple Silicon macOS worker with Xcode.' >&2
  exit 1
fi

project_dir=$(cd "$(dirname "$0")/../.." && pwd)
target=${1:-ios}
module_dir=${2:-$project_dir/modules/marco-jvm}
case "$target" in
  ios) platform=iphoneos; triple=arm64-apple-ios17.0 ;;
  ios-simulator) platform=iphonesimulator; triple=arm64-apple-ios17.0-simulator ;;
  *) echo "Usage: $0 [ios|ios-simulator] [module-output]" >&2; exit 2 ;;
esac

reference_revision=5a0a044fcc0fd1ab618978a0d1b8aa06907caaf5
builder_root="$project_dir/build/yingxia-builder"
reference_dir="$builder_root/tvbox-silicon"
mkdir -p "$builder_root"
if [[ ! -d "$reference_dir/.git" ]]; then
  git clone --filter=blob:none --no-checkout https://github.com/jo32/tvbox-silicon.git "$reference_dir"
fi
git -C "$reference_dir" fetch --depth=1 --no-tags origin "$reference_revision"
git -C "$reference_dir" reset --hard "$reference_revision"
git -C "$reference_dir" clean -fd

# The pinned JavaHost POM uses --release 17; the separate OpenJDK mobile
# build downloads its own pinned JDK 26 boot archive.
if [[ -z "${JAVA_HOME:-}" || ! -x "$JAVA_HOME/bin/javac" ]]; then
  JAVA_HOME=$(/usr/libexec/java_home -v '17+')
fi
export JAVA_HOME
java_major=$("$JAVA_HOME/bin/javac" -version 2>&1 | sed -nE 's/^javac ([0-9]+).*/\1/p')
if [[ -z "$java_major" || "$java_major" -lt 17 ]]; then
  JAVA_HOME=$(/usr/libexec/java_home -v '17+')
  export JAVA_HOME
  java_major=$("$JAVA_HOME/bin/javac" -version 2>&1 | sed -nE 's/^javac ([0-9]+).*/\1/p')
fi
[[ "$java_major" =~ ^[0-9]+$ && "$java_major" -ge 17 ]] || { echo 'JDK 17 or newer is required for JavaHost.' >&2; exit 1; }
for java_tool in java javac jlink jmod jar; do
  [[ -x "$JAVA_HOME/bin/$java_tool" ]] || { echo "Missing JDK tool: $java_tool" >&2; exit 1; }
done

# macOS worker baseline differs by image. Explicitly prepare every tool used
# by the pinned OpenJDK, libffi, Unicorn, Capstone and Keystone build scripts.
if [[ "${EAS_BUILD_PLATFORM:-}" == ios ]]; then
  brew_packages=()
  command -v cmake >/dev/null || brew_packages+=(cmake)
  command -v autoconf >/dev/null || brew_packages+=(autoconf)
  command -v pkg-config >/dev/null || brew_packages+=(pkgconf)
  if ! make --version | head -n 1 | grep -Eq 'GNU Make [4-9]\.'; then brew_packages+=(make); fi
  if (( ${#brew_packages[@]} )); then
    command -v brew >/dev/null || { echo "Missing native build tools and Homebrew: ${brew_packages[*]}" >&2; exit 1; }
    HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install "${brew_packages[@]}"
  fi
  if command -v brew >/dev/null && [[ -d "$(brew --prefix make 2>/dev/null)/libexec/gnubin" ]]; then
    export PATH="$(brew --prefix make)/libexec/gnubin:$PATH"
  fi
fi
for tool in git curl tar shasum python3 xcrun cmake autoconf pkg-config make zip unzip node; do
  command -v "$tool" >/dev/null || { echo "Required JVM build tool missing: $tool" >&2; exit 1; }
done
make --version | head -n 1 | grep -Eq 'GNU Make [4-9]\.' || { echo 'GNU Make 4 or newer is required for OpenJDK.' >&2; exit 1; }
xcrun --sdk "$platform" --show-sdk-path >/dev/null

if [[ -n "${MAVEN_BIN:-}" && -x "$MAVEN_BIN" ]]; then
  export MAVEN_BIN
elif [[ "${EAS_BUILD_PLATFORM:-}" == ios ]]; then
  MAVEN_BIN=$(node "$project_dir/scripts/jvm-probe/prepare-pinned-maven.js" "$builder_root/tools")
  export MAVEN_BIN
elif command -v mvn >/dev/null; then
  export MAVEN_BIN=$(command -v mvn)
else
  echo 'Maven is required to compile the Java compatibility host.' >&2; exit 1
fi
"$MAVEN_BIN" --version
printf 'Verified JVM build tools: Java %s, %s, %s\n' "$java_major" "$(cmake --version | head -n 1)" "$(make --version | head -n 1)"

# Keep our read-only archive inspector in Yingxia's package so the native
# module can identify classes without initializing a spider or its Guard.
python3 - "$project_dir/scripts/jvm-probe/CspPluginInspector.java" \
  "$reference_dir/Runtime/JavaHost/src/main/java/tvbox/runtime/MarcoPluginInspector.java" <<'PY'
from pathlib import Path
import sys

source = Path(sys.argv[1]).read_text(encoding='utf-8')
source = source.replace('package com.marco.jvm;', 'package tvbox.runtime;', 1)
source = source.replace('CspPluginInspector', 'MarcoPluginInspector')
Path(sys.argv[2]).write_text(source, encoding='utf-8')
PY
python3 - "$reference_dir/Runtime/AppleRuntime/Java/tvbox/runtime/AppleBootstrap.java" <<'PY'
from pathlib import Path
import sys

file = Path(sys.argv[1])
source = file.read_text(encoding='utf-8')
needle = '        try { return InProcessHost.request(input); }'
replacement = '''        try {
            org.json.JSONObject command = new org.json.JSONObject(input);
            if ("inspect".equals(command.optString("command"))) return MarcoPluginInspector.response(input);
        } catch (org.json.JSONException notACommand) { }
        try { return InProcessHost.request(input); }'''
if needle not in source:
    raise SystemExit('AppleBootstrap dispatch changed upstream; review the bridge patch.')
file.write_text(source.replace(needle, replacement, 1), encoding='utf-8')
PY
git -C "$reference_dir" apply "$project_dir/scripts/jvm-probe/yingxia-standard-plugins.patch"

(
  cd "$reference_dir"
  Scripts/build-java-host.sh
  Scripts/package-apple-runtime.sh "$target"
)

runtime="$reference_dir/build/AppleRuntime/$platform"
stage=$(mktemp -d "$(dirname "$module_dir")/.marco-jvm.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
cp -R "$project_dir/scripts/jvm-probe/native/." "$stage/"
rm -f "$stage/ios/MarcoJVMCheck.c" "$stage/ios/MarcoJVMSession.c" \
  "$stage/ios/MarcoJVMBridge.c" "$stage/ios/MarcoJVMBridge.h"

vendor="$stage/ios/vendor"
mkdir -p "$vendor/include" "$vendor/MarcoJVMHome.bundle"
sdk=$(xcrun --sdk "$platform" --show-sdk-path)
xcrun --sdk "$platform" clang -target "$triple" -isysroot "$sdk" -fobjc-arc -I "$runtime/include" \
  -c "$reference_dir/Runtime/AppleRuntime/Native/AppleRuntime.m" -o "$runtime/AppleRuntime.o"
xcrun --sdk "$platform" libtool -static -o "$vendor/libMarcoJVM.a" \
  "$runtime/lib/libTVAppleRuntime.a" "$runtime/AppleRuntime.o"
cp "$runtime/include/jni.h" "$runtime/include/jni_md.h" "$vendor/include/"
cp -R "$runtime/Resources/." "$vendor/MarcoJVMHome.bundle/"
cp "$reference_dir/LICENSE" "$vendor/Yingxia-LICENSE.txt"
cp "$reference_dir/Docs/THIRD_PARTY_NOTICES.md" "$vendor/Yingxia-THIRD_PARTY_NOTICES.md"
printf '%s\n' "$target" > "$vendor/target-platform.txt"

test -s "$vendor/MarcoJVMHome.bundle/JavaHost/host.jar"
test -s "$vendor/MarcoJVMHome.bundle/lib/lib/modules"
test -s "$vendor/libMarcoJVM.a"
rm -rf "$module_dir"
mv "$stage" "$module_dir"
echo 'Prepared the Yingxia-compatible Marco JVM native module.'
