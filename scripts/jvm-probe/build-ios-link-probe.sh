#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo 'The iPhone JVM link probe requires an Apple Silicon macOS worker with Xcode.' >&2
  exit 1
fi

project_dir=$(cd "$(dirname "$0")/../.." && pwd)
target=ios
sdk=iphoneos
configuration=ios-aarch64-zero-release
triple=arm64-apple-ios17.0
platform=IOS
if [[ "${1:-}" == --simulator || "${1:-}" == --simulator-app-module ]]; then
  target=ios-simulator
  sdk=iphonesimulator
  configuration=ios-aarch64-zero-simulator
  triple=arm64-apple-ios17.0-simulator
  platform=IOSSIMULATOR
fi
sdk_path=$(xcrun --sdk "$sdk" --show-sdk-path)
output_dir="$project_dir/build/jvm-link-probe"
mkdir -p "$output_dir"
work_dir=$(mktemp -d "${TMPDIR:-/tmp}/marco-jvm-probe.XXXXXXXX")
trap 'rm -rf -- "$work_dir"' EXIT

reference_revision=5a0a044fcc0fd1ab618978a0d1b8aa06907caaf5
reference_dir="$work_dir/tvbox-silicon"
git init -q "$reference_dir"
git -C "$reference_dir" fetch --depth=1 --no-tags https://github.com/jo32/tvbox-silicon.git "$reference_revision"
[[ "$(git -C "$reference_dir" rev-parse FETCH_HEAD)" == "$reference_revision" ]]
git -C "$reference_dir" checkout FETCH_HEAD -- \
  Scripts/build-apple-jvm.sh Scripts/build-apple-libffi.sh Runtime/AppleRuntime/patches/openjdk-apple-zero.patch

if ! command -v autoconf >/dev/null; then
  brew install autoconf
fi
bash "$reference_dir/Scripts/build-apple-jvm.sh" "$target"

runtime_dir="$reference_dir/build/apple-runtime"
boot_jdk="$runtime_dir/boot-jdk/jdk-26.0.2.1+1/Contents/Home"
library_dir="$runtime_dir/openjdk-mobile/build/$configuration/images/static-libs/lib"
ffi_library="$runtime_dir/libffi-$target-3.4.8/install/lib/libffi.a"
link_flags=("-Wl,-force_load,$library_dir/zero/libjvm.a")
for library in java net nio zip jimage verify; do
  link_flags+=("-Wl,-force_load,$library_dir/lib$library.a")
done

executable="$work_dir/marco-jvm-link-probe"
xcrun --sdk "$sdk" clang -target "$triple" -isysroot "$sdk_path" \
  -Wall -Wextra -Werror -I "$boot_jdk/include" -I "$boot_jdk/include/darwin" \
  "$project_dir/scripts/jvm-probe/link-probe.c" "${link_flags[@]}" "$ffi_library" \
  -Wl,-export_dynamic -lc++ -lz -liconv -framework Foundation -framework Security \
  -framework CoreGraphics -o "$executable"

architecture=$(xcrun lipo -archs "$executable")
build_version=$(xcrun vtool -show-build "$executable")
jni_symbol=$(xcrun nm -gU "$executable" | awk '$NF == "_JNI_CreateJavaVM" && $2 == "T"')
[[ "$architecture" == arm64 && -n "$jni_symbol" ]]
printf '%s\n' "$build_version" | grep -Eiq "^[[:space:]]*platform[[:space:]]+$platform[[:space:]]*$"

{
  echo "Yingxia build recipe: $reference_revision"
  printf 'OpenJDK revision: '
  git -C "$runtime_dir/openjdk-mobile" rev-parse HEAD
  xcodebuild -version
  echo "Architecture: $architecture"
  printf '%s\n%s\n' "$build_version" "$jni_symbol"
  xcrun otool -L "$executable"
  echo 'Compile and static link passed.'
} | tee "$output_dir/link-report.txt"

if [[ "${1:-}" == --app-module || "${1:-}" == --simulator-app-module ]]; then
  bash "$project_dir/scripts/jvm-probe/package-ios-module.sh" "$runtime_dir" "$project_dir" "$configuration" "$target"
elif [[ "${1:-}" == --simulator ]]; then
  module_dir="$work_dir/marco-jvm"
  bash "$project_dir/scripts/jvm-probe/package-ios-module.sh" "$runtime_dir" "$project_dir" "$configuration" "$target" "$module_dir"
  bash "$project_dir/scripts/jvm-probe/run-simulator-probe.sh" "$module_dir" "$output_dir"
fi
