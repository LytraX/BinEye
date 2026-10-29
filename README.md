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

The installer and the MSIX carry the VC++ runtime DLLs; the portable exe links the runtime
statically, so it needs the `x64-windows-static` triplet (CMake stops with an error on another one).

The macOS builds support **macOS 12 Monterey and newer**, with Safari (its WebKit runs the app)
updated to **16.4 or newer**. The version is set once, in `cmake/BinEyeMacOS.cmake`: the app's
`CMAKE_OSX_DEPLOYMENT_TARGET`, the vcpkg ports (the overlay triplets in `triplets/`) and
`LSMinimumSystemVersion` in `Info.plist` all read it.

vcpkg is pinned to the commit of a vcpkg release tag (now `2026.10.16`), one commit for both the
tool and the ports' baseline: the `baseline` in `vcpkg-configuration.json` and `VCPKG_COMMIT` in
`.github/actions/setup-vcpkg/action.yml`. Check out the same commit in your `VCPKG_ROOT`
(`git checkout <commit>` and `bootstrap-vcpkg`). To update the libraries, move both to a newer
release tag's commit together.

### Release builds on GitHub (`build.yml`)

`.github/workflows/build.yml` builds every artifact of a release from one commit. It runs on the
push of a `v*` tag, with every platform. To try a branch, run it by hand (the workflow file must be
on `master` for the Actions tab and `gh` to offer it):

```sh
gh workflow run build.yml --ref <branch>                                   # web, .vsix, Windows, Linux
gh workflow run build.yml --ref <branch> -f macos=true                     # ... and macOS
gh workflow run build.yml --ref <branch> -f windows=false -f linux=false   # web and .vsix only
gh run download <run id> --dir <folder>                                    # the artifacts
```

The web app and the `.vsix` are always built; Windows and Linux are on by default and macOS is off
(its minutes cost ten times Linux's). The first job runs `set-version --check` (with `--tag` on a
tag) and everything else waits for it. Artifacts, kept for 7 days:

| Artifact | Contents |
| --- | --- |
| `BinEye-<v>-web` | the web app (`dist/`), also embedded by the desktop builds |
| `bineye-<v>-vsix` | `bineye-<v>.vsix` (README images not rewritten yet: the public images URL comes with the publishing workflow) |
| `BinEye-<v>-windows` | `BinEye-<v>-win64-installer.exe` (NSIS), `BinEye-<v>-win64-portable.exe`, `BinEye-<v>-win64.msix` (unsigned, for the Store) |
| `BinEye-<v>-macos` | `BinEye-<v>-macos-arm64.zip`, `BinEye-<v>-macos-x64.zip` (ad-hoc signed, not notarized) |
| `BinEye-<v>-linux` | `BinEye-<v>-linux-x64.AppImage` (built on Ubuntu 22.04; uses the system's GTK 3 and WebKitGTK 4.1) |

Nothing is deployed or published by this workflow. vcpkg (the tool and its scripts) is checked out
at a pinned commit in `.github/actions/setup-vcpkg`, the same commit as the baseline in
`vcpkg-configuration.json` (see Release). Its binary packages are kept in the Actions cache. The
macOS job fails if the binaries' `minos` or the plist's `LSMinimumSystemVersion` isn't the target
in `cmake/BinEyeMacOS.cmake`, or if the build log shows code or a library built for a newer macOS.
The pinned versions (actions by commit SHA, runner images, the webview fork's commit,
`appimagetool` and the AppImage runtime with their SHA-256) are at the top of the workflow;
Dependabot proposes action updates once a month.

### Deploying (`deploy.yml`)

`.github/workflows/deploy.yml` puts a successful `build.yml` run's files on the server. It builds
nothing; it takes the run's artifacts, so deploy within their 7 days. Run it by hand:

```sh
gh workflow run deploy.yml -f target=next -f run-id=<build.yml run id>         # https://bineye-next.lytrax.io
gh workflow run deploy.yml -f target=production -f run-id=<run of tag v2.0.0>  # https://bineye.lytrax.io
```

- **next** (a test site on its own origin, so its storage and service worker never touch
  production's): any successful `build.yml` run with the web artifact. It uploads whichever
  download artifacts the run has, so a run without macOS is fine.
- **production:** only a run built from a `v*` tag of a final version (`v2.0.0`, not an RC), the
  tag still on the run's commit, with every artifact (web, Windows, macOS, Linux, `.vsix`).
  Anything else is refused before the server is contacted.

What goes where (the docroot of the target site):

| Path | Contents |
| --- | --- |
| `/` | the web app (`BinEye-<v>-web`) with its `.htaccess`, `sw.js` and the manifest |
| `/docs/en/app/` | `docs/en/app/` of the run's commit (privacy policy, about, links) |
| `/downloads/<v>/` | the installer, the portable exe, the macOS zips, the AppImage, `bineye-<v>.vsix` and `SHA256SUMS`. No MSIX: it's unsigned and only for the Store (upload it from the `windows` artifact) |
| `/downloads/latest.json` | version, date, and per file its name, URL, size and SHA-256 (final versions only) |
| `/downloads/.htaccess` | the 302s of the stable links `win64-installer`, `win64-portable`, `macos-arm64`, `macos-x64`, `linux-x64-appimage` to this version (final versions only; the docs, the Store listing and the blog use them) |

The upload order is downloads, docs, the web assets, `index.html`, `sw.js`, then `latest.json` and
the redirects: `index.html` comes after the files it names, and `sw.js` after `index.html` (the new
service worker precaches `index.html` when it installs, so it must find the new one). Nothing is
ever deleted: older versions' downloads stay, and so do old hashed assets, which tabs still running
an older version may load. Files are compared by content, so deploying the same run again sends
nothing.

The server allows each target's deploy key (`DEPLOY_KEY_NEXT`, `DEPLOY_KEY_PRODUCTION`, with
`DEPLOY_KNOWN_HOSTS`) only to upload into that site (`rrsync -wo -no-del`): it can't read, list
or delete. So the last step checks the result over https: the served files match the uploaded ones,
the downloads match `SHA256SUMS`, and the redirects point at this version. One deploy per target runs
at a time, and a running deploy is never cancelled.

After a production deploy that replaces a 1.5.x site, purge `https://bineye.lytrax.io/sw.js` in
Cloudflare: 1.5.x served it as `immutable` for a year, and Cloudflare keeps that copy.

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
