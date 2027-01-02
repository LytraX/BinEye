# Development

How BinEye is built, checked, released and published. To propose a change, start with
[CONTRIBUTING.md](../../../CONTRIBUTING.md). How the app is put together:
[docs/en/architecture](../architecture/README.md). The checks a pull request runs: [CI checks](ci.md).

## Building

The web app needs Node 24 or newer:

```sh
npm ci
npm run dev     # the dev server, http://localhost:5173/
npm run build   # the web app into dist/
npm run build:pages   # the documentation's static pages for a web server, from dist/ into dist-pages/
```

BitsMixer's engine runs in the browser as WebAssembly. Without it the web app still builds, and
BitsMixer says that its engine isn't in this build. To build it you need vcpkg (`VCPKG_ROOT`) and
Emscripten 7.0.0 (`EMSDK`, an emsdk checkout with that version active):

```sh
node scripts/bitsmixer/build-engine.mjs --build build/bm-wasm --wasm --target bm-engine-worker
```

A build stops when the engine in `build/bm-wasm` isn't built from the current sources: build it
again after a change under `src-shared/ops` or `src-shared/cpp`. With `BINEYE_NEED_ENGINE=1` it also
stops when there's no engine, as the builds that are released do
([`build.yml`](#release-builds-on-github-buildyml)).

The desktop app (C++, CMake, vcpkg). The presets with the vcpkg toolchain and the webview checkout
are user presets: copy `CMakeUserPresets.example.json` to `CMakeUserPresets.json` and set
`WEBVIEW_SOURCE_DIR` to your checkout of the webview fork
([LytraX/webview](https://github.com/LytraX/webview), at the commit `WEBVIEW_REF` in
`.github/workflows/build.yml` names). Build the web app first (`npm run build`): the desktop app
embeds `dist/`. On Windows, configure from a Visual Studio developer prompt.

```sh
cmake --preset=debug
cmake --build build
```

### The command-line program

`bineye-cli` runs a document without a window. Its CMake project is `src-cli`, apart from the app's.
It needs the same tools and `npm ci`, but neither `dist/` nor webview. From the repository's folder:

```sh
cmake -S src-cli --preset windows   # on macOS and Linux: --preset release; once
cmake --build build-cli             # again after any change
build-cli/bineye-cli --help
```

A build folder from before 4.3.0 needs one `cmake --fresh -S src-cli --preset <its preset>`: its vcpkg
feature has another name now.

On Linux it also needs `pkg-config` and GLib's headers (`libglib2.0-dev`; `libgtk-3-dev` brings them).
The built program needs neither.

On Windows, use an x64 Visual Studio developer prompt. It sets `VCPKG_ROOT` to Visual Studio's own
vcpkg: set it back to yours before the first command.

The presets call `node` from the `PATH` of the terminal that builds. CMake by itself would keep the
full path of the Node it finds first, and with a version manager such as fnm that path is gone in
the next terminal. To build with another Node, add `-DBM_NODE=<its path>` to the first command.

The downloads are made from a built program, on the system it is for, and checked as a user has them:

```sh
node scripts/cli/package.mjs --program build-cli/bineye-cli --platform linux-x64 --out <folder>
node scripts/cli/check-package.mjs --package <folder>/bineye-cli-<v>-linux-x64.tar.gz --work <an empty folder> --run
node scripts/cli/check-containers.mjs --package <folder>/bineye-cli-<v>-linux-x64.tar.gz --images <a folder>
```

The platforms are `win64`, `win-arm64`, `macos-arm64`, `macos-x64` and `linux-x64`. `package.mjs` strips
the program, and on macOS signs it ad hoc. `check-package.mjs` unpacks the file into the empty folder,
checks what is in it, the processor and what the program needs from the system, and with `--run` its
version and the checks below (`check-examples.mjs`, `check-writes.mjs`, `check-images.mjs`,
`check-secrets.mjs`, `check-mcp.mjs`).
`check-containers.mjs` runs the Linux program in clean Ubuntu 22.04, Debian 12 and Ubuntu 24.04 images,
without a network, with `bwrap`. On Linux, `bineye-cli` links libstdc++ and libgcc in, and needs only
glibc 2.35 or newer; on Windows it is built with the static triplets and needs no DLL beside it.

Each check needs the documentation's examples, which take the repository's `node_modules`. Without them,
give `--documents <json>`, written by `node scripts/cli/build-script.mjs --out <cli.js> --documents <json>`.

### The agents' server in the app

`BinEye --mcp` runs the same script, so a build of the app with the engine makes it too, and needs
`npm ci`. Where there is none, as on a machine that only compiles, give the script made elsewhere, with
`reference.json` and `guides.json` beside it: `-DBINEYE_HEADLESS_SCRIPT=<cli.js>`.

- `node scripts/cli/check-mcp.mjs --program <bineye-cli> --app <BinEye> --work <an empty folder>` checks the
  server's folder rules, with a data folder of its own.
- `cmake --build <build folder> --target running-tests`, then `running-tests <seed> <steps>`: windows and
  servers that start, end and crash, against a model ([HOST.md, Agents](../architecture/HOST.md#agents)).
- To try it by hand without touching your own BinEye's settings, start the app and the server with
  `APPDATA` (Windows), `HOME` (macOS) or `XDG_DATA_HOME` (Linux) set to a folder for the test.

## Checks

The type-check covers the VS Code extension too, so its packages come first:

```sh
npm ci --prefix src-vscode   # once
npm run typecheck       # TypeScript (tsc --noEmit), the app's and the extension's
npm run check-comments  # no task references in the comments and the docs (below)
npm run check-colours   # every colour is a role of the app's table (below)
npm run check-docs      # the documentation's pages: links, guides, text forms
npm run check           # these, the ops' texts, lint and the tests, side by side
```

`npm run lint` and `npm test` run the lint and the tests on their own. The other checks CI runs
(the version, the composed page, the op versions, the builds, the third-party notices) are in
[CI checks](ci.md).

Before you commit, format what you changed: `npm run format` for `src-app`, and
`node scripts/bitsmixer/check-format.mjs --fix` for BitsMixer and the C++ code. The second one needs
clang-format 20.1.8, the version CI uses, on the `PATH` or named by `CLANG_FORMAT`.

### Comments

A comment is for what the code can't show: why it is done this way, a pitfall, an order that
matters, a limit that comes from outside (a browser, VS Code, a format). It helps the next person, or
AI tool, to change the code without breaking it. One that repeats what a name or the next line
already says is left out. It is true of the code as it stands.

It doesn't say which task wrote it, which fix round changed it, what the code used to do ("used to",
"no longer", "before X", "now"), or who asked for it or found the problem. That history belongs in
the commit message and the task's own notes. A comment that only pointed at a task goes; one whose
"why" lived in the task says the why itself.

What stays: licence headers; sources and specifications ("after RFC 1951 §3.2.5"); links to issues
in public trackers; a `TODO` without a task number. Test titles follow the same rule: they say what
they check.

`npm run check-comments` (`scripts/check-comments.mjs`, run by `npm run check` and in CI) fails on a
task reference (the word and its number, a fix round's included) in a comment, with its `file:line`,
in every language of `src-app`, `src-shared`, `src-bin`, `src-cli`, `src-vscode`, `scripts`,
`cmake`, `.github` and `CMakeLists.txt`; strings, URLs and identifiers aren't comments and aren't
read. It reads the pages of `docs/en` too, and the two lists of where data comes from
(`src-shared/ops/SOURCES.md`, `src-shared/encodings/SOURCES.md`), whole: headings, links and code
blocks as well, since a page's reader has no list of the tasks. History wording can't be told from a
pattern: the reviews hold it.

### Colours

A colour is never written where it's used: it's a role, in the one table that has its value in the
dark and in the light mode ([COLOURS.md](../architecture/COLOURS.md)). `npm run check-colours`
(`scripts/check-colours.mjs`, run by `npm run check` and in CI) holds it.

## Building the extension

```sh
npm ci --prefix src-vscode   # the extension's own tools (once)
npm run build:vscode         # the app into src-vscode/dist, then src-vscode/out/extension.js
cd src-vscode && npm run vsix     # a .vsix (runs build:vscode again first)
```

How the webview loads the app, its Content Security Policy and the dev server switch
(`BINEYE_DEV_SERVER_URL`): [HOST.md, VS Code](../architecture/HOST.md#loading-the-app).
Packaging, README images and publishing:
[HOST.md, Building the extension](../architecture/HOST.md#building-the-extension).

## Release

The full checklist - from a ready `master` to every channel having the version, and the hotfix
variant: [release.md](release.md). The build and check workflows can
run on self-hosted runners instead of GitHub's machines (the `runners` input, the `RUNNERS`
variable): [self-hosted-runners.md](self-hosted-runners.md). Building a release by hand:

```sh
cmake --preset=release                    # user preset (see Development); Release, into build-release
cmake --build build-release
cmake --build build-release --target package   # NSIS installer (CPack)
cmake --build build-release --target msix      # MSIX for the Microsoft Store
cmake --preset=release-portable && cmake --build build-release-portable   # portable exe
```

Or in one command, from any terminal, leaving `dist/`, `build/` and the dev server alone:
`npm run build:release` (`-- --installer --msix --portable`):
[local-release.md](local-release.md).

The installer and the MSIX carry the VC++ runtime DLLs; the portable exe links the runtime
statically, so it needs a static-runtime triplet (`x64-windows-static` or
`arm64-windows-static`; CMake stops with an error on another one).

Windows builds for **arm64** too: configure from an amd64_arm64 developer environment
(`vcvarsall.bat amd64_arm64`, in CI `.github/actions/setup-msvc`) with the `arm64-windows` /
`arm64-windows-static` triplets. CMake detects the architecture (triplet, or the compiler
without one) and the file names (`BinEye-<v>-win-arm64-*`), the MSIX manifest, the VC runtime
folder and the installer's architecture check all follow it. The x64 names are unchanged.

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
gh workflow run build.yml --ref <branch> -f snap=true                      # ... and the snap (needs Linux)
gh workflow run build.yml --ref <branch> -f windows=false -f linux=false   # web and .vsix only
gh run download <run id> --dir <folder>                                    # the artifacts
```

The web app and the `.vsix` are always built; Windows and Linux are on by default and macOS and
the snap are off (macOS's minutes cost ten times Linux's). The first job runs `set-version --check`
(with `--tag` on a tag) and everything else waits for it.

BitsMixer's WebAssembly engine is built once (the `engine` job, with the caches of
`bitsmixer-engine.yml`'s `wasm` job), and the web app and the `.vsix` are built with it. Those two
builds stop without it, and their jobs look at what was built too
(`scripts/ci/check-web-engine.sh`): BitsMixer without its engine runs nothing. The desktop app runs
an engine of its own, so it embeds a page built without the WebAssembly one (the `page` job), and the
desktop jobs don't wait for the engine.

Artifacts, kept for 7 days:

| Artifact | Contents |
| --- | --- |
| `BinEye-<v>-web` | the web app (`dist/`), with BitsMixer's WebAssembly engine |
| `BinEye-<v>-web-pages` | the documentation's static pages, only for the web server |
| `bineye-<v>-vsix` | `bineye-<v>.vsix`; its README's images point at `https://bineye.lytrax.io/downloads/<v>/vscode/images/` for a tag, at bineye-next for any other run |
| `BinEye-<v>-desktop-page`, `BinEye-<v>-script`, `BinEye-<v>-engine` | what the other jobs take: the page the desktop app embeds (no WebAssembly engine), the agents' script and the WebAssembly engine - not for download |
| `BinEye-<v>-windows` | x64: `BinEye-<v>-win64-installer.exe` (NSIS), `BinEye-<v>-win64-portable.exe`, `BinEye-<v>-win64.msix` (unsigned, for the Store) |
| `BinEye-<v>-windows-arm64` | arm64 (cross-built on the same Windows runner): `BinEye-<v>-win-arm64-installer.exe`, `BinEye-<v>-win-arm64-portable.exe`, `BinEye-<v>-win-arm64.msix` (unsigned, for the Store) |
| `BinEye-<v>-macos` | `BinEye-<v>-macos-arm64.zip`, `BinEye-<v>-macos-x64.zip` (ad-hoc signed, not notarized) |
| `BinEye-<v>-linux` | `BinEye-<v>-linux-x64.AppImage` (built on Ubuntu 22.04 with GCC 12; uses the system's GTK 3 and WebKitGTK 4.1), `BinEye-<v>-appimage-runtime-sources.tar.xz` (the sources of its runtime and of libfuse, which the LGPL asks for beside it) |
| `BinEye-<v>-snap-app` | the snap's staging dir (`usr/` and the `VERSION` file) - the input of the snap job, not for download |
| `BinEye-<v>-snap` | `bineye_<v>_amd64.snap` (strict, core24 with the GNOME extension; packed on the runner with the pinned snapcraft, from the AppImage's binary; starts-checked on the runner) |
| `bineye-cli-<v>-windows`, `bineye-cli-<v>-windows-arm64` | `bineye-cli-<v>-win64.zip`, `bineye-cli-<v>-win-arm64.zip`, built in the Windows jobs |
| `bineye-cli-<v>-macos` | `bineye-cli-<v>-macos-arm64.tar.gz`, `bineye-cli-<v>-macos-x64.tar.gz` (ad-hoc signed, not notarized) |
| `bineye-cli-<v>-linux` | `bineye-cli-<v>-linux-x64.tar.gz` (built on Ubuntu 22.04 with GCC 12; needs glibc 2.35 or newer and nothing else) |

Each platform's job builds `bineye-cli` beside the app, with the app's libraries, and checks the packed
file unpacked into an empty folder: what is in it, the processor, and what it needs from the system.
Where the machine can run the program (Windows x64, macOS arm64, macOS x64 under Rosetta, Linux), it
runs `--version` and the three checks of [The command-line program](#the-command-line-program); the
Linux job also runs it in clean Ubuntu 22.04, Debian 12 and Ubuntu 24.04 images, without a network.

Nothing is deployed or published by this workflow. vcpkg (the tool and its scripts) is checked out
at a pinned commit in `.github/actions/setup-vcpkg`, the same commit as the baseline in
`vcpkg-configuration.json` (see Release). Its binary packages are kept in the Actions cache. The
macOS job fails if the binaries' `minos` or the plist's `LSMinimumSystemVersion` isn't the target
in `cmake/BinEyeMacOS.cmake`, or if the build log shows code or a library built for a newer macOS.
The pinned versions (actions by commit SHA, runner images, the webview fork's commit,
`appimagetool`, the AppImage runtime and the sources of the runtime and its libfuse with their SHA-256, `snapcraft` with its store revision URL
and the store's SHA3-384) are at the top of the workflow, and Emscripten's is in
`.github/actions/setup-emscripten`;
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
  download artifacts the run has, so a run without macOS is fine. A web app or a `.vsix` without
  BitsMixer's engine is refused, for `next` and for production.
- **production:** only a run built from a `v*` tag of a final version (`v2.0.0`, not an RC), the
  tag still on the run's commit, with every artifact (web, static pages, Windows, macOS, Linux, `.vsix`, and `bineye-cli`'s four).
  The version's GitHub release must be published with the same files (`github-release.yml`, below).
  Anything else is refused before the server is contacted.

What goes where (the docroot of the target site):

| Path | Contents |
| --- | --- |
| `/` | the web app (`BinEye-<v>-web`) with its `.htaccess`, `sw.js` and the manifest - this includes the install notes: they are in-app pages (`/help/...`, `src-app/features/docs`), not files on the server |
| `/help-pages/`, `/sitemap.xml`, `/robots.txt` | the documentation's static pages (`BinEye-<v>-web-pages`), which the server gives at their `/help/...` addresses ([DOCS.md](../architecture/DOCS.md#the-static-pages)). A page the site has and this version doesn't becomes an empty file |
| `/docs/en/app/` | `docs/en/app/` of the run's commit (privacy policy, about, links) |
| `/downloads/<v>/` | on `next` only; production's are on the GitHub release. The installers, the portable exes (x64 and arm64), the macOS zips, the AppImage with its runtime's sources, `bineye-<v>.vsix`, `bineye-cli`'s five files and `SHA256SUMS`. No MSIX: it's unsigned and only for the Store (upload it from the `windows` and `windows-arm64` artifacts) |
| `/downloads/<v>/vscode/images/` | the extension README's images (`src-vscode/images/` of the run's commit), which the `.vsix` links to |
| `/downloads/latest.json` | version, date, and per file its name, URL, size and SHA-256 (final versions only) |
| `/downloads/.htaccess` | the 302s of the stable links `win64-installer`, `win64-portable`, `win-arm64-installer`, `win-arm64-portable`, `macos-arm64`, `macos-x64`, `linux-x64-appimage`, `vsix`, `cli-win64`, `cli-win-arm64`, `cli-macos-arm64`, `cli-macos-x64`, `cli-linux-x64` and `SHA256SUMS` to this version's files: on the GitHub release for production, in `/downloads/<v>/` on `next` (final versions only; the docs, the welcome screen, the Store listing and the blog use them) |

The upload order is downloads (with the README images), docs, the web assets, `index.html`, `sw.js`, then `latest.json` and
the redirects: `index.html` comes after the files it names, and `sw.js` after `index.html` (the new
service worker precaches `index.html` when it installs, so it must find the new one). Nothing is
ever deleted: the downloads of the versions before 4.3.0 stay on the server, and so do old hashed assets, which tabs still running
an older version may load. Files are compared by content, so deploying the same run again sends
nothing.

The server's address and account are the secrets `DEPLOY_HOST`, `DEPLOY_PORT` and `DEPLOY_USER`
(the deploy stops first, naming any secret that is missing). The server allows each target's deploy
key (`DEPLOY_KEY_NEXT`, `DEPLOY_KEY_PRODUCTION`, with `DEPLOY_KNOWN_HOSTS`) only to upload into that site (`rrsync -wo -no-del`): it can't read, list
or delete. So the last step checks the result over https: the served files match the uploaded ones,
the downloads match `SHA256SUMS`, and the redirects point at this version. One deploy per target runs
at a time, and a running deploy is never cancelled.

After a production deploy that replaces a 1.5.x site, purge `https://bineye.lytrax.io/sw.js` in
Cloudflare: 1.5.x served it as `immutable` for a year, and Cloudflare keeps that copy.

### The GitHub release (`github-release.yml`)

`.github/workflows/github-release.yml` makes a **draft** of a version's GitHub release from the
`build.yml` run of its `v*` tag: every download, the source of the AppImage's runtime and
`SHA256SUMS`. An RC's draft is marked as a pre-release. Run it again and it replaces the draft's files;
a published release is never changed.

```sh
gh workflow run github-release.yml -f run-id=<run of tag v2.0.0>
gh release edit v2.0.0 --notes-file <notes.md> --draft=false    # publish it
```

The apps, the docs, the Store listing and the blog never link to GitHub's files themselves, but to
the site's `/downloads/<name>`, which always leads to the newest version. `scripts/ci/release-files.sh`
has the list of files and names, for this workflow and `deploy.yml`.

### Publishing the extension (`publish-extension.yml`)

`.github/workflows/publish-extension.yml` publishes the `.vsix` of a `build.yml` run of a `v*` tag
(the tag still on the run's commit, a final version) to the VS Code Marketplace and to Open VSX: the
same file to both, nothing rebuilt. Run it by hand after the production deploy of that run, which
puts the README's images on bineye.lytrax.io. `dry-run` is on by default: every check runs and the
publish commands are only printed.

```sh
gh workflow run publish-extension.yml -f run-id=<run of tag v2.0.0>                    # dry run
gh workflow run publish-extension.yml -f run-id=<run of tag v2.0.0> -f dry-run=false   # publish
gh workflow run publish-extension.yml -f run-id=<run id> -f openvsx=false -f dry-run=false   # Marketplace only
```

It checks that the package is `lytrax.bineye` at the tag's version, that it has BitsMixer's engine,
that every image in its README answers 200 from
`https://bineye.lytrax.io/downloads/<v>/vscode/images/` with the bytes of the tag's commit, and that
neither registry has that version yet. A dry run also takes a branch run (with a warning; its README
points at bineye-next).

- **Marketplace:** Trusted Publishing (`vsce publish --oidc`): the job's GitHub OIDC token is
  exchanged for a 15-minute Marketplace token; there's no secret. It needs a policy on the
  `lytrax` publisher (below). Azure DevOps' global PATs, which 1.x was published with, end on
  2026-12-01.
- **Open VSX:** with its trusted publisher (`ovsx publish --trusted-publishing`) once the extension
  is on Open VSX and no `OVSX_PAT` secret is set; with the `OVSX_PAT` token when that secret is set.
  With neither, the job is skipped with a notice. A trusted publisher can only be registered for an
  extension that already has a version, so the **first version goes with `OVSX_PAT`**. Open VSX
  can't register a private repository (it looks the repository up on GitHub's API without a login,
  which answers 404 for a private one; eclipse-openvsx/openvsx#2350): a private copy keeps
  `OVSX_PAT`.
- **By hand** (no CI): upload the tag run's `.vsix` on the Marketplace's publisher page
  (`https://marketplace.visualstudio.com/manage/publishers/lytrax`, "New extension" / "Update").

### Publishing the snap (`publish-snap.yml`)

`.github/workflows/publish-snap.yml` puts the `BinEye-<v>-snap` of a `build.yml` run of a `v*` tag
(the tag still on the run's commit, a final version) on the Snap Store's `stable` channel: the
same file, nothing rebuilt, uploaded with the pinned snapcraft. `dry-run` is on by default: every
check runs and the upload command is only printed; a dry run also takes a branch run.

```sh
gh workflow run publish-snap.yml -f run-id=<run of tag v2.0.0>                    # dry run
gh workflow run publish-snap.yml -f run-id=<run of tag v2.0.0> -f dry-run=false   # publish to stable
```

It checks the run, then the snap's own metadata: `meta/snap.yaml` must say `bineye`, the tag's
version, `confinement: strict`, with the `bineye` desktop entry inside; the Store (public API, no
login) is asked what `stable` serves now, and an already-released version is refused.

- **One-time Store setup** (by the store account that will own the name): register the name
  `bineye` once on `https://snapcraft.io/register-snap`, then export a macaroon limited to what
  this workflow does and store it as the repository secret `SNAPCRAFT_STORE_CREDENTIALS`:

  ```sh
  snapcraft login           # the store account
  snapcraft export-login --snaps bineye --channels stable \
    --acls package_access,package_push,package_update,package_release ~/snapcraft-bineye.macaroon
  gh secret set SNAPCRAFT_STORE_CREDENTIALS < ~/snapcraft-bineye.macaroon
  ```

- **By hand** (no CI): the same environment variable, then
  `snapcraft upload --release=stable bineye_<v>_amd64.snap`.
- The Store can hold the first upload of a new name for its review; later ones release directly.

**The whole order** - tag, build, test on the machines, deploy to `next` then production, the
Cloudflare purge, the Store, this workflow, post-release, and the hotfix variant - is the checklist
in [release.md](release.md). The first-time steps it names (the
Trusted Publishing policy below, the Open VSX setup after it, the Snap Store name and its
`SNAPCRAFT_STORE_CREDENTIALS` secret) are one-time account setup.

**The trusted publishers name the repository.** A policy made before the source moved to
`LytraX/BinEye` names the private repository BinEye was developed in, and stops matching after the
move: set both up for owner `LytraX`, repository `BinEye` (the Marketplace policy below, Open VSX's
step 4), and remove any old one.

**Marketplace, the Trusted Publishing policy** (once): on
`https://marketplace.visualstudio.com/manage/publishers/lytrax`, Trusted Publishing, Create: a
name, repository owner `LytraX`, repository `BinEye`, workflow `publish-extension.yml`,
environment empty.

**Open VSX checklist** (account, Publisher Agreement and the namespace `LytraX` are done; Open VSX
matches namespace names without case, so the package's `"publisher": "lytrax"` lands there):

1. Wait for the ownership claim of the namespace (the issue in `EclipseFdn/open-vsx.org`). Creating
   a namespace makes you its *contributor*; the claim makes you its *owner* (and the namespace
   "verified"). A contributor can publish with a token, but only an owner can add a trusted
   publisher.
2. Create an access token on `https://open-vsx.org/user-settings/tokens` and save it as the
   repository secret `OVSX_PAT` (Settings, Secrets and variables, Actions). The first version needs
   it.
3. Publish the first version (steps above): the job uses `OVSX_PAT`.
4. Once the repository is public: on `https://open-vsx.org/user-settings/trusted-publishers`, add
   one for `lytrax.bineye`: provider GitHub, owner `LytraX`, repository `BinEye`, workflow
   `publish-extension.yml`, no environment. Then delete the `OVSX_PAT` secret (and the token on Open VSX): later publishes use
   the trusted publisher. Open VSX documents no time limit for using it.

Changes users see go in [CHANGELOG.md](../../../CHANGELOG.md) (the extension's own notes:
[src-vscode/CHANGELOG.md](../../../src-vscode/CHANGELOG.md)).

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
  hand ("Install from VSIX..."), and `publish-extension.yml` refuses to publish it.
- **Tags:** one annotated tag `v<version>` (`v2.0.0`, `v2.0.0-rc.1`) for every channel, made by the
  release flow. The old `ext-v*` tags stay; no new ones.
