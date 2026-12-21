#!/usr/bin/env bash
# Whether a build of the app has BitsMixer's WebAssembly engine, without which BitsMixer runs nothing
# in the browser or in VS Code. The app builds without it too, with only a warning, so what is
# released is looked at itself.
#
#   check-web-engine.sh <the app's folder | the .vsix>           fails without the engine
#   check-web-engine.sh --none <the app's folder | the .vsix>    fails with it (the desktop app's page)
set -euo pipefail

wanted=1
if [ "${1:-}" = --none ]; then
  wanted=0
  shift
fi
build=${1:?the folder of the built app, or a .vsix}

if [ -d "$build" ]; then
  files=$(cd "$build" && find . -type f)
elif [ -f "$build" ]; then
  files=$(unzip -Z1 "$build")
else
  echo "::error::No build at $build"
  exit 1
fi

# The engine's program, the script that loads it and the worker it runs in
for file in 'bm-engine-worker-[^/]+\.wasm' 'bm-engine-worker-[^/]+\.mjs' '/engine-worker-[^/]+\.js'; do
  found=$(grep -cE "$file\$" <<< "$files" || true)
  if [ "$found" != "$wanted" ]; then
    if [ "$wanted" = 1 ]; then
      echo "::error::$(basename "$build") doesn't have BitsMixer's engine (${found} files like $file, not 1): BitsMixer would run nothing"
    else
      echo "::error::$(basename "$build") has BitsMixer's WebAssembly engine, which the desktop app never uses"
    fi
    exit 1
  fi
done
if [ "$wanted" = 1 ]; then
  echo "$(basename "$build") has BitsMixer's engine"
else
  echo "$(basename "$build") has no WebAssembly engine, as wanted"
fi
