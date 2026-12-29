#!/usr/bin/env bash
set -euo pipefail

java_home="$1"
scratch="$2"
resources="$3"
script_dir=$(cd "$(dirname "$0")" && pwd)
deps="$resources/dex-libs"
mkdir -p "$deps" "$scratch/dex-fixture"

while read -r digest url || [[ -n "$digest" ]]; do
  url=$(printf '%s' "$url" | tr -d '\r')
  test -n "$url"
  name="${url##*/}"
  destination="$deps/$name"
  if [[ "$name" == r8lib.jar ]]; then destination="$scratch/$name"; fi
  curl --fail --silent --show-error --location --retry 2 "$url" -o "$destination"
  printf '%s  %s\n' "$digest" "$destination" | shasum -a 256 -c -
done < "$script_dir/dex-tools.lock"

"$java_home/bin/java" -cp "$scratch/r8lib.jar" com.android.tools.r8.D8 \
  --min-api 21 --classpath "$scratch/context-api.jar" --output "$scratch/dex-fixture" "$resources/catalog-fixture.jar"
cp "$scratch/dex-fixture/classes.dex" "$resources/catalog-fixture.dex"

split="$scratch/dex-split"
mkdir -p "$split/assets"
"$java_home/bin/java" -cp "$scratch/r8lib.jar" com.android.tools.r8.D8 \
  --min-api 21 --classpath "$scratch/context-api.jar" --file-per-class-file --output "$split" "$resources/catalog-fixture.jar"
cp "$split/com/github/catvod/spider/CatalogFixture.dex" "$split/classes.dex"
cp "$split/com/github/catvod/spider/CatalogFixtureSupport.dex" "$split/classes2.dex"
cp "$split/com/github/catvod/spider/LegacyCatalogFixture.dex" "$split/classes3.dex"
cp "$script_dir/catalog-fixture-resource.txt" "$split/assets/catalog.txt"
"$java_home/bin/jar" --create --file "$resources/catalog-multidex-fixture.jar" \
  -C "$split" classes.dex -C "$split" classes2.dex -C "$split" classes3.dex -C "$split" assets/catalog.txt
