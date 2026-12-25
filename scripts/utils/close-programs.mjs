import { spawnSync } from 'node:child_process';
import path from 'node:path';

// QueryFullProcessImageName, as Get-Process and WMI give no path for some programs that another
// one started, such as an MCP server
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace BinEye -Name Program -MemberDefinition @'
[DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int id);
[DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
[DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
static extern bool QueryFullProcessImageName(IntPtr handle, int flags, System.Text.StringBuilder path, ref int size);
public static string PathOf(int id) {
  IntPtr handle = OpenProcess(0x1000, false, id);
  if (handle == IntPtr.Zero) return "";
  int size = 32768;
  var path = new System.Text.StringBuilder(size);
  bool ok = QueryFullProcessImageName(handle, 0, path, ref size);
  CloseHandle(handle);
  return ok ? path.ToString() : "";
}
'@
$exes = $env:BINEYE_CLOSE -split '\\|'
$names = $exes | ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_) } | Select-Object -Unique
$found = @(Get-Process -Name $names -ErrorAction SilentlyContinue |
  Where-Object { $exes -contains [BinEye.Program]::PathOf($_.Id) })
$asked = @($found | Where-Object { $_.CloseMainWindow() })
$until = [DateTime]::Now.AddSeconds(10)
foreach ($p in $asked) { [void]$p.WaitForExit([Math]::Max(0, ($until - [DateTime]::Now).TotalMilliseconds)) }
foreach ($p in $found) {
  $how = if ($p.HasExited) { 'closed' } else { 'ended' }
  try {
    if (!$p.HasExited) { $p.Kill(); if (!$p.WaitForExit(5000)) { throw 'it is still running' } }
    "$($p.Id) $how"
  } catch { "$($p.Id) failed $($_.Exception.Message)" }
}
`;

/**
 * Closes the programs that run from these files (Windows), and no other of the same name. One with a
 * window is asked to close, so that it saves what it has, and is ended if it's still there after
 * 10 s; one without is ended at once.
 * @param {string[]} exes
 * @returns {{ id: number, how: 'closed' | 'ended' | 'failed', why: string }[]}
 */
export function closePrograms(exes) {
  const r = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(SCRIPT, 'utf16le').toString('base64'),
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, BINEYE_CLOSE: exes.map(e => path.win32.resolve(e)).join('|') },
    }
  );
  if (r.error || r.status !== 0) {
    throw new Error(`the running programs can't be listed: ${r.error?.message ?? r.stderr}`);
  }
  return [...r.stdout.matchAll(/^(\d+) (closed|ended|failed) ?(.*?)\r?$/gm)].map(
    ([, id, how, why]) => ({ id: Number(id), how, why })
  );
}
