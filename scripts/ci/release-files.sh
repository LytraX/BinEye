#!/usr/bin/env bash
# The files a version offers for download, for github-release.yml and deploy.yml, so that both take the
# same ones.
#   release-files.sh collect <artifacts> <version> <folder>
#     copies them out of a build.yml run's artifacts, with SHA256SUMS. A file the run doesn't have is
#     named and left out; REQUIRE_ALL=true makes that an error.
#   release-files.sh links <folder> <version> <date> <base url> <out>
#     writes <out>/.htaccess (the site's /downloads/<name> links to <base url>/<file>) and
#     <out>/latest.json.
# No MSIX: it's unsigned and only for the Store.
set -euo pipefail

command=$1; shift
version=$2
# The name of the site's link, and the file. Released apps and docs hold the names: never change one
files=(
  "win64-installer BinEye-$version-win64-installer.exe"
  "win64-portable BinEye-$version-win64-portable.exe"
  "win-arm64-installer BinEye-$version-win-arm64-installer.exe"
  "win-arm64-portable BinEye-$version-win-arm64-portable.exe"
  "macos-arm64 BinEye-$version-macos-arm64.zip"
  "macos-x64 BinEye-$version-macos-x64.zip"
  "linux-x64-appimage BinEye-$version-linux-x64.AppImage"
  "vsix bineye-$version.vsix"
  "cli-win64 bineye-cli-$version-win64.zip"
  "cli-win-arm64 bineye-cli-$version-win-arm64.zip"
  "cli-macos-arm64 bineye-cli-$version-macos-arm64.tar.gz"
  "cli-macos-x64 bineye-cli-$version-macos-x64.tar.gz"
  "cli-linux-x64 bineye-cli-$version-linux-x64.tar.gz"
)

case "$command" in
  collect)
    artifacts=$1; out=$3
    mkdir -p "$out"
    missing=0
    for entry in "${files[@]}"; do
      file=${entry#* }
      found=$(find "$artifacts" -type f -name "$file" | head -1)
      if [ -n "$found" ]; then cp "$found" "$out/"; else echo "Not in this run: $file"; missing=1; fi
    done
    if [ "${REQUIRE_ALL:-false}" = true ] && [ $missing = 1 ]; then
      echo "::error::The run doesn't have every file"; exit 1
    fi
    if [ -f "$out/bineye-$version.vsix" ]; then
      bash "$(dirname "$0")/check-web-engine.sh" "$out/bineye-$version.vsix"
    fi
    # The AppImage never goes out without the sources of its runtime and libfuse (the LGPL asks for
    # them in the same place). They are in SHA256SUMS, without a link or a place in latest.json
    if [ -f "$out/BinEye-$version-linux-x64.AppImage" ]; then
      sources=$(find "$artifacts" -type f -name "BinEye-$version-appimage-runtime-sources.tar.xz" | head -1)
      [ -n "$sources" ] || { echo "::error::The run's AppImage has no BinEye-$version-appimage-runtime-sources.tar.xz"; exit 1; }
      cp "$sources" "$out/"
    fi
    if [ -z "$(ls -A "$out")" ]; then rmdir "$out"; exit 0; fi
    # shellcheck disable=SC2046 # the names have no spaces
    (cd "$out" && sums=$(sha256sum -- $(ls | LC_ALL=C sort)) && echo "$sums" > SHA256SUMS && cat SHA256SUMS)
    ;;
  links)
    folder=$1; date=$3; base=$4; out=$5
    mkdir -p "$out"
    json='{}'
    {
      echo "# BinEye $version: the latest version's downloads (written by deploy.yml)"
      for entry in "${files[@]}"; do
        if [ -f "$folder/${entry#* }" ]; then echo "Redirect 302 /downloads/${entry%% *} $base/${entry#* }"; fi
      done
      # the user docs' and the welcome screen's fixed link
      echo "Redirect 302 /downloads/SHA256SUMS $base/SHA256SUMS"
    } > "$out/.htaccess"
    for entry in "${files[@]}"; do
      key=${entry%% *}; file=${entry#* }
      [ -f "$folder/$file" ] || continue
      json=$(jq --arg k "$key" --arg u "$base/$file" --arg n "$file" \
        --arg s "$(sha256sum "$folder/$file" | cut -d' ' -f1)" --argjson b "$(stat -c %s "$folder/$file")" \
        '.[$k] = {name: $n, url: $u, size: $b, sha256: $s}' <<< "$json")
    done
    jq -n --arg v "$version" --arg d "$date" --arg s "$base/SHA256SUMS" --argjson f "$json" \
      '{version: $v, date: $d, sha256sums: $s, files: $f}' > "$out/latest.json"
    cat "$out/.htaccess" "$out/latest.json"
    ;;
  *) echo "release-files.sh collect|links ..." >&2; exit 2 ;;
esac
