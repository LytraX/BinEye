# Self-hosted runners

For developers. `build.yml`, `checks.yml` and `checks-cpp.yml` can run on self-hosted GitHub
Actions runners on the developer's own machines instead of GitHub's images. `float-full.yml` runs
only on them: with `github` chosen, its job is skipped. Self-hosted jobs don't
use the account's Actions minutes, while GitHub's Windows minutes count x2 and macOS minutes x10.
`deploy.yml`, `publish-extension.yml` and `publish-snap.yml` always run on GitHub.

The runners are registered on `clytras/BinEyeApp` only (a private repository: a pull request from
a fork can't reach them). The Linux instances share the `bineye-linux` label. The other runners
use a label matching their name.

| Runner (label) | Machine | Runner folder | Jobs |
| --- | --- | --- | --- |
| `bineye-windows` | the Windows PC | `D:\Runners\bineye-windows\` | `windows (x64)`, `windows (arm64)` |
| `bineye-linux` | WSL distribution `BinEyeLinux` (Ubuntu 22.04) on that PC | `/home/runner/actions-runner/` | `version`, `web`, `vsix`, `linux`, `checks`, `linux-compile`, `float-full` |
| `bineye-linux-2`, `bineye-linux-3` (`bineye-linux`) | The same `BinEyeLinux` distribution | `/home/runner/actions-runner-2/`, `/home/runner/actions-runner-3/` | The same Linux jobs, including BitsMixer engine CI |
| `bineye-snap` | WSL distribution `BinEyeSnap` (Ubuntu 24.04) on that PC | `/home/runner/actions-runner/` | `snap` |
| `bineye-macos` | the Mac mini (`ssh LtrxMM`) | `~/actions-runner/bineye-macos/` | `macos` |

A runner takes one job at a time. The Windows architectures share one runner. The three
`bineye-linux` instances can take separate jobs in the same WSL distribution. Snap jobs use
`bineye-snap` in their own distribution.

## Choosing GitHub or the runners

Every job's `runs-on` picks its GitHub image (`ubuntu-24.04`, `ubuntu-22.04`, `windows-2022`,
`macos-15`) or its runner label, from the first of these that is set:

1. The **`runners` input** of a manual run: `github` or `self`. The web form (**Run workflow**)
   preselects `github`, the first option. From the CLI:

   ```sh
   gh workflow run build.yml --ref <branch> -f runners=self -f macos=true -f snap=true
   gh workflow run checks.yml --ref <branch> -f runners=self
   gh workflow run checks-cpp.yml --ref <branch> -f runners=self
   gh workflow run float-full.yml --ref <branch> -f runners=self
   ```

   A CLI run without `-f runners` leaves the input empty, so the variable below decides.
2. The **repository variable `RUNNERS`** (Settings → Secrets and variables → Actions → Variables):
   `self` or `github`. It covers the runs that have no input: a tag push (the release build) and
   the pull-request checks.
3. Neither set: `github`. Until `RUNNERS` is set, nothing changes for runs without the input.

`float-full.yml` has no GitHub image: when the choice is `github`, its `float-full` job is skipped
(it shows as skipped on the PR, which doesn't block a merge), so it never uses Actions minutes.

Check where a run's jobs landed with
`gh run view <run id> --json jobs --jq '.jobs[] | [.name, .runnerName] | @tsv'`.

## When a machine is off

A job for a runner that is offline waits in the queue (up to 24 hours, then GitHub cancels it).
Nothing falls back to GitHub by itself. Either start the machine, or cancel the run
(`gh run cancel <run id>`) and run it again with `-f runners=github`. For a tag push or the PR
checks, set `RUNNERS=github` first. A Windows restart, a logoff, `wsl --shutdown` or a WSL update
stops the runners on the PC, along with any job running on them.

## The Windows PC

### Folders

- `D:\Runners\bineye-windows\`: the runner (`config.cmd`, `run.cmd`, `bin\`, `externals\`), its
  registration (`.runner`, `.credentials`, `.credentials_rsaparams`: keep these private), its logs
  (`_diag\`) and its work folder (`_work\`: the checkouts, `_temp\` (`RUNNER_TEMP`, emptied for
  every job) and `_tool\` (the Node versions `setup-node` downloads)).
  - `.env`: `BINEYE_VCPKG_CACHE=D:/Runners/cache/vcpkg` and `PATH=...`, the runner's whole
    `PATH`, fixed when it was written. The runner loads every line of `.env` into its
    environment when it starts, and its jobs inherit it. A runner started by `run.cmd` or
    `run.sh` does not read `.path`; only the service script `runsvc.sh` (the Mac's launchd
    service) does. The `PATH` is the machine and user `PATH` with `C:\Program Files\Git\bin`
    first, followed by `C:\Program Files (x86)\NSIS` (`makensis` for CPack) and
    `C:\Program Files (x86)\Microsoft Visual Studio\Installer` (`vswhere`, which `vcvarsall`
    calls). Git's `bin` must come first: `shell: bash` steps (such as `setup-vcpkg`) otherwise
    find `C:\Windows\System32\bash.exe`, which starts the default WSL distribution. After
    installing a tool, rewrite the `PATH` line and restart the runner.
- `D:\Runners\cache\vcpkg\`: the vcpkg binary cache of the Windows jobs, x64 and arm64 (vcpkg's
  ABI hashes keep them apart). It persists, so it takes the place of the Actions cache. Delete
  its contents to force a rebuild of every port.
- `D:\Runners\wsl\BinEyeLinux\` and `D:\Runners\wsl\BinEyeSnap\`: the two WSL distributions
  (`ext4.vhdx`).

The Windows jobs use what the PC has installed: Visual Studio 2022 (with `setup-msvc` asking for
`[17.0,18.0)`, Visual Studio 2026 is ignored), the Windows SDK's `makeappx` and `MakePri`
(through `vcvarsall`), CMake, NSIS, Git and PowerShell 7.

### The WSL distributions

Both have `/etc/wsl.conf` with `[boot] systemd=true` and `[interop] appendWindowsPath=false`.
Without the Windows `PATH`, a tool missing in Linux (such as `cmake`) can't resolve to a Windows
`.exe`. Each has a `runner` user with passwordless sudo (`/etc/sudoers.d/runner`), which the
jobs' `sudo apt-get` and `sudo snapcraft` need, and runs nothing else.

- `BinEyeLinux`: the runner in `/home/runner/actions-runner/`, its vcpkg cache in
  `/home/runner/cache/vcpkg/` (`BINEYE_VCPKG_CACHE` in the runner's `.env`). Installed beyond the
  image: `git curl ca-certificates zip unzip tar xz-utils jq openssl sudo build-essential cmake`
  (what GitHub's image has and the jobs or vcpkg's bootstrap assume). The jobs install the rest
  themselves (`ninja-build`, `pkg-config`, the GTK and WebKitGTK dev packages).
  - **clang-20 beside the system's clang 14** (2026-11-17), for BitsMixer's fuzz job: Ubuntu
    22.04's clang 14 has an AddressSanitizer that can die as it starts on WSL's kernel
    (`vm.mmap_rnd_bits = 32`; fixed in LLVM 18). From LLVM's own repository, as root
    (`wsl -d BinEyeLinux -u root`):

    ```sh
    install -d -m 0755 /etc/apt/keyrings
    curl -fsSL https://apt.llvm.org/llvm-snapshot.gpg.key -o /etc/apt/keyrings/apt.llvm.org.asc
    echo "deb [signed-by=/etc/apt/keyrings/apt.llvm.org.asc] https://apt.llvm.org/jammy/ llvm-toolchain-jammy-20 main" \
      > /etc/apt/sources.list.d/llvm-20.list
    apt-get update && apt-get install -y --no-install-recommends clang-20 libclang-rt-20-dev lld-20
    ```

    The key's fingerprint is `6084 F3CF 814B 57C1 CF12 EFD5 15CF 4D18 AF4F 7421`. Jobs call it by
    name (`clang-20`); `clang` stays 14, and gcc, glibc and the AppImage build don't change.
- `BinEyeSnap`: the runner in `/home/runner/actions-runner/`, with no vcpkg cache (the snap job
  builds nothing). snapd keeps snapcraft and the gnome build and content snaps between runs, so a
  warm pack takes seconds.

In both, the runner's `.env` sets
`PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin`. `/snap/bin`
holds `snapcraft` and the installed snaps, and a non-login `wsl.exe` shell doesn't add it.

WSL stops a distribution about 15 seconds after the last `wsl.exe` process on Windows ends,
even with systemd services running inside. The runner therefore runs in the foreground of a
`wsl.exe` that a Scheduled Task holds open, which also keeps the distribution running.

### Starting and stopping

The base setup uses three Scheduled Tasks to start the runners at the user's logon, each under
`conhost.exe --headless` (no window). They have no time limit and restart after a failure:
`BinEye runner (windows)` runs `D:\Runners\bineye-windows\run.cmd`; `BinEye runner (linux)` and
`BinEye runner (snap)` run `D:\Runners\wsl\run-runner.ps1` for `BinEyeLinux` and `BinEyeSnap`.

The WSL runners need that script because WSL can stop under them: a WSL or Docker Desktop update,
or a `wsl --shutdown`. The runner then ends with code 0, which the task doesn't count as a
failure, so it stayed offline and jobs sat in the queue (2026-11-11). The script runs the runner
in the foreground of `wsl.exe` and starts it again 30 s after it ends, however it ends:

```powershell
# D:\Runners\wsl\run-runner.ps1
param(
  [Parameter(Mandatory)][ValidateSet('BinEyeLinux', 'BinEyeSnap')][string]$Distro,
  [ValidateSet('actions-runner', 'actions-runner-2', 'actions-runner-3')]
  [string]$RunnerFolder = 'actions-runner'
)

while ($true) {
  & wsl.exe -d $Distro -u runner -- "/home/runner/$RunnerFolder/run.sh"
  Start-Sleep -Seconds 30
}
```

To create the tasks (as the user, in PowerShell):

```powershell
$user = "$env:USERDOMAIN\$env:USERNAME"
$loop = '--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File D:\Runners\wsl\run-runner.ps1 -Distro'
$tasks = @{
  'BinEye runner (windows)' = '--headless D:\Runners\bineye-windows\run.cmd'
  'BinEye runner (linux)'   = "$loop BinEyeLinux"
  'BinEye runner (snap)'    = "$loop BinEyeSnap"
}
foreach ($name in $tasks.Keys) {
  $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument $tasks[$name] -WorkingDirectory D:\Runners
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -MultipleInstances IgnoreNew -StartWhenAvailable
  Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force
}
```

- Start now: `Start-ScheduledTask 'BinEye runner (windows)'` (and so on).
- Stop: `Stop-ScheduledTask '<name>'`. If another runner uses the same distribution, follow the
  per-instance stop steps below. To stop the entire distribution, stop all its tasks first and
  then use `wsl --terminate <distribution>`.
- Check them at the start of a working session and before pushing anything to CI: the status
  command below, and `Get-ScheduledTask 'BinEye runner*'` (the enabled runners show `Running`).
  If `Runner.Listener.exe` from `D:\Runners\bineye-windows\bin\` still runs after the task stops,
  stop that process.
- Status: `gh api repos/clytras/BinEyeApp/actions/runners --jq '.runners[] | [.name, .status, .busy] | @tsv'`.
- After a stop that kills the runner (a stopped task, `wsl --terminate`), its session stays on
  GitHub for a few minutes. The restarted runner logs "A session for this runner already
  exists" and retries every 30 s until it can connect, about 2–3 minutes. Jobs wait in the
  queue meanwhile. Wait for `online` before dispatching (2026-11-06: about 2.5 minutes).

### Additional Linux instances

Set up `bineye-linux-2` and `bineye-linux-3` in `BinEyeLinux` with the orchestrator. Each instance
registers with the `bineye-linux` label so the existing jobs can land on any of the three. Keep
the 64 GiB WSL ceiling. Activate the new instances after jobs from earlier workflow revisions
finish so package installs on all active instances take the shared lock.

`scripts/ci/add-linux-runners.ps1` does steps 1 to 5 in one run (PowerShell 7, as the signed-in
user, nothing queued): it downloads the latest runner release, checks its SHA-256 against the
release notes and the asset's digest, unpacks, registers, writes each `.env`, updates
`run-runner.ps1`, creates and starts the tasks, restarts the original instance and waits for all
three to be online. The steps below are what it does.

| Resource | How jobs use it |
| --- | --- |
| Runner work, checkouts, `RUNNER_TEMP` and Node tool installs | Each runner has its own `_work`, including `_temp` and `_tool`. Each checkout, build, report, generated fixture, corpus and artifact staging path under it belongs to that runner's current job. |
| vcpkg | The checkout (`VCPKG_ROOT`), registry cache, downloads, build trees, package staging and installed packages are job-local. The binary cache persists in a separate directory for each runner. The extra copies use more disk and each instance warms its own cache. |
| Emscripten | The clone, activation config and Emscripten sysroot cache are under the job's `RUNNER_TEMP`. |
| Compiler objects | ccache keeps objects in each instance's persistent `BINEYE_CCACHE_DIR` when configured. |
| npm and pip | The new instances set distinct persistent npm cache paths. On self-hosted runners, npm uses the calling instance's local cache directly. The spec job installs clang-format into a private venv with pip's download cache disabled. |
| Fuzz corpus | LibFuzzer writes and prunes its own runner's corpus. The original instance keeps its existing directory. |
| Linux packages | All instances share the installed tools, apt lists and dpkg database. Job installs take `/var/lock/bineye-apt.lock` over both apt commands. Schedule administrator package upgrades while jobs are idle. |
| Temporary files and ports | Engine tests make unique spill and report directories for each process, the fuzz container uses its PID in its temporary filename, and other engine jobs use job-local paths. Engine jobs have no listening sockets. The AppImage tool extracts into the job's `RUNNER_TEMP` and writes the package in the job's workspace. The installed-snap smoke test uses a separate distribution and discovers the app's chosen port. |

1. Update `D:\Runners\wsl\run-runner.ps1` from the listing above. The existing tasks can keep
   using its default folder.
2. In the repository's Actions runner settings, use **New self-hosted runner** to find the Linux
   x64 archive and expected checksum. In `wsl -d BinEyeLinux -u runner`, unpack the verified
   archive into each fresh folder.

   ```bash
   archive=/path/to/actions-runner-linux-x64.tar.gz
   for instance in 2 3; do
     dir="$HOME/actions-runner-$instance"
     mkdir "$dir" && tar -xzf "$archive" -C "$dir" || break
   done
   ```

3. In PowerShell 7 with authenticated `gh`, register each instance from its folder. Leave
   `GH_DEBUG` unset and turn off PowerShell transcripts. The token goes through the pipe into
   the runner's configuration command. If one registration fails, check its status before
   trying it again.

   ```powershell
   $register = @'
   set +x
   cd "/home/runner/actions-runner-$1" || exit
   IFS= read -r token || exit 1
   token=${token%$'\r'}
   [ -n "$token" ] || exit 1
   ./config.sh --unattended --url https://github.com/clytras/BinEyeApp \
     --token "$token" --name "bineye-linux-$1" --labels bineye-linux --work _work
   '@
   foreach ($instance in 2, 3) {
     gh api -X POST repos/clytras/BinEyeApp/actions/runners/registration-token --jq .token |
       wsl.exe -d BinEyeLinux -u runner -e bash -c ($register -replace "`r", '') bash $instance
     if ($LASTEXITCODE -ne 0) { throw "Registration failed for bineye-linux-$instance" }
   }
   ```

4. In `wsl -d BinEyeLinux -u runner`, append the job environment to the two newly configured
   instances, once per instance. The build limits leave capacity for concurrent compiles and
   tests on the same PC.

   ```bash
   for instance in 2 3; do
     dir="$HOME/actions-runner-$instance"
     cache="$HOME/cache/bineye-linux-$instance"
     mkdir -p "$cache/vcpkg" "$cache/npm"
     cat >> "$dir/.env" <<EOF
   PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin
   BINEYE_VCPKG_CACHE=$cache/vcpkg
   npm_config_cache=$cache/npm
   CMAKE_BUILD_PARALLEL_LEVEL=16
   VCPKG_MAX_CONCURRENCY=16
   EOF
   done
   ```

   Set the same two build limits in the original instance's `.env` and restart it when idle.
   The original instance can keep its existing npm and vcpkg paths.

5. In PowerShell, add `'BinEye runner (linux-2)' = "$loop BinEyeLinux -RunnerFolder actions-runner-2"`
   and `'BinEye runner (linux-3)' = "$loop BinEyeLinux -RunnerFolder actions-runner-3"` to the
   Scheduled Task definitions above. Use the same logon, restart and headless settings, then
   start each new task. Check the names, shared label and online status.

   ```powershell
   gh api repos/clytras/BinEyeApp/actions/runners --jq '.runners[] | [.name, .status, .busy, [.labels[].name]]'
   ```

#### Stop and remove one instance

Wait for the instance to be idle. Run `Stop-ScheduledTask 'BinEye runner (linux-2)'` in PowerShell
to stop its task first. If the WSL listener is still
running, in `wsl -d BinEyeLinux -u runner` select its process by the full executable path
and send it an interrupt. Set `instance=3` to select the third runner.

```bash
instance=2
listener="$HOME/actions-runner-$instance/bin/Runner.Listener"
for pid in $(pgrep -u "$(id -u)" -x 'Runner.Listener'); do
  if [ "$(readlink "/proc/$pid/exe")" = "$listener" ]; then
    kill -INT "$pid"
  fi
done
```

Check that the instance stays offline before unregistering it. Use the same PowerShell 7
settings and pipe the removal token from the folder of the instance being removed.

```powershell
$instance = 2
$remove = @'
set +x
cd "/home/runner/actions-runner-$1" || exit
IFS= read -r token || exit 1
token=${token%$'\r'}
[ -n "$token" ] || exit 1
./config.sh remove --token "$token"
'@
gh api -X POST repos/clytras/BinEyeApp/actions/runners/remove-token --jq .token |
  wsl.exe -d BinEyeLinux -u runner -e bash -c ($remove -replace "`r", '') bash $instance
if ($LASTEXITCODE -eq 0) {
  Unregister-ScheduledTask "BinEye runner (linux-$instance)" -Confirm:$false
}
```

After unregistering, remove that instance's folder and its cache if desired. The distribution
and the other runner folders serve the other instances.

## The Mac mini

- `~/actions-runner/bineye-macos/`: the runner (the same files as on Windows). `.env` holds
  `BINEYE_VCPKG_CACHE=$HOME/actions-runner/cache/vcpkg` (written out as the full path) and
  `LANG=en_US.UTF-8`. `.path` is `/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`.
- `~/actions-runner/cache/vcpkg/`: the vcpkg binary cache (arm64-osx and x64-osx).
- Tools: Xcode (and its Command Line Tools: `clang`, `codesign`, `lipo`, `vtool`, `ditto`,
  `PlistBuddy`), Homebrew `cmake` and `ninja`.
- Started by launchd as a LaunchAgent of the logged-in user,
  `~/Library/LaunchAgents/actions.runner.clytras-BinEyeApp.bineye-macos.plist` (`RunAtLoad`).
  Its output goes to `~/Library/Logs/actions.runner.clytras-BinEyeApp.bineye-macos/`. A
  LaunchAgent runs only while that user is logged in. In the runner folder:
  `./svc.sh start`, `./svc.sh stop`, `./svc.sh status`. Over ssh, after `svc.sh install` or
  `svc.sh start`, launchd may hold the job back (`runs = 0` in
  `launchctl print gui/$(id -u)/actions.runner.clytras-BinEyeApp.bineye-macos`):
  `launchctl kickstart gui/$(id -u)/actions.runner.clytras-BinEyeApp.bineye-macos` starts it.

## Updating

A runner updates itself when GitHub requires a newer version: it downloads the new release,
restarts and keeps its registration. On Windows and in WSL, `run.cmd`/`run.sh` restarts it after
the update, and on the Mac launchd does. To update the machines' tools: on the Mac use
`brew upgrade cmake ninja`, in a distribution `sudo apt-get update && sudo apt-get upgrade` (as
`runner`, from `wsl -d <distro> -u runner`), and on Windows the Visual Studio Installer. A tool
update can change the binaries vcpkg builds (a new compiler changes every port's ABI hash, and
vcpkg then rebuilds the ports into the same cache). After installing a new tool on Windows,
rewrite the `PATH` line in `.env`.

## Removing a runner

Unregister it from GitHub first (from the runner folder, with the runner stopped):

```sh
./config.sh remove --token "$(gh api -X POST repos/clytras/BinEyeApp/actions/runners/remove-token --jq .token)"
```

(Windows: `.\config.cmd remove --token (gh api -X POST repos/clytras/BinEyeApp/actions/runners/remove-token --jq .token)`.)
Then:

- Windows: `Unregister-ScheduledTask 'BinEye runner (windows)' -Confirm:$false`, then delete
  `D:\Runners\bineye-windows\` (and `D:\Runners\cache\vcpkg\` when no runner uses it).
- WSL: unregister the runner's Scheduled Task and remove its installation folder. Use
  `wsl --unregister <distribution>` only when retiring the entire distribution and every instance
  in it. That deletes everything in the distribution, including its folder under `D:\Runners\wsl\`.
- Mac: in `~/actions-runner/bineye-macos/`, `./svc.sh stop` and `./svc.sh uninstall` (removes the
  LaunchAgent), then delete `~/actions-runner/`.

If a machine is gone and `config remove` can't run, delete the runner on GitHub instead:
`gh api -X DELETE repos/clytras/BinEyeApp/actions/runners/<id>` (the id is in the status list
with `--jq '.runners[] | [.id, .name] | @tsv'`).

## Registering a runner again

The runner's `config` with `--unattended --replace --name <name> --labels <name> --work _work`,
and a registration token passed to it directly, never stored:

```sh
gh api -X POST repos/clytras/BinEyeApp/actions/runners/registration-token --jq .token |
  { read -r t; ./config.sh --unattended --replace --url https://github.com/clytras/BinEyeApp \
      --token "$t" --name bineye-linux --labels bineye-linux --work _work; }
```

On Linux and the Mac, `config.sh` writes `.path` from the `PATH` it runs with (only the Mac's
service reads it) and `.env` from a few variables (`LANG`). Run it with the `PATH` above, then
restore the cache paths and, in WSL, the `PATH` line in `.env`.

## Enable the compiler cache

`scripts/ci/enable-ccache.ps1` does all of it in one run (PowerShell 7, as the account the
runners run as, nothing queued): ccache in `BinEyeLinux` under the jobs' apt lock, winget's
package on Windows (into `%LOCALAPPDATA%\Microsoft\WinGet\Links`, added to the end of the
runner's `.env` `PATH`), Homebrew's on the Mac over ssh, each instance's `BINEYE_CCACHE_DIR`, and
a restart of every runner it changed. The table below is what it sets.

Install ccache as the machine's administrator while the runners are idle. Add the absolute
`BINEYE_CCACHE_DIR` value to each runner's `.env` and restart the runner so its jobs inherit it.
Use a persistent folder next to each runner instance's vcpkg cache.

| Runner | Install command | Line in the runner's `.env` |
| --- | --- | --- |
| Original Linux instance | `sudo apt-get install ccache` in `BinEyeLinux` | `BINEYE_CCACHE_DIR=/home/runner/cache/ccache` |
| Linux instances 2 and 3 | Use the same distribution install | `BINEYE_CCACHE_DIR=/home/runner/cache/bineye-linux-2/ccache` or `BINEYE_CCACHE_DIR=/home/runner/cache/bineye-linux-3/ccache`, respectively |
| macOS | `brew install ccache` | `BINEYE_CCACHE_DIR=/Users/<user>/actions-runner/cache/ccache`, with the runner account's actual home |
| Windows | `winget install --id Ccache.Ccache --exact` | `BINEYE_CCACHE_DIR=D:/Runners/cache/ccache` |

On Windows, put the directory containing `ccache.exe` on the runner's `.env` `PATH` without
changing the position of Git's `bin`. On macOS, ensure the service's `.path` includes the
Homebrew bin directory. The account running each instance needs write access to its cache
folder. The setup step reports when ccache or its directory setting is missing.

The engine builds and `Checks (C++)` use a 2 GiB cap per instance. Watch the build step's
ccache statistics for the job's hits and misses and the cache's total size. The instances warm
independently, so compare builds on the same runner. The snap runner does not use this cache.

### Diagnose a slow Windows npm install

The native engine job logs the npm cache path and installs the production dependencies. If it
is still slow, use Microsoft Defender's performance recording from an elevated PowerShell
while an existing install runs. Review the report for paths under the runner's work folder.

```powershell
New-MpPerformanceRecording -RecordTo "$env:TEMP\bineye-npm-defender.etl" -Seconds 180
Get-MpPerformanceReport -Path "$env:TEMP\bineye-npm-defender.etl" -TopFiles 20 -TopProcesses 10
```

If the recording identifies Defender scanning the runner's generated `node_modules` as a
bottleneck and the machine's security policy permits it, an administrator can add a folder
exclusion for that specific `node_modules` directory in Windows Security.

## What the jobs do for a reused runner

GitHub's machines are fresh for every job, while a self-hosted one keeps what the last job left.
The workflows handle that in both modes:

- `actions/checkout` cleans the workspace (`git clean -ffdx`, including the build folders, `out/`,
  `dist/` and the nested `webview/` checkout). `RUNNER_TEMP` is emptied by the runner for every
  job, which covers `$RUNNER_TEMP/vcpkg` (cloned again each time) and the AppImage tools.
- `snap`: Pack runs as root. If it fails before its `chown`, `parts/`, `stage/` and `prime/` stay
  root's and the next checkout can't clean them, so the job starts with **Own the workspace**
  (`sudo chown -R` of the workspace). The start check removes a `bineye` snap left from an earlier
  run before it installs, and **Remove the snap** (`if: always()`) removes the test install at the
  end.
- `setup-vcpkg` uses `BINEYE_VCPKG_CACHE` as the binary cache when the runner sets it, and then
  skips the Actions cache step (nothing is restored from or saved to GitHub's cache storage).
  Without it, the step works as before. The cache folders only grow. Empty one when it gets large.
  Beside that folder it keeps `vcpkg-git` (a git copy of vcpkg, fetched from GitHub only when the
  pinned commit changes) and `vcpkg-tool` (the bootstrapped executable, per version of vcpkg's
  tool metadata). Every GitHub fetch is stopped after 3 minutes and tried three times, and the
  bootstrap after 10 minutes, so a connection that never starts can't hold a job to its timeout.
  Deleting either folder is safe: the next job fills it again.
- The self-hosted Node jobs use npm's persistent local cache. The workflows that use
  `setup-node`'s npm cache on GitHub-hosted runners still restore and save it there.
