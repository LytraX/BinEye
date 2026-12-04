#Requires -Version 7
# Installs ccache for the self-hosted runners and gives each instance its cache folder: the three
# Linux instances in BinEyeLinux, the Windows runner, and the Mac (over ssh). Each runner is
# restarted so its jobs inherit BINEYE_CCACHE_DIR. Run it in PowerShell 7 as the signed-in user
# (the account the runners run as), with gh signed in, while no runs are queued.
param(
  [string]$MacHost = 'LtrxMM',
  [switch]$SkipMac
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$repo = 'clytras/BinEyeApp'
$distro = 'BinEyeLinux'
$linux = @(
  @{ Task = 'BinEye runner (linux)'; Folder = 'actions-runner'; Cache = '/home/runner/cache/ccache' },
  @{ Task = 'BinEye runner (linux-2)'; Folder = 'actions-runner-2'; Cache = '/home/runner/cache/bineye-linux-2/ccache' },
  @{ Task = 'BinEye runner (linux-3)'; Folder = 'actions-runner-3'; Cache = '/home/runner/cache/bineye-linux-3/ccache' }
)
$windowsRunner = 'D:\Runners\bineye-windows'
$windowsCache = 'D:/Runners/cache/ccache'

function Step([string]$text) { Write-Host "`n== $text" -ForegroundColor Cyan }

function Invoke-Linux([string]$User, [string]$Script, [string[]]$Arguments = @()) {
  wsl.exe -d $distro -u $User -e bash -c ($Script -replace "`r", '') bash @Arguments
  if ($LASTEXITCODE -ne 0) { throw "The step failed in $distro (exit $LASTEXITCODE)" }
}

# Adds NAME=VALUE to a runner's .env unless a NAME= line is there already
$addEnvLine = @'
set -eu
file=$1 line=$2
name=${line%%=*}
grep -q "^$name=" "$file" || printf '%s\n' "$line" >> "$file"
'@

Step 'Checking GitHub and the queue'
gh auth status *> $null
if ($LASTEXITCODE -ne 0) { throw 'gh is not signed in: run gh auth login first' }
$runners = (gh api "repos/$repo/actions/runners" | ConvertFrom-Json).runners
$busy = @($runners | Where-Object busy | ForEach-Object name)
if ($busy) { throw "Runners busy: $($busy -join ', '). Wait until they're idle." }
foreach ($status in 'queued', 'in_progress') {
  $count = (gh api "repos/$repo/actions/runs?status=$status" | ConvertFrom-Json).total_count
  if ($count) { throw "$count workflow run(s) $status. Wait until they finish." }
}
Write-Host 'Runners idle, nothing queued.'

Step 'Linux: installing ccache in BinEyeLinux (under the jobs'' apt lock)'
Invoke-Linux root @'
set -eu
flock /var/lock/bineye-apt.lock sh -c 'apt-get update -q && apt-get install -y -q ccache'
ccache --version | head -1
'@

Step 'Linux: each instance''s cache folder and .env line'
foreach ($r in $linux) {
  Invoke-Linux runner "mkdir -p `"`$1`"" @($r.Cache)
  Invoke-Linux runner $addEnvLine @("/home/runner/$($r.Folder)/.env", "BINEYE_CCACHE_DIR=$($r.Cache)")
  Write-Host "$($r.Folder): BINEYE_CCACHE_DIR=$($r.Cache)"
}

Step 'Windows: installing ccache with winget (it may ask you to accept the source''s terms)'
$links = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links'
if (-not (Test-Path (Join-Path $links 'ccache.exe'))) {
  winget install --id Ccache.Ccache --exact
  if ($LASTEXITCODE -ne 0) { throw "winget failed (exit $LASTEXITCODE)" }
}
if (-not (Test-Path (Join-Path $links 'ccache.exe'))) { throw "ccache.exe isn't in $links after the install" }
& (Join-Path $links 'ccache.exe') --version | Select-Object -First 1

Step 'Windows: the runner''s .env (PATH gets winget''s Links folder at its end; Git''s bin stays first)'
$envFile = Join-Path $windowsRunner '.env'
$lines = [System.Collections.Generic.List[string]](Get-Content $envFile)
$i = $lines.FindIndex({ param($l) $l.StartsWith('PATH=') })
if ($i -lt 0) { throw "No PATH line in $envFile" }
if (-not ($lines[$i].Split(';') -contains $links)) {
  Copy-Item $envFile "$envFile.bak" -Force
  $lines[$i] = $lines[$i].TrimEnd(';') + ";$links"
}
if (-not ($lines | Where-Object { $_.StartsWith('BINEYE_CCACHE_DIR=') })) { $lines.Add("BINEYE_CCACHE_DIR=$windowsCache") }
Set-Content -Path $envFile -Value $lines -Encoding utf8NoBOM
New-Item -ItemType Directory -Force ($windowsCache -replace '/', '\') | Out-Null
Write-Host "Updated $envFile (the old one is .env.bak if PATH changed)"

if (-not $SkipMac) {
  Step "macOS: installing ccache on $MacHost and its .env line"
  $mac = @'
set -eu
brew=/opt/homebrew/bin/brew
[ -x "$brew" ] || brew=/usr/local/bin/brew
"$brew" list ccache >/dev/null 2>&1 || "$brew" install ccache
"$("$brew" --prefix)/bin/ccache" --version | head -1
cache="$HOME/actions-runner/cache/ccache"
mkdir -p "$cache"
env="$HOME/actions-runner/bineye-macos/.env"
grep -q '^BINEYE_CCACHE_DIR=' "$env" || printf 'BINEYE_CCACHE_DIR=%s\n' "$cache" >> "$env"
echo "BINEYE_CCACHE_DIR=$cache"
cd "$HOME/actions-runner/bineye-macos"
./svc.sh stop >/dev/null
./svc.sh start >/dev/null
launchctl kickstart "gui/$(id -u)/actions.runner.clytras-BinEyeApp.bineye-macos" 2>/dev/null || true
echo 'runner restarted'
'@ -replace "`r", ''
  $mac | ssh $MacHost 'bash -s'
  if ($LASTEXITCODE -ne 0) { throw "The Mac step failed (exit $LASTEXITCODE)" }
}

Step 'Restarting the Linux instances and the Windows runner (they read .env at start)'
foreach ($r in $linux) { Stop-ScheduledTask -TaskName $r.Task }
Invoke-Linux runner @'
for _ in $(seq 60); do
  alive=0
  for pid in $(pgrep -u "$(id -u)" -x Runner.Listener || true); do
    alive=1
    kill -INT "$pid" 2>/dev/null || true
  done
  [ "$alive" = 0 ] && exit 0
  sleep 1
done
echo 'A Linux listener did not stop within 60 s' >&2
exit 1
'@
Stop-ScheduledTask -TaskName 'BinEye runner (windows)'
Get-Process Runner.Listener -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -like "$windowsRunner\bin\*" } | Stop-Process -Force
foreach ($r in $linux) { Start-ScheduledTask -TaskName $r.Task }
Start-ScheduledTask -TaskName 'BinEye runner (windows)'

Step 'Waiting for the runners to come online (a restarted runner can take 2-3 minutes)'
$deadline = (Get-Date).AddMinutes(6)
do {
  Start-Sleep -Seconds 15
  $state = (gh api "repos/$repo/actions/runners" | ConvertFrom-Json).runners
  $offline = @($state | Where-Object status -NE 'online')
  Write-Host "$($state.Count - $offline.Count) of $($state.Count) online"
} while ($offline.Count -and (Get-Date) -lt $deadline)
$state | ForEach-Object { '{0,-16} {1,-8} busy={2}' -f $_.name, $_.status, $_.busy }
if ($offline.Count) { Write-Warning 'Not all online yet: check again in a few minutes.' }
else { Write-Host "`nDone." -ForegroundColor Green }
