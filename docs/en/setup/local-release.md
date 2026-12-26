# A local Release build

For developers. One command builds the desktop app as users get it, on your own Windows PC, for
testing before a release, without disturbing development:

```sh
npm run build:release                          # build-release/BinEye.exe
npm run build:release -- --installer --msix    # and the installer and the MSIX
npm run build:release -- --portable            # and the portable exe, in build-release-portable/
npm run build:release:force                    # closes the BinEye that runs from there first
```

The installer files a release ships still come from CI: `gh workflow run build.yml -f
runners=self` (see [Self-hosted runners](self-hosted-runners.md) and [release.md](release.md)). This build is for
trying the app.

## What it does

1. **The bundle:** `vite build` into `<out>/web-next`, then copied into `<out>/web` (only the
   files that changed, so a second run recompiles only those). It's built without BitsMixer's
   WebAssembly engine, as CI's `page` job builds it: the desktop app runs its own engine.
2. **The compiler:** from a plain terminal, it finds Visual Studio 18 (2026) with `vswhere` and
   takes `vcvars64.bat`'s environment. From an x64 developer prompt, it uses that one. It runs
   Visual Studio's own CMake, not the one on PATH: an older CMake doesn't know VS 18's toolset
   and would give the installer and the MSIX VS 2022's VC++ runtime.
3. **Configure and build**, as `build.yml`'s Windows x64 job: Release, Ninja, the vcpkg toolchain,
   `x64-windows`, and `-DBINEYE_DIST_DIR=<out>/web`, so the exe embeds that bundle and not
   `dist/`. `MSVC_REDIST_DIR` is set to vcvars's `VCToolsRedistDir`, so the runtime DLLs are the
   toolset's own even in a folder an older CMake configured. It configures on every run, because
   the bundle's file names change.
4. **At the end:** the exe's path, its `ProductVersion` (it must be `package.json`'s version, as
   CI checks), the sizes of what it made and the time of each step.

## Options

| Option        |                                                                                                                                                                                                                                     |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--out <dir>` | The build folder (default `build-release`). The bundle goes in `<dir>/web`.                                                                                                                                                         |
| `--installer` | The NSIS installer (CPack): `<dir>/BinEye-<version>-win64-installer.exe`. Needs NSIS.                                                                                                                                               |
| `--msix`      | The MSIX (the `msix` target): `<dir>/BinEye-<version>-win64.msix`. Needs vcvars's `VCToolsRedistDir` and the Windows SDK's `makeappx` and `MakePri`. Unsigned.                                                                      |
| `--portable`  | The portable exe, in its own folder `<dir>-portable`: `x64-windows-static`, `-DBUILD_PORTABLE=ON`, the same bundle.                                                                                                                 |
| `--clean`     | A fresh configure (`cmake --fresh`). Needed once for a folder another generator made, and best once for a `build-release/` the `release` preset made (its cache keeps the preset's `CMAKE_WIN32_EXECUTABLE`, which CI doesn't set). |
| `--force`     | Closes every BinEye that runs from the build folder before its exe is written, as Windows can't write a running one. Agents' MCP servers too: connect them again after. Any other BinEye stays.                                     |
| `--help`      | The options.                                                                                                                                                                                                                        |

The environment: `VCPKG_ROOT` (default `C:/Dev/vcpkg`) and `WEBVIEW_SOURCE_DIR` (default
`D:/Forks/webview`, the webview fork at `build.yml`'s `WEBVIEW_REF`). It stops with a message
when one of them, Visual Studio, Ninja or a tool an option needs isn't there.

## What it leaves alone

- `dist/`: never written. CMake's `BINEYE_DIST_DIR` defaults to it, so every other build, CI's
  included, embeds `dist/` as before.
- `build/` (the Debug build): never written; `--out` refuses it, `dist/`, `node_modules/` and the
  repo itself.
- The Vite dev server: the script runs its own `vite build` and starts no server.

The first run takes a while: vcpkg installs the packages into `<out>/vcpkg_installed` (from its
binary cache when it has them). After that, a run without changes only rebuilds the bundle and
relinks nothing.

## Only Windows, for now

On macOS or Linux it says so and stops. What those would need:

- **The common part** is ready: the bundle step, `BINEYE_DIST_DIR`, the vcpkg toolchain and
  `WEBVIEW_SOURCE_DIR` are the same everywhere; only the compiler environment and the packages
  differ.
- **macOS:** no vcvars (Xcode's command line tools are on PATH); CMake and Ninja on PATH; the
  `arm64-osx` triplet with `-DCMAKE_OSX_ARCHITECTURES=arm64` (or `x64-osx` and `x86_64`), the
  overlay triplets in `triplets/` and `cmake/BinEyeMacOS.cmake`'s deployment target coming in by
  themselves; then `build.yml`'s `macos` steps: the ad-hoc signature (`codesign -s -`, which
  Apple Silicon needs to run it at all), the `minos` and `Info.plist` checks in place of
  `ProductVersion`, and `ditto` for the zip.
- **Linux:** `ninja-build`, `pkg-config`, `libgtk-3-dev` and `libwebkit2gtk-4.1-dev`; the
  `x64-linux` triplet; the AppImage as the `linux` job makes it (an `AppDir` and
  `appimagetool` with its runtime, downloaded; `scripts/ci/appimage-runtime-sources.sh` makes the
  archive that goes beside it); the snap only through `snapcraft` (the `snap`
  job, its own container).
