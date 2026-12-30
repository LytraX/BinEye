# CI checks

A pull request into `master` or a `release/**` branch runs these workflows on GitHub Actions. A
pull request from a fork always runs on GitHub's runners, with a read-only token and no secrets
([Self-hosted runners](self-hosted-runners.md) says how the runner is chosen). Each workflow can
also be started by hand from the Actions tab. A new push to the same pull request cancels the run
still going for the older commit.

| Workflow | When | What |
| --- | --- | --- |
| **Checks** (`checks.yml`) | every pull request | the checks below; 15 minutes at most |
| **Checks (C++)** (`checks-cpp.yml`) | a change to the desktop app (`src-bin`), CMake, vcpkg, the engine and its ops, `bineye-cli` (`src-cli`, `scripts/cli`) or the TypeScript it runs (`src-shared/typescript`, the texts) | the desktop app compiled on Ubuntu 22.04 with GCC 12, where a warning in our own code fails it; `bineye-cli` built there and its three checks run: the ops' examples, results written into files, and the agents' server |
| **BitsMixer engine** (`bitsmixer-engine.yml`) | a change to the engine, the ops, their scripts or the formats they read | the ops' schema, the code's format and the libraries' licenses; the engine and its vectors natively (Linux and Windows; only Linux on a pull request that changes nothing but TypeScript) and as WebAssembly, with the same results. Not on the pull request but every night on `master`: macOS, AddressSanitizer and ThreadSanitizer, and a short fuzz run of what changed that day. Every op is fuzzed longer once a week |
| **Float full** (`float-full.yml`) | a change under `src-shared/typescript/utils/float` | every case of the float core's sample plan (below) |

The build of a release (`build.yml`), the deploy and the publishing workflows never run on a pull
request: [Development](development.md#release). `build.yml` also builds every package from `master`
once a week, so a change that breaks one shows within days. A change to the packaging itself is
better checked before the merge: start `build.yml` by hand on its branch.

What is built on Ubuntu 22.04 for Linux is compiled by GCC 12, not by the system's GCC 11, in the release
and in the checks alike. `.github/actions/setup-gcc` installs it and is the one place that names the
version. vcpkg's packages are built by the same compiler, and the caches' keys have its version: after a
change of compiler the first run builds every package again (about 10 minutes more).

The two C++ workflows also run every night but Sunday's on `master`. That run keeps the compiler cache
(ccache, `.github/actions/setup-ccache`) that pull requests start from: a pull request compiles what
its change touches and reads the rest, and never writes the cache. `build.yml` compiles without it,
so a release is built from its sources alone. To run macOS, the sanitizers and the fuzz job on a branch,
start **BitsMixer engine** there by hand:

```sh
gh workflow run bitsmixer-engine.yml --ref <branch> -f macos=true
```

**Checks** builds the web app and the extension without BitsMixer's WebAssembly engine, so it passes
without one; the engine is built and tested by **BitsMixer engine**. Only `build.yml` puts the two
together: its web app and its `.vsix` have the engine, or the build fails
([Development](development.md#release-builds-on-github-buildyml)).

## Checks

1. `npm ci` for the app and for the extension (`src-vscode`).
2. `npm run set-version -- --check`: every copy of the version matches `package.json`.
3. `npm run check`: no task references in comments and in the docs, no colour outside the app's
   [table](../architecture/COLOURS.md), the ops' texts, the
   [documentation](../architecture/DOCS.md#checks)'s pages, the type-check of the app and the
   extension, lint (`eslint`; warnings don't fail it, errors do) and the tests (`jest`). They run side
   by side from 8 cores up, else one after the other.
4. `npm run compose:docs`: the composed page under `docs/en/app` is up to date.
5. `node scripts/bitsmixer/check-version-bump.mjs`: the versions of BitsMixer's ops, format
   descriptions and built-in chains, against the last release's tag
   ([ENGINE.md, How to add an op](../architecture/bitsmixer/ENGINE.md#how-to-add-an-op), "Versions").
6. The web app, the documentation's static pages ([DOCS.md](../architecture/DOCS.md#the-static-pages))
   and the extension are built.
7. `node scripts/third-party-notices.mjs --check`: `THIRD-PARTY-NOTICES.txt` lists every package
   in the two builds, each under a license BinEye can ship.

Locally, `npm run check` runs step 3; the others run the same way from the repository's root.

CI runs on Linux, where file names are case-sensitive. An import whose case differs from the file
name (`./Block` for `block.tsx`) works on Windows and macOS but fails in CI; so does a test that
builds paths with `\`. Use the exact file name and `path.join` / `/`.

## Float full

`npm test` checks a seeded stride of the float core's samples (every 29th case of
`src-shared/typescript/utils/float/arith-samples.test.ts`), which keeps it fast. **Float full** runs every case:
`npm run test:float-full`, the float tests with `FLOAT_SAMPLES=full` (every E4M3 and E5M2 pair,
100,000 binary16 and bfloat16 pairs, 20,000 cases per operation; see
[Float Operation Nodes](../architecture/sheets/calculator/nodes/FLOAT_OPERATION.md), "The test
plan"). It takes about 2.5 minutes after `npm ci`. Locally: `npm run test:float-full` (extra
arguments go to jest, as in `npm run test:float-full -- --verbose`).

## Reading a failure

Open the failed run (the red cross beside the commit or on the pull request, then **Details**) and
expand the red step. Its name says which part failed. In **Type-check, lint and test**, look at the
last command echoed before the error (`> tsc ...`, `> eslint ...` or `> jest`): TypeScript and
ESLint print `file:line` for each problem, and Jest prints the failing tests under `FAIL`. A run
that shows **cancelled** was replaced by a newer push. One stopped at its time limit usually means
a test hangs. The jobs that compile C++ have longer limits on GitHub's runners than on self-hosted
ones: without a cache they build every library from source.
