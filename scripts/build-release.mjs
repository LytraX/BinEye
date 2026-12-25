#!/usr/bin/env node
// A local Release build of the desktop app, for testing it as users get it, in one command and
// without touching development: the Vite dev server, dist/ and build/ (the Debug build) are left
// alone. The bundle is built into <out>/web and the exe embeds it from there (CMake's
// BINEYE_DIST_DIR); the configure and the build are CI's Windows x64 job's (build.yml).
//
//   npm run build:release -- [--out <dir>] [--installer] [--msix] [--portable] [--clean] [--force]
//
// Windows only for now. Node's built-in modules only. docs/en/setup/local-release.md
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePrograms } from './utils/close-programs.mjs';
import { readPackage } from './utils/repo.mjs';

const HELP = `A local Release build of the desktop app (Windows x64), as CI's build.yml makes it.

  npm run build:release -- [options]
  node scripts/build-release.mjs [options]

Options:
  --out <dir>   the build folder (default build-release); the bundle goes in <dir>/web
  --installer   the NSIS installer too (cpack): <dir>/BinEye-<version>-win64-installer.exe
  --msix        the MSIX too (the msix target): <dir>/BinEye-<version>-win64.msix
  --portable    the portable exe too, in its own folder <dir>-portable
                (x64-windows-static, BUILD_PORTABLE=ON)
  --clean       a fresh configure (cmake --fresh): the CMake cache is dropped
  --force       closes every BinEye that runs from the build folder before the build writes its exe,
                the MCP servers of agents too (npm run build:release:force)
  --help        this text

Never written: dist/, build/ and the dev server. From any terminal: Visual Studio 18 is found with
vswhere and vcvars64.bat's environment is used; from an x64 VS developer prompt, that one.
Environment: VCPKG_ROOT (default C:/Dev/vcpkg), WEBVIEW_SOURCE_DIR (default D:/Forks/webview).`;

// The repo, with an upper-case drive letter: Vite started from d:\ resolves none of tsconfig's
// path aliases
const REPO = path
  .resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  .replace(/^[a-z]:/, d => d.toUpperCase());
const T0 = Date.now();

function fail(msg) {
  console.error(`\nbuild-release: ${msg}`);
  process.exit(1);
}

function log(msg) {
  const s = ((Date.now() - T0) / 1000).toFixed(0).padStart(4);
  console.log(`\n[build-release ${s} s] ${msg}`);
}

function parse(argv) {
  const o = {
    out: 'build-release',
    installer: false,
    msix: false,
    portable: false,
    clean: false,
    force: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // npm takes it away, node doesn't
    if (a === '--') continue;
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--out') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) fail('--out needs a folder');
      o.out = v;
    } else if (a.startsWith('--out=')) o.out = a.slice(6);
    else if (['--installer', '--msix', '--portable', '--clean', '--force'].includes(a))
      o[a.slice(2)] = true;
    else fail(`unknown argument ${a} (--help lists the options)`);
  }
  return o;
}

const opts = parse(process.argv.slice(2));
if (opts.help) {
  console.log(HELP);
  process.exit(0);
}

if (process.platform !== 'win32') {
  fail(
    `only Windows for now (this is ${process.platform}). On macOS or Linux, build as ` +
      'build.yml does there, after npm run build (docs/en/setup/development.md, Release).'
  );
}
if (process.arch !== 'x64') fail(`only an x64 build for now (this Node is ${process.arch})`);

// ---- The folders

const inside = (child, parent) => {
  const r = path.relative(parent, child);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
};
const OUT = path.resolve(REPO, opts.out).replace(/^[a-z]:/, d => d.toUpperCase());
const PORTABLE = `${OUT}-portable`;
const WEB = path.join(OUT, 'web');
for (const dir of [OUT, PORTABLE]) {
  if (inside(REPO, dir)) fail(`--out ${opts.out}: the repo is inside it`);
  for (const kept of ['dist', 'build', 'src-vscode', 'node_modules']) {
    if (inside(dir, path.join(REPO, kept))) {
      fail(
        `--out ${opts.out}: ${kept}/ is left alone (${kept === 'build' ? 'the Debug build' : 'not a build folder'})`
      );
    }
  }
}

const pkg = readPackage();

// ---- The compiler's environment

function lookup(env, name) {
  const key = Object.keys(env).find(k => k.toLowerCase() === name.toLowerCase());
  return key ? env[key] : undefined;
}

/** A program on the env's PATH (with PATHEXT), or null */
function which(name, env) {
  const dirs = (lookup(env, 'PATH') ?? '').split(';').filter(Boolean);
  const exts = (lookup(env, 'PATHEXT') ?? '.EXE;.CMD;.BAT').split(';');
  for (const d of dirs) {
    for (const e of exts) {
      const p = path.join(d, name + e);
      if (e && fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    }
  }
  return null;
}

function compilerEnv() {
  const env = process.env;
  if (lookup(env, 'VCToolsInstallDir') && which('cl', env)) {
    const arch = lookup(env, 'VSCMD_ARG_TGT_ARCH');
    if (arch && arch !== 'x64') {
      fail(
        `this developer prompt builds for ${arch}: use an x64 one (vcvars64.bat), or a terminal ` +
          'without one (the script then finds Visual Studio 18 itself)'
      );
    }
    log(
      `the developer prompt's environment (Visual Studio ${lookup(env, 'VisualStudioVersion') ?? '?'})`
    );
    return { ...env };
  }
  const vswhere = path.join(
    lookup(env, 'ProgramFiles(x86)') ?? 'C:\\Program Files (x86)',
    'Microsoft Visual Studio',
    'Installer',
    'vswhere.exe'
  );
  if (!fs.existsSync(vswhere)) {
    fail(
      `no developer prompt and no vswhere (${vswhere}): install Visual Studio 18 (2026) with ` +
        '"Desktop development with C++", or run this from its x64 Native Tools prompt'
    );
  }
  const found = spawnSync(
    vswhere,
    [
      '-version',
      '[18.0,19.0)',
      '-prerelease',
      '-products',
      '*',
      '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
      '-property',
      'installationPath',
    ],
    { encoding: 'utf8' }
  );
  const vs = found.stdout?.trim().split(/\r?\n/)[0];
  if (!vs) {
    fail(
      'vswhere finds no Visual Studio 18 (2026) with the C++ x64 tools: install the workload ' +
        '"Desktop development with C++", or run this from an x64 developer prompt'
    );
  }
  const vcvars = path.join(vs, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
  if (!fs.existsSync(vcvars)) fail(`${vs} has no vcvars64.bat (${vcvars})`);
  log(`vcvars64.bat of ${vs}`);
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', `"call "${vcvars}" >nul && set"`], {
    encoding: 'utf8',
    windowsVerbatimArguments: true,
    maxBuffer: 16 << 20,
  });
  const out = {};
  for (const line of (r.stdout ?? '').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
  }
  if (r.status !== 0 || !lookup(out, 'VCToolsInstallDir') || !which('cl', out)) {
    fail(`vcvars64.bat gave no compiler environment (exit ${r.status})\n${r.stderr ?? ''}`);
  }
  return out;
}

// ---- Running

const times = [];

function run(title, cmd, args, { env, cwd = REPO } = {}) {
  log(`${title}\n  ${cmd} ${args.join(' ')}`);
  const t = Date.now();
  const r = spawnSync(cmd, args, { stdio: 'inherit', env, cwd });
  const s = (Date.now() - t) / 1000;
  times.push([title, s]);
  if (r.error) fail(`${title}: ${r.error.message}`);
  if (r.status !== 0) fail(`${title} failed (exit ${r.status ?? r.signal})`);
}

/** Copies the files of `from` into `to` that differ, and removes from `to` what `from` lacks:
 * unchanged files keep their times, so the next build recompiles only what changed */
function mirror(from, to) {
  fs.mkdirSync(to, { recursive: true });
  let copied = 0;
  let removed = 0;
  const want = new Set(fs.readdirSync(from));
  for (const name of fs.readdirSync(to)) {
    if (!want.has(name)) {
      fs.rmSync(path.join(to, name), { recursive: true, force: true });
      removed++;
    }
  }
  for (const name of want) {
    const a = path.join(from, name);
    const b = path.join(to, name);
    if (fs.statSync(a).isDirectory()) {
      if (fs.existsSync(b) && !fs.statSync(b).isDirectory()) fs.rmSync(b, { force: true });
      const r = mirror(a, b);
      copied += r.copied;
      removed += r.removed;
    } else {
      if (fs.existsSync(b) && fs.statSync(b).isDirectory()) fs.rmSync(b, { recursive: true });
      if (!fs.existsSync(b) || !fs.readFileSync(a).equals(fs.readFileSync(b))) {
        fs.copyFileSync(a, b);
        copied++;
      }
    }
  }
  return { copied, removed };
}

function folderSize(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    n += e.isDirectory() ? folderSize(p) : fs.statSync(p).size;
  }
  return n;
}

const mb = n => `${(n / 1024 / 1024).toFixed(1)} MB`;
const slash = p => p.split(path.sep).join('/');

// ---- What the build needs, checked before anything runs

const env = compilerEnv();
// Visual Studio's own CMake before the one on PATH: an older CMake doesn't know the toolset, and
// its InstallRequiredSystemLibraries gives the installer and the MSIX another Visual Studio's VC++
// runtime (CMake 3.31 with VS 18: VS 2022's VC143 14.44 beside an exe built with v145 14.50)
const vsInstall = lookup(env, 'VSINSTALLDIR');
const vsCmake =
  vsInstall &&
  path.join(
    vsInstall,
    'Common7',
    'IDE',
    'CommonExtensions',
    'Microsoft',
    'CMake',
    'CMake',
    'bin',
    'cmake.exe'
  );
const cmake = vsCmake && fs.existsSync(vsCmake) ? vsCmake : which('cmake', env);
const ninja = which('ninja', env);
if (!cmake) fail("no cmake on the developer environment's PATH");
if (!ninja)
  fail("no ninja on the developer environment's PATH (Visual Studio's CMake tools carry one)");
const cpack = path.join(path.dirname(cmake), 'cpack.exe');
log(`CMake: ${cmake}`);
const redist = lookup(env, 'VCToolsRedistDir')?.replace(/[\\/]+$/, '');
if (opts.installer && !fs.existsSync(cpack)) fail(`--installer: no cpack beside ${cmake}`);
if (opts.msix) {
  if (!lookup(env, 'VCToolsRedistDir')) fail('--msix needs VCToolsRedistDir (vcvars sets it)');
  for (const t of ['makeappx', 'MakePri']) {
    if (!which(t, env)) fail(`--msix needs ${t}.exe (the Windows SDK, on vcvars's PATH)`);
  }
}

const vcpkgRoot = lookup(process.env, 'VCPKG_ROOT') || 'C:/Dev/vcpkg';
const toolchain = path.join(vcpkgRoot, 'scripts', 'buildsystems', 'vcpkg.cmake');
if (!fs.existsSync(toolchain)) {
  fail(`no vcpkg toolchain at ${toolchain}: set VCPKG_ROOT to a vcpkg checkout`);
}
const webview = lookup(process.env, 'WEBVIEW_SOURCE_DIR') || 'D:/Forks/webview';
if (!fs.existsSync(path.join(webview, 'CMakeLists.txt'))) {
  fail(
    `no webview checkout at ${webview}: clone LytraX/webview at build.yml's WEBVIEW_REF there, ` +
      'or set WEBVIEW_SOURCE_DIR to one'
  );
}

/** Refuses a build folder another generator or source made, unless --clean */
function checkCache(dir) {
  const cache = path.join(dir, 'CMakeCache.txt');
  if (!fs.existsSync(cache)) return;
  const text = fs.readFileSync(cache, 'utf8');
  const home = /^CMAKE_HOME_DIRECTORY:INTERNAL=(.*)$/m.exec(text)?.[1];
  if (home && path.resolve(home).toLowerCase() !== REPO.toLowerCase()) {
    fail(`${dir} is the build of another source (${home}): pick another --out`);
  }
  const gen = /^CMAKE_GENERATOR:INTERNAL=(.*)$/m.exec(text)?.[1];
  if (gen && gen !== 'Ninja' && !opts.clean) {
    fail(`${dir} was configured with ${gen}, not Ninja: run with --clean`);
  }
}
checkCache(OUT);
if (opts.portable) checkCache(PORTABLE);

// ---- 1. The bundle, into <out>/web

// Built into web-next, then mirrored into web: a file that didn't change keeps its time, so an
// incremental build recompiles only the embedded files that did. Without the WebAssembly engine,
// as CI's web job builds it: the desktop app runs its own engine and never loads the .wasm (5 MB
// in the exe for nothing), and a dev engine in build/bm-wasm older than its sources would stop
// the build (BINEYE_BM_WASM points at a folder that doesn't exist)
const next = path.join(OUT, 'web-next');
fs.mkdirSync(OUT, { recursive: true });
run(
  'The bundle (vite build)',
  process.execPath,
  [
    path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'),
    'build',
    '--outDir',
    next,
    '--emptyOutDir',
  ],
  { env: { ...process.env, BINEYE_BM_WASM: path.join(OUT, 'no-wasm-engine') } }
);
// The chain library's debug handle is a probe build's only (probe-mode.ts): a release bundle that
// has it is refused
const probed = [];
(function scan(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) scan(p);
    else if (/\.(m?js|html)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('__bmLibrary'))
      probed.push(path.relative(next, p));
  }
})(next);
if (probed.length) fail(`the bundle has the chain library's debug handle: ${probed.join(', ')}`);
const m = mirror(next, WEB);
log(
  `${WEB}: ${m.copied} files copied, ${m.removed} removed, the rest unchanged ` +
    "(BitsMixer's warning above is expected: the desktop app runs its own engine, not the .wasm)"
);

// ---- 2. Configure and build

function configure(dir, triplet, extra) {
  run(
    `Configure ${slash(path.relative(REPO, dir))}`,
    cmake,
    [
      ...(opts.clean ? ['--fresh'] : []),
      '-S',
      REPO,
      '-B',
      dir,
      '-G',
      'Ninja',
      '-DCMAKE_BUILD_TYPE=Release',
      `-DCMAKE_TOOLCHAIN_FILE=${slash(toolchain)}`,
      `-DVCPKG_TARGET_TRIPLET=${triplet}`,
      `-DWEBVIEW_SOURCE_DIR=${slash(webview)}`,
      `-DBINEYE_DIST_DIR=${slash(WEB)}`,
      // BitsMixer's generators run on Node at build time: this one
      `-DBM_NODE=${slash(process.execPath)}`,
      // A release carries no test hook, whatever an earlier configure of this folder said
      '-DBM_LIBRARY_TEST_HOOKS=OFF',
      // The VC++ runtime the installer and the MSIX carry: this toolset's (vcvars's
      // VCToolsRedistDir). InstallRequiredSystemLibraries caches the folder it found, so a cache
      // an older CMake or another Visual Studio made would keep that one's DLLs
      ...(redist ? [`-DMSVC_REDIST_DIR=${slash(redist)}`] : []),
      ...extra,
    ],
    { env }
  );
}

/** With --force: a running exe can't be written. Just before each build, as an agent can start one anew */
function closeRunning(dir) {
  if (!opts.force) return;
  const exe = path.join(dir, 'BinEye.exe');
  const programs = closePrograms([exe]);
  const failed = programs.filter(p => p.how === 'failed');
  if (failed.length) {
    fail(`${exe} still runs: ${failed.map(p => `process ${p.id} (${p.why})`).join(', ')}`);
  }
  log(`${exe}: ${programs.length ? `${programs.length} closed` : 'none was running'}`);
}

configure(OUT, 'x64-windows', []);
closeRunning(OUT);
run(`Build ${slash(path.relative(REPO, OUT))}`, cmake, ['--build', OUT], { env });

const exe = path.join(OUT, 'BinEye.exe');
const version = spawnSync(
  'powershell.exe',
  ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exe}').VersionInfo.ProductVersion`],
  { encoding: 'utf8' }
).stdout?.trim();
if (version !== pkg.version) {
  fail(`${exe}'s ProductVersion is ${version || 'missing'}, not package.json's ${pkg.version}`);
}

const made = [['exe', exe]];
if (opts.installer) {
  run('The installer (cpack)', cpack, ['-C', 'Release'], { env, cwd: OUT });
  made.push(['installer', path.join(OUT, `BinEye-${pkg.version}-win64-installer.exe`)]);
}
if (opts.msix) {
  run('The MSIX', cmake, ['--build', OUT, '--target', 'msix'], { env });
  made.push(['MSIX', path.join(OUT, `BinEye-${pkg.version}-win64.msix`)]);
}
if (opts.portable) {
  configure(PORTABLE, 'x64-windows-static', ['-DBUILD_PORTABLE=ON']);
  closeRunning(PORTABLE);
  run(`Build ${slash(path.relative(REPO, PORTABLE))}`, cmake, ['--build', PORTABLE], { env });
  made.push(['portable exe', path.join(PORTABLE, 'BinEye.exe')]);
}

// ---- The summary

console.log(`\nBinEye ${pkg.version} (ProductVersion ${version}), Release, x64`);
console.log(`  bundle        ${mb(folderSize(WEB)).padStart(9)}  ${WEB}`);
for (const [what, p] of made) {
  if (!fs.existsSync(p)) fail(`${what} wasn't made: no ${p}`);
  console.log(`  ${what.padEnd(13)} ${mb(fs.statSync(p).size).padStart(9)}  ${p}`);
}
console.log('');
for (const [title, s] of times) console.log(`  ${s.toFixed(1).padStart(7)} s  ${title}`);
console.log(`  ${((Date.now() - T0) / 1000).toFixed(1).padStart(7)} s  in all`);
