#Requires -Version 7
# Adds runner instances (bineye-linux-2, bineye-linux-3) to the BinEyeLinux distribution, each
# with the shared bineye-linux label, its own folder, caches and Scheduled Task. Run it in
# PowerShell 7 as the signed-in user (not elevated), with gh signed in, while no runs are queued.
# Registration tokens go from gh straight into the runner's config through a pipe; nothing writes
# them to a file, a variable or the console.
param(
  [int[]]$Instances = @(2, 3),
  # Compile and vcpkg threads per job: three jobs compiling at once stay within WSL's memory
  [int]$BuildThreads = 16
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$repo = 'clytras/BinEyeApp'
$distro = 'BinEyeLinux'

function Step([string]$text) { Write-Host "`n== $text" -ForegroundColor Cyan }

# Runs a bash script as the runner user; arguments reach bash as $1, $2, ... without a shell between
function Invoke-RunnerBash([string]$Script, [string[]]$Arguments = @()) {
  wsl.exe -d $distro -u runner -e bash -c ($Script -replace "`r", '') bash @Arguments
  if ($LASTEXITCODE -ne 0) { throw "The step failed in $distro (exit $LASTEXITCODE)" }
}

Step 'Checking GitHub and the queue'
gh auth status *> $null
if ($LASTEXITCODE -ne 0) { throw 'gh is not signed in: run gh auth login first' }
$runners = (gh api "repos/$repo/actions/runners" | ConvertFrom-Json).runners
foreach ($i in $Instances) {
  if ($runners.name -contains "bineye-linux-$i") { throw "bineye-linux-$i is already registered" }
}
$busy = @($runners | Where-Object busy | ForEach-Object name)
if ($busy) { throw "Runners busy: $($busy -join ', '). Wait until they're idle." }
foreach ($status in 'queued', 'in_progress') {
  $count = (gh api "repos/$repo/actions/runs?status=$status" | ConvertFrom-Json).total_count
  if ($count) { throw "$count workflow run(s) $status. Wait until they finish." }
}
foreach ($i in $Instances) {
  if (Get-ScheduledTask -TaskName "BinEye runner (linux-$i)" -ErrorAction SilentlyContinue) {
    throw "The task 'BinEye runner (linux-$i)' already exists"
  }
}
Write-Host 'GitHub signed in, runners idle, nothing queued.'

Step 'Finding the runner release and its checksum'
$release = gh api repos/actions/runner/releases/latest | ConvertFrom-Json
$version = $release.tag_name.TrimStart('v')
$file = "actions-runner-linux-x64-$version.tar.gz"
$asset = $release.assets | Where-Object name -EQ $file
if (-not $asset) { throw "No $file in release $($release.tag_name)" }
$sha = [regex]::Match($release.body, '<!-- BEGIN SHA linux-x64 -->([0-9a-f]{64})<!-- END SHA linux-x64 -->').Groups[1].Value
if (-not $sha) { throw 'The release notes give no SHA-256 for linux-x64' }
if ($asset.digest -and $asset.digest -ne "sha256:$sha") { throw "The release notes' SHA-256 and the asset's digest disagree" }
Write-Host "$file, SHA-256 $sha"

Step 'Downloading, verifying and unpacking in BinEyeLinux'
Invoke-RunnerBash @'
set -euo pipefail
url=$1 sha=$2 file=$3
shift 3
for i in "$@"; do
  [ ! -e "$HOME/actions-runner-$i" ] || { echo "$HOME/actions-runner-$i already exists" >&2; exit 1; }
done
dl=$(mktemp -d "$HOME/runner-download.XXXXXX")
trap 'rm -rf "$dl"' EXIT
curl -fsSL -o "$dl/$file" "$url"
echo "$sha  $dl/$file" | sha256sum -c -
for i in "$@"; do
  mkdir "$HOME/actions-runner-$i"
  tar -xzf "$dl/$file" -C "$HOME/actions-runner-$i"
  echo "unpacked into $HOME/actions-runner-$i"
done
'@ (@($asset.browser_download_url, $sha, $file) + ($Instances | ForEach-Object { "$_" }))

Step 'Registering with GitHub'
$register = @'
set +x
set -eu
cd "$HOME/actions-runner-$1"
IFS= read -r token || exit 1
token=${token%$'\r'}
[ -n "$token" ] || exit 1
./config.sh --unattended --url https://github.com/clytras/BinEyeApp \
  --token "$token" --name "bineye-linux-$1" --labels bineye-linux --work _work
'@ -replace "`r", ''
foreach ($i in $Instances) {
  gh api -X POST "repos/$repo/actions/runners/registration-token" --jq .token |
    wsl.exe -d $distro -u runner -e bash -c $register bash "$i"
  if ($LASTEXITCODE -ne 0) { throw "Registration failed for bineye-linux-${i}: check the runners page before running again" }
}

Step 'Writing each instance''s environment and caches'
Invoke-RunnerBash @'
set -euo pipefail
threads=$1
shift
for i in "$@"; do
  cache="$HOME/cache/bineye-linux-$i"
  mkdir -p "$cache/vcpkg" "$cache/npm"
  cat >> "$HOME/actions-runner-$i/.env" <<EOF
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin
BINEYE_VCPKG_CACHE=$cache/vcpkg
npm_config_cache=$cache/npm
CMAKE_BUILD_PARALLEL_LEVEL=$threads
VCPKG_MAX_CONCURRENCY=$threads
EOF
done
env0="$HOME/actions-runner/.env"
grep -q '^CMAKE_BUILD_PARALLEL_LEVEL=' "$env0" || echo "CMAKE_BUILD_PARALLEL_LEVEL=$threads" >> "$env0"
grep -q '^VCPKG_MAX_CONCURRENCY=' "$env0" || echo "VCPKG_MAX_CONCURRENCY=$threads" >> "$env0"
'@ (@("$BuildThreads") + ($Instances | ForEach-Object { "$_" }))

Step 'Updating D:\Runners\wsl\run-runner.ps1 (a runner folder parameter)'
$loopScript = 'D:\Runners\wsl\run-runner.ps1'
if (-not (Select-String -Path $loopScript -Pattern 'RunnerFolder' -Quiet)) {
  Copy-Item $loopScript "$loopScript.bak" -Force
  Set-Content -Path $loopScript -Encoding utf8 -Value @'
# Keeps a WSL runner up: runs it in the foreground of wsl.exe (which also keeps the distribution
# running) and starts it again whenever it ends, cleanly or not; WSL stopping ends it with code 0,
# which the Scheduled Task's restart-on-failure doesn't catch. Stop with Stop-ScheduledTask.
param(
  [Parameter(Mandatory)][ValidateSet('BinEyeLinux', 'BinEyeSnap')][string]$Distro,
  [ValidateSet('actions-runner', 'actions-runner-2', 'actions-runner-3')]
  [string]$RunnerFolder = 'actions-runner'
)

while ($true) {
  & wsl.exe -d $Distro -u runner -- "/home/runner/$RunnerFolder/run.sh"
  Start-Sleep -Seconds 30
}
'@
  Write-Host "Updated; the old one is $loopScript.bak"
} else { Write-Host 'Already has the parameter.' }

Step 'Creating and starting the Scheduled Tasks'
$user = "$env:USERDOMAIN\$env:USERNAME"
$loop = '--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File D:\Runners\wsl\run-runner.ps1 -Distro'
foreach ($i in $Instances) {
  $name = "BinEye runner (linux-$i)"
  $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" `
    -Argument "$loop BinEyeLinux -RunnerFolder actions-runner-$i" -WorkingDirectory D:\Runners
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -MultipleInstances IgnoreNew -StartWhenAvailable
  Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
  Start-ScheduledTask -TaskName $name
  Write-Host "$name started"
}

Step 'Restarting the original Linux runner (it reads the build limits at start)'
Stop-ScheduledTask -TaskName 'BinEye runner (linux)'
Invoke-RunnerBash @'
listener="$HOME/actions-runner/bin/Runner.Listener"
for pid in $(pgrep -u "$(id -u)" -x Runner.Listener || true); do
  [ "$(readlink "/proc/$pid/exe")" = "$listener" ] && kill -INT "$pid"
done
for _ in $(seq 60); do
  alive=0
  for pid in $(pgrep -u "$(id -u)" -x Runner.Listener || true); do
    [ "$(readlink "/proc/$pid/exe")" = "$listener" ] && alive=1
  done
  [ "$alive" = 0 ] && exit 0
  sleep 1
done
echo 'The original listener did not stop within 60 s' >&2
exit 1
'@
Start-ScheduledTask -TaskName 'BinEye runner (linux)'

Step 'Waiting for the runners to come online (a restarted runner can take 2-3 minutes)'
$want = @('bineye-linux') + ($Instances | ForEach-Object { "bineye-linux-$_" })
$deadline = (Get-Date).AddMinutes(6)
do {
  Start-Sleep -Seconds 15
  $state = (gh api "repos/$repo/actions/runners" | ConvertFrom-Json).runners | Where-Object name -In $want
  $online = @($state | Where-Object status -EQ 'online').Count
  Write-Host "$online of $($want.Count) online"
} while ($online -lt $want.Count -and (Get-Date) -lt $deadline)
$state | ForEach-Object { '{0,-16} {1,-8} busy={2} labels={3}' -f $_.name, $_.status, $_.busy, (($_.labels.name) -join ',') }
if ($online -lt $want.Count) { Write-Warning 'Not all online yet: check again in a few minutes.' }
else { Write-Host "`nDone." -ForegroundColor Green }
