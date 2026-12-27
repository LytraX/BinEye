# Self-hosted runners

The workflows run on GitHub's runners unless told otherwise. A private copy of the repository can
run `build.yml`, `checks.yml`, `checks-cpp.yml`, `bitsmixer-engine.yml` and `float-full.yml` on its
own machines instead, as self-hosted GitHub Actions runners: their jobs then use no Actions minutes
(GitHub counts Windows minutes x2 and macOS minutes x10). `deploy.yml`, `publish-extension.yml` and
`publish-snap.yml` always run on GitHub's runners.

The public repository uses GitHub's runners only: a self-hosted runner there would run code that
anyone can propose. The workflows hold to this even when `RUNNERS` says `self` (below).

## Choosing GitHub or the runners

Every job's `runs-on` picks a GitHub image (`ubuntu-24.04`, `ubuntu-22.04`, `windows-2025-vs2026`,
`macos-15`) or a runner label, from the first of these that is set:

1. The **`runners` input** of a manual run: `github` or `self`. The web form (**Run workflow**)
   preselects `github`. From the CLI:

   ```sh
   gh workflow run build.yml --ref <branch> -f runners=self -f macos=true -f snap=true
   gh workflow run checks.yml --ref <branch> -f runners=self
   ```

   A CLI run without `-f runners` leaves the input empty, so the variable below decides.
2. The **repository variable `RUNNERS`** (Settings → Secrets and variables → Actions → Variables):
   `self` or `github`. It covers the runs that have no input: a tag push (the release build), the
   pull-request checks, the nightly and weekly runs of
   the C++ workflows and the weekly build.
3. Neither set: `github`.

**A public repository and a pull request from a fork always run on GitHub's runners**, whatever
`RUNNERS` says (the scheduled runs aside, below). The workflows with a `pull_request` trigger use
the same condition for their choice:

```yaml
((github.event.repository.private && (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository)) && (inputs.runners || vars.RUNNERS || 'github') || 'github')
```

`build.yml` has no pull requests and checks only `github.event.repository.private`. A scheduled
run's event carries no repository, so `bitsmixer-engine.yml` and `build.yml` also accept
`github.event_name == 'schedule'` there: a schedule runs only the default branch's own code. In a
public repository those scheduled runs are the only ones `RUNNERS=self` would still send to a
self-hosted runner, so leave `RUNNERS` unset there.

`float-full.yml` (the float core's full sample plan) differs in one way: when the choice is
`github`, a public repository runs it on GitHub's runner, and a private one skips it (it shows as
skipped on the pull request, which doesn't block a merge), so it uses no Actions minutes there.

Where a run's jobs landed: `gh run view <run id> --json jobs --jq '.jobs[] | [.name, .runnerName] | @tsv'`.

A job for a runner that is offline waits in the queue (up to 24 hours, then GitHub cancels it);
nothing falls back to GitHub's runners by itself. Start the machine, or cancel the run and run it
again with `-f runners=github` (for a tag push or the pull-request checks, set `RUNNERS=github`
first).

## What a runner must have

Four labels. A runner takes one job at a time; several runners can share a label.

| Label | System | Jobs |
| --- | --- | --- |
| `bineye-linux` | Ubuntu 22.04, x64 (the AppImage's glibc) | `version`, `page`, `engine`, `web`, `vsix`, `linux`, `checks`, `linux-compile`, `float-full`, and the engine's Linux jobs |
| `bineye-windows` | Windows, x64 | `windows (x64)`, `windows (arm64)`, the engine's Windows job |
| `bineye-macos` | macOS on Apple Silicon | `macos`, the engine's macOS job |
| `bineye-snap` | Ubuntu 24.04 with systemd and snapd | `snap` |

- **Linux (`bineye-linux`):** what GitHub's image has and the jobs assume: `git curl
  ca-certificates zip unzip tar xz-utils jq openssl build-essential cmake bubblewrap`, and user
  namespaces open to the runner's user (`bwrap` runs `bineye-cli` in clean Linux images with them,
  without root). The runner's user needs
  passwordless `sudo`: the jobs install the rest themselves with `scripts/ci/install-linux-packages.sh`
  (`ninja-build`, `pkg-config`, GCC 12, the GTK and WebKitGTK dev packages), which takes
  `/var/lock/bineye-apt.lock` so that runners on one machine don't run apt at the same time.
  BitsMixer's sanitizer and fuzz jobs call `clang-20` and `clang++-20` on a self-hosted runner
  (Ubuntu 22.04's clang 14 has an AddressSanitizer that can fail to start on some kernels); install
  them from LLVM's apt repository beside the system's clang.
- **Windows (`bineye-windows`):** Visual Studio 18 (2026) with the C++ workload, its CMake tools
  and the ARM64 tools (the jobs ask for `[18.0,19.0)`), the Windows SDK (`makeappx`, `MakePri`),
  NSIS (`makensis`), Git for Windows and PowerShell 7. Git's `bin` folder must come first on the
  runner's `PATH`: a `shell: bash` step otherwise finds `C:\Windows\System32\bash.exe`, which starts WSL.
- **macOS (`bineye-macos`):** Xcode and its Command Line Tools (`clang`, `codesign`, `lipo`,
  `vtool`, `ditto`, `PlistBuddy`), `cmake` and `ninja`. With Rosetta, the job also runs the x64
  `bineye-cli`; without it, only checks the file.
- **Snap (`bineye-snap`):** systemd and snapd, and passwordless `sudo`: the job installs the
  pinned snapcraft and packs as root.

Optional environment, in the runner's `.env`:

- `BINEYE_VCPKG_CACHE`: a folder for vcpkg's binary cache. `setup-vcpkg` then uses it instead of
  the Actions cache; it only grows, so empty it now and then. Beside it the action keeps
  `vcpkg-git` and `vcpkg-tool`, which are safe to delete.
- `BINEYE_CCACHE_DIR`, with `ccache` installed: the compiler cache of the C++ jobs
  (`scripts/ci/setup-ccache.sh`). Without either, the jobs compile without a cache. GitHub's runners
  download ccache and keep its files in the Actions cache (`.github/actions/setup-ccache`).

## What the jobs do for a reused runner

GitHub's machines are fresh for every job; a self-hosted one keeps what the last job left. The
workflows handle both:

- `actions/checkout` cleans the workspace (`git clean -ffdx`, the build folders and the nested
  `webview/` checkout included). The runner empties `RUNNER_TEMP` for every job, which covers the
  vcpkg clone and the AppImage tools.
- `snap`: Pack runs as root, so the job starts by giving the workspace back to the job's user
  (**Own the workspace**), removes a `bineye` snap left from an earlier run before its start check,
  and removes the test install at the end.
- Node jobs on a self-hosted runner use npm's local cache; on GitHub's runners `setup-node`
  restores and saves its npm cache.
