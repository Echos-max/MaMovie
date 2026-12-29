#!/usr/bin/env bash
set -euo pipefail

runtime_dir="$1"
project_dir="$2"
source_dir="$runtime_dir/openjdk-mobile"
device_jdk="$source_dir/build/${3:-ios-aarch64-zero-release}"
target="${4:-ios}"
host_jdk="$source_dir/build/macosx-host/images/jdk"
boot_jdk="$runtime_dir/boot-jdk/jdk-26.0.2.1+1/Contents/Home"

if [[ ! -x "$host_jdk/bin/jlink" ]]; then
  (cd "$source_dir" && sh configure --with-conf-name=macosx-host --disable-warnings-as-errors \
    --with-boot-jdk="$boot_jdk" && make CONF=macosx-host JOBS="${JOBS:-4}" jdk-image)
fi

module_dir="${5:-$project_dir/modules/marco-jvm}"
stage_dir=$(mktemp -d "$(dirname "$module_dir")/.marco-jvm.XXXXXXXX")
trap 'rm -rf -- "$stage_dir"' EXIT
cp -R "$project_dir/scripts/jvm-probe/native/." "$stage_dir/"
cp "$project_dir/scripts/jvm-probe/link-probe.c" "$stage_dir/ios/MarcoJVMCheck.c"

vendor_dir="$stage_dir/ios/vendor"
resource_dir="$vendor_dir/MarcoJVMHome.bundle"
mkdir -p "$resource_dir/lib/security" "$resource_dir/conf" "$vendor_dir/include"
cp "$boot_jdk/include/jni.h" "$boot_jdk/include/darwin/jni_md.h" "$vendor_dir/include/"

lib="$device_jdk/images/static-libs/lib"
archives=("$lib/zero/libjvm.a")
for library in java net nio zip jimage verify; do archives+=("$lib/lib$library.a"); done
xcrun libtool -static -o "$vendor_dir/libMarcoJVM.a" "${archives[@]}" \
  "$runtime_dir/libffi-$target-3.4.8/install/lib/libffi.a"

# The matching host jlink packages the iOS classes into a single jimage.
target_platform=$(sed -n 's/^OPENJDK_MODULE_TARGET_PLATFORM := //p' "$device_jdk/spec.gmk")
test -n "$target_platform"
mkdir -p "$runtime_dir/probe-jmods"
"$host_jdk/bin/jmod" create --class-path "$device_jdk/jdk/modules/java.base" \
  --target-platform "$target_platform" "$runtime_dir/probe-jmods/java.base.jmod"
modules=$(tr -d '[:space:]' < "$project_dir/scripts/jvm-probe/runtime-modules.txt")
module_path="$runtime_dir/probe-jmods"
for name in $(echo "$modules" | tr ',' ' '); do
  if [[ "$name" == java.base ]]; then continue; fi
  test -f "$device_jdk/jdk/modules/$name/module-info.class"
  module_path="$module_path:$device_jdk/jdk/modules/$name"
done
"$host_jdk/bin/jlink" --module-path "$module_path" --add-modules "$modules" \
  --output "$runtime_dir/probe-jimage"
cp "$runtime_dir/probe-jimage/lib/modules" "$resource_dir/lib/"
mkdir -p "$runtime_dir/context-classes"
catvod_abi=(
  "$project_dir/scripts/jvm-probe/android/content/"*.java
  "$project_dir/scripts/jvm-probe/android/content/res/"*.java
  "$project_dir/scripts/jvm-probe/android/text/"*.java
  "$project_dir/scripts/jvm-probe/android/util/"*.java
  "$project_dir/scripts/jvm-probe/android/net/"*.java
  "$project_dir/scripts/jvm-probe/com/github/catvod/crawler/Spider.java"
)
"$boot_jdk/bin/javac" --release 17 -d "$runtime_dir/context-classes" "${catvod_abi[@]}"
"$boot_jdk/bin/jar" --create --file "$runtime_dir/context-api.jar" -C "$runtime_dir/context-classes" .
mkdir -p "$runtime_dir/catalog-fixture-classes"
"$boot_jdk/bin/javac" --release 17 -classpath "$runtime_dir/context-api.jar" -d "$runtime_dir/catalog-fixture-classes" \
  "$project_dir/scripts/jvm-probe/CatalogFixture.java" "$project_dir/scripts/jvm-probe/CatalogFixtureSupport.java" \
  "$project_dir/scripts/jvm-probe/LegacyCatalogFixture.java"
mkdir -p "$runtime_dir/catalog-fixture-classes/assets"
cp "$project_dir/scripts/jvm-probe/catalog-fixture-resource.txt" "$runtime_dir/catalog-fixture-classes/assets/catalog.txt"
"$boot_jdk/bin/jar" --create --file "$resource_dir/catalog-fixture.jar" -C "$runtime_dir/catalog-fixture-classes" .
bash "$project_dir/scripts/jvm-probe/prepare-dex-fixture.sh" "$boot_jdk" "$runtime_dir" "$resource_dir"
mkdir -p "$runtime_dir/probe-classes"
"$boot_jdk/bin/javac" --release 17 -encoding UTF-8 -classpath "$resource_dir/dex-libs/*" -d "$runtime_dir/probe-classes" \
  "$project_dir/scripts/jvm-probe/StartupFixture.java" "$project_dir/scripts/jvm-probe/CatVodJarHost.java" \
  "$project_dir/scripts/jvm-probe/DexFixtureConverter.java" "$project_dir/scripts/jvm-probe/CspPluginSession.java" \
  "$project_dir/scripts/jvm-probe/CspPluginInvocation.java" \
  "$project_dir/scripts/jvm-probe/CspPluginInspector.java" "$project_dir/scripts/jvm-probe/CspSessionCache.java" \
  "${catvod_abi[@]}"
"$boot_jdk/bin/jar" --create --file "$resource_dir/startup-fixture.jar" -C "$runtime_dir/probe-classes" .
cp "$boot_jdk/lib/tzdb.dat" "$resource_dir/lib/"
cp "$boot_jdk/lib/security/cacerts" "$resource_dir/lib/security/"
cp -R "$boot_jdk/conf/security" "$resource_dir/conf/"
cp "$source_dir/LICENSE" "$resource_dir/OpenJDK-LICENSE.txt"
cp "$project_dir/scripts/jvm-probe/RuntimeInfo.plist" "$resource_dir/Info.plist"
plugins="$project_dir/scripts/jvm-probe/bundled-plugins"
if [[ -f "$plugins/manifest.json" ]]; then
  python3 "$project_dir/scripts/jvm-probe/validate-bundled-plugins.py" "$plugins" "$resource_dir/plugins"
fi

# Compile our data-only catalog plugin as both ordinary Java and raw DEX.
mkdir -p "$runtime_dir/marco-catalog" "$runtime_dir/marco-catalog-dex" "$resource_dir/plugins"
"$boot_jdk/bin/javac" --release 17 -encoding UTF-8 -classpath "$runtime_dir/context-api.jar:$resource_dir/dex-libs/*" \
  -d "$runtime_dir/marco-catalog" "$project_dir/scripts/jvm-probe/MarcoCatalog.java"
"$boot_jdk/bin/jar" --create --file "$resource_dir/plugins/marco-catalog.jar" -C "$runtime_dir/marco-catalog" .
"$boot_jdk/bin/java" -cp "$runtime_dir/r8lib.jar" com.android.tools.r8.D8 --min-api 21 \
  --classpath "$runtime_dir/context-api.jar" --output "$runtime_dir/marco-catalog-dex" "$resource_dir/plugins/marco-catalog.jar"
cp "$runtime_dir/marco-catalog-dex/classes.dex" "$resource_dir/plugins/marco-catalog.dex"
python3 - "$resource_dir/plugins/manifest.json" <<'PY'
from pathlib import Path
import json
import sys
manifest = Path(sys.argv[1])
items = json.loads(manifest.read_text(encoding='utf-8')) if manifest.exists() else []
for suffix in ('jar', 'dex'):
    name = 'marco-catalog.' + suffix
    items.append({'className': 'com.github.catvod.spider.MarcoCatalog',
                  'archiveUrl': 'https://bundled.marco.invalid/' + name, 'file': name})
manifest.write_text(json.dumps(items), encoding='utf-8')
PY
python3 "$project_dir/scripts/jvm-probe/validate-bundled-plugins.py" "$resource_dir/plugins"
if [[ "$target" == ios-simulator && "${EXPO_PUBLIC_MARCO_RUN_JVM_PROBE:-}" == 1 ]]; then
  python3 - "$resource_dir" <<'PY'
import json
from pathlib import Path
import shutil
import sys

resources = Path(sys.argv[1])
plugins = resources / "plugins"
plugins.mkdir(exist_ok=True)
manifest = plugins / "manifest.json"
entries = json.loads(manifest.read_text(encoding="utf-8")) if manifest.is_file() else []
for format, source in (("jar", "catalog-fixture.jar"), ("dex", "catalog-fixture.dex"), ("multidex", "catalog-multidex-fixture.jar")):
    target = "marco-route-fixture-" + format + Path(source).suffix
    if (plugins / target).exists():
        raise SystemExit("CSP app probe fixture filename conflicts with a bundled plugin")
    shutil.copyfile(resources / source, plugins / target)
    entries.append({"className": "com.github.catvod.spider.CatalogFixture",
                    "archiveUrl": "https://marco-csp-probe.example/" + format,
                    "file": target})
manifest.write_text(json.dumps(entries), encoding="utf-8")
PY
  python3 "$project_dir/scripts/jvm-probe/validate-bundled-plugins.py" "$resource_dir/plugins"
fi
printf '%s\n' "$target" > "$vendor_dir/target-platform.txt"

test ! -e "$module_dir"
mv "$stage_dir" "$module_dir"
echo 'Prepared the JVM native module and Java runtime resources.'
