// What the engine's check scripts share: running commands with a deadline and timestamps, the
// MSVC environment on Windows, and finding tools.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const isWindows = process.platform === 'win32';

// Include reclaimable pages in the worker budget where the OS reports them separately.
export function availableMemory() {
  if (process.platform === 'darwin') {
    const stats = spawnSync('/usr/bin/vm_stat', { encoding: 'utf8' });
    if (stats.status !== 0) return os.totalmem() / 2;
    const pageSize = Number(/page size of (\d+) bytes/.exec(stats.stdout)?.[1]);
    const pages = ['free', 'inactive', 'speculative', 'purgeable'].map(kind =>
      Number(new RegExp(`^Pages ${kind}:\\s+(\\d+)\\.$`, 'm').exec(stats.stdout)?.[1])
    );
    const available = pageSize * pages.reduce((sum, count) => sum + count, 0);
    return Number.isFinite(available) ? available : os.totalmem() / 2;
  }
  if (process.platform !== 'linux') return os.freemem();
  // A cgroup may expose a smaller usable budget than MemAvailable.
  const readSystemFile = file => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
  const availableKiB = Number(/^MemAvailable:\s+(\d+)/m.exec(readSystemFile('/proc/meminfo'))?.[1]);
  const limit = Number(readSystemFile('/sys/fs/cgroup/memory.max').trim());
  const used = Number(readSystemFile('/sys/fs/cgroup/memory.current').trim());
  const cgroup = limit > 0 && Number.isFinite(limit) ? Math.max(0, limit - used) : Infinity;
  return Math.min(availableKiB * 1024 || os.freemem(), cgroup);
}

export function log(msg) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

/** Parses `--name value` and `--flag` arguments */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) out._.push(a);
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
}

let msvc;
/**
 * The environment of an x64 MSVC developer prompt: the current one if cl is already on PATH,
 * otherwise vcvars64.bat's (found with vswhere). Other systems: process.env.
 */
export function buildEnv() {
  if (!isWindows) return process.env;
  if (msvc) return msvc;
  const hasCl = spawnSync('where', ['cl'], { stdio: 'ignore', shell: true }).status === 0;
  if (hasCl) return (msvc = process.env);
  const vswhere = path.join(
    process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Microsoft Visual Studio\\Installer\\vswhere.exe'
  );
  const found = spawnSync(
    vswhere,
    [
      '-latest',
      '-products',
      '*',
      '-property',
      'installationPath',
      '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    ],
    { encoding: 'utf8' }
  );
  const vs = found.stdout?.trim().split(/\r?\n/)[0];
  if (!vs) throw new Error('no Visual Studio with the C++ tools found (vswhere)');
  const vcvars = path.join(vs, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
  const r = spawnSync('cmd', ['/d', '/s', '/c', `"call "${vcvars}" >nul && set"`], {
    encoding: 'utf8',
    windowsVerbatimArguments: true,
    maxBuffer: 16 << 20,
  });
  if (r.status !== 0) throw new Error(`vcvars64.bat failed: ${r.stderr}`);
  msvc = {};
  for (const line of r.stdout.split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) msvc[line.slice(0, i)] = line.slice(i + 1);
  }
  return msvc;
}

/**
 * Runs a command with a deadline; its output goes to this process's. Returns the exit code, or
 * throws when the deadline passes (the command is killed: a step past its deadline has failed).
 */
export function run(cmd, args, { timeoutMin = 30, env = buildEnv(), cwd, quiet = false } = {}) {
  if (!quiet) log(`${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, {
    stdio: quiet ? 'pipe' : 'inherit',
    env,
    cwd,
    timeout: Math.round(timeoutMin * 60_000),
    killSignal: 'SIGKILL',
    encoding: 'utf8',
    maxBuffer: 256 << 20,
  });
  if (r.error?.code === 'ETIMEDOUT')
    throw new Error(`${cmd} passed its ${timeoutMin} min deadline`);
  if (r.error) throw r.error;
  return quiet
    ? { status: r.status, signal: r.signal, stdout: r.stdout, stderr: r.stderr }
    : r.status;
}

/** The first of the candidates that exists, or a name on PATH */
export function findTool(name, candidates = []) {
  for (const c of candidates) if (c && fs.existsSync(c)) return c;
  const which = spawnSync(isWindows ? 'where' : 'which', [name], {
    encoding: 'utf8',
    env: buildEnv(),
  });
  return which.status === 0 ? which.stdout.trim().split(/\r?\n/)[0] : null;
}

export function clangFormat() {
  const env = buildEnv();
  return findTool('clang-format', [
    process.env.CLANG_FORMAT,
    env.VCINSTALLDIR &&
      path.join(env.VCINSTALLDIR, 'Tools', 'Llvm', 'x64', 'bin', 'clang-format.exe'),
  ]);
}
