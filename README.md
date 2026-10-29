# BinEye Application

## Development

The desktop app (C++, CMake, vcpkg). The presets with the vcpkg toolchain and the webview checkout
are user presets: copy `CMakeUserPresets.example.json` to `CMakeUserPresets.json` and set
`WEBVIEW_SOURCE_DIR` to your checkout of the webview fork. Build the web app first (`npm run build`):
the desktop app embeds `dist/`.

```sh
cmake --preset=debug
cmake --build build
```

Web app checks:

```sh
npm run typecheck  # TypeScript (tsc --noEmit)
npm run check      # type-check, lint (src-app and src-shared) and tests; fails on any error
```

`npm run lint` and `npm test` run the lint and the tests on their own.

## Building the extension

```sh
npm ci --prefix src-vscode   # the extension's own tools (once)
npm run build:vscode         # the app into src-vscode/dist, then src-vscode/out/extension.js
cd src-vscode && npm run vsix     # a .vsix (runs build:vscode again first)
```

How the webview loads the app, its Content Security Policy and the dev server switch
(`BINEYE_DEV_SERVER_URL`): [HOST.md, VS Code](docs/en/architecture/HOST.md#loading-the-app).
Packaging without a repository link, README images and publishing:
[HOST.md, Building the extension](docs/en/architecture/HOST.md#building-the-extension).

## Release

```sh
cmake --preset=release                    # user preset (see Development); Release, into build-release
cmake --build build-release
cmake --build build-release --target package   # NSIS installer (CPack)
cmake --build build-release --target msix      # MSIX for the Microsoft Store
cmake --preset=release-portable && cmake --build build-release-portable   # portable exe
```

Changes users see go in [CHANGELOG.md](CHANGELOG.md) (the extension's own notes:
[src-vscode/CHANGELOG.md](src-vscode/CHANGELOG.md)).

### Versions

One version for the app, the desktop builds and the VS Code extension. Its source is `version` in
the root `package.json`; never edit the other copies by hand.

```sh
npm run set-version -- 2.0.0 --dry-run   # show every change and the derived values, write nothing
npm run set-version -- 2.0.0             # write it
npm run set-version -- --check           # exit 1 if a copy differs from package.json
npm run set-version -- --check --tag v2.0.0   # ... or if the tag isn't v<version>
```

- **Versions:** `X.Y.Z` for a release, `X.Y.Z-rc.N` (N from 1) for a release candidate. No other
  pre-release forms (`beta`, `alpha`, build metadata): one kind keeps the ordering obvious
  (`2.0.0-rc.1` < `2.0.0-rc.2` < `2.0.0`) and nothing needs more. The script refuses a version lower
  than the current one.
- **Written by the script** (plain JSON edits, no `npm version`, no commit, no tag):
  `package.json`, `package-lock.json` (`version` and `packages[""].version`),
  `src-vscode/package.json` and `src-vscode/package-lock.json`. For a release it warns when
  `CHANGELOG.md` or `src-vscode/CHANGELOG.md` has no heading for the version.
- **Derived at build time** (never written): CMake reads `package.json` (`cmake/BinEyeVersion.cmake`)
  into the full version (`2.0.0-rc.1`: file names, NSIS's display version, the exe's version strings)
  and the numeric one (`2.0.0`: MSIX `2.0.0.0`, `Info.plist`, NSIS, the exe's `VERSIONINFO`
  numbers); the app shows the full version (Welcome screen, `BinEye --version`, from the bundled
  `package.json`); the workflows read it with `node -p "require('./package.json').version"`.
- **Release candidates** share the numeric version of their release, so an RC's MSIX is
  `2.0.0.0` too: it builds, but it's never submitted to the Store. The Marketplace and Open VSX
  refuse semver pre-release versions: an RC's `.vsix` (`bineye-2.0.0-rc.1.vsix`) is installed by
  hand ("Install from VSIX..."), and `src-vscode/scripts/publish.mjs` refuses to publish it.
- **Tags:** one annotated tag `v<version>` (`v2.0.0`, `v2.0.0-rc.1`) for every channel, made by the
  release flow. The old `ext-v*` tags stay; no new ones.
