#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
target="${1:-simulator}"
vendor="${2:-$root/modules/marco-avplayer/ios/vendor/aether}"
cache="${MARCO_AETHER_CACHE:-$HOME/Library/Caches/MaMovie/aether}"
package="$cache/package"
derived="$cache/DerivedData"
mkdir -p "$package/Sources/MarcoAether" "$vendor"
cp "$root/scripts/aether/Package.swift" "$package/"
cp "$root/scripts/aether/Package.resolved" "$package/"
cp "$root/scripts/aether/Sources/MarcoAether/"*.swift "$package/Sources/MarcoAether/"
cp "$root/modules/marco-avplayer/ios/MarcoAetherDriving.swift" "$package/Sources/MarcoAether/"

case "$target" in
  simulator) platforms=("iOS Simulator|iphonesimulator");;
  device) platforms=("iOS|iphoneos");;
  both) platforms=("iOS|iphoneos" "iOS Simulator|iphonesimulator");;
  *) echo "Usage: $0 [simulator|device|both] [vendor directory]" >&2; exit 2;;
esac

cd "$package"
frameworks=()
for platform in "${platforms[@]}"; do
  IFS='|' read -r destination sdk <<< "$platform"
  xcodebuild build -scheme MarcoAether -destination "generic/platform=$destination" \
    -configuration Release -derivedDataPath "$derived" -onlyUsePackageVersionsFromResolvedFile \
    ONLY_ACTIVE_ARCH=NO ARCHS=arm64 CODE_SIGNING_ALLOWED=NO
  products="$derived/Build/Products/Release-$sdk"
  frameworks+=(-framework "$products/PackageFrameworks/MarcoAether.framework")
done

output="$(mktemp -d "$cache/frameworks.XXXXXX")"
xcodebuild -create-xcframework "${frameworks[@]}" -output "$output/MarcoAether.xcframework"
rsync -a "$output/MarcoAether.xcframework/" "$vendor/MarcoAether.xcframework/"
cp -R "$products/AetherEngine_AetherEngine.bundle" "$vendor/"
for library in "$derived/SourcePackages/checkouts/FFmpegBuild/Sources/"AetherLib*.xcframework; do
  name="$(basename "$library" .xcframework)"
  simulator="$output/simulator/$name.framework"
  mkdir -p "$output/simulator"
  cp -R "$library/ios-arm64_x86_64-simulator/$name.framework" "$simulator"
  # CocoaPods otherwise runs lipo in place on the read-only universal binaries.
  xcrun lipo "$simulator/$name" -thin arm64 -output "$output/$name"
  mv -f "$output/$name" "$simulator/$name"
  xcodebuild -create-xcframework -framework "$library/ios-arm64/$name.framework" \
    -framework "$simulator" -output "$output/$name.xcframework"
  rsync -a "$output/$name.xcframework/" "$vendor/$name.xcframework/"
done
cp "$derived/SourcePackages/checkouts/AetherEngine/LICENSE" "$vendor/AetherEngine-LICENSE.txt"
