#!/usr/bin/env node
// Configures and builds the engine on its own (src-shared/cpp: BinEye's shared C++ in bineye/ and
// BitsMixer's engine in bitsmixer/), natively or for WebAssembly.
//
//   node scripts/bitsmixer/build-engine.mjs --build <dir> [--wasm] [--fuzz] [--exclude id,id]
//        [--config Release] [--triplet <t>] [--vcpkg <root>] [--installed <dir>] [--target <t>]
//        [--sanitize thread|address]
//
// - vcpkg: --vcpkg or VCPKG_ROOT; the packages come from the repo's vcpkg.json ("engine" feature).
// - Windows: run from a VS x64 developer prompt, or this script takes vcvars64.bat's environment.
// - WebAssembly: Emscripten from EMSDK (or --emsdk), e.g. an emsdk checkout with 7.0.0 active.
// - The op table's generator runs with the Node that runs this script.
// - BINEYE_BUILD_MINUTES: the build's deadline, 30 when it isn't set (CI's, for a slower machine).
// - BINEYE_CCACHE: path to ccache, for a fresh build directory or --reconfigure.
// - --fuzz: libFuzzer + AddressSanitizer (MSVC, or clang: CC=clang CXX=clang++).
// - --sanitize: the engine and its test runner under ThreadSanitizer or AddressSanitizer (clang or
//   gcc; the vcpkg packages aren't instrumented).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO } from './lib/ops.mjs';
import { GLUE_FILE, sourcesHash, WASM_FILE, writeStamp } from './lib/engine-stamp.ts';
import { buildEnv, findTool, isWindows, log, parseArgs, run } from './lib/toolchain.mjs';

// The machine's, not this Node's: an x64 Node under Rosetta would build for x64
function appleSilicon() {
  return (
    spawnSync('sysctl', ['-n', 'hw.optional.arm64'], { encoding: 'utf8' }).stdout?.trim() === '1'
  );
}

const a = parseArgs();
if (!a.build) {
  console.error('usage: build-engine.mjs --build <dir> [--wasm] [--fuzz] [--exclude ids] ...');
  process.exit(2);
}
const build = path.resolve(a.build);
const vcpkg = a.vcpkg ?? process.env.VCPKG_ROOT;
if (!vcpkg) throw new Error('vcpkg: pass --vcpkg or set VCPKG_ROOT');

const env = { ...buildEnv(), BM_NODE: process.execPath };
const defines = [`-DCMAKE_BUILD_TYPE=${a.config ?? 'Release'}`, `-DBM_NODE=${process.execPath}`];
const toolchain = path.join(vcpkg, 'scripts', 'buildsystems', 'vcpkg.cmake');
defines.push(`-DCMAKE_TOOLCHAIN_FILE=${toolchain}`);
let triplet = a.triplet;
if (a.wasm) {
  const emsdk = a.emsdk ?? process.env.EMSDK;
  if (!emsdk) throw new Error('WebAssembly: pass --emsdk or set EMSDK');
  env.EMSDK = emsdk;
  env.EMSCRIPTEN_ROOT = path.join(emsdk, 'upstream', 'emscripten');
  const nodeDir = fs.existsSync(path.join(emsdk, 'node'))
    ? fs.readdirSync(path.join(emsdk, 'node')).map(d => path.join(emsdk, 'node', d, 'bin'))
    : [];
  env.PATH = [emsdk, env.EMSCRIPTEN_ROOT, ...nodeDir, env.PATH ?? env.Path].join(path.delimiter);
  delete env.Path;
  triplet ??= 'wasm32-emscripten-bm';
  defines.push(
    `-DVCPKG_CHAINLOAD_TOOLCHAIN_FILE=${path.join(vcpkg, 'scripts', 'toolchains', 'emscripten.cmake')}`
  );
} else {
  triplet ??= isWindows
    ? 'x64-windows'
    : process.platform === 'darwin'
      ? `${appleSilicon() ? 'arm64' : 'x64'}-osx`
      : `${os.machine() === 'aarch64' ? 'arm64' : 'x64'}-linux`;
}
defines.push(`-DVCPKG_TARGET_TRIPLET=${triplet}`);
// CMake takes the host's architecture from its own process, which Rosetta can make x86_64
if (/-osx$/.test(triplet)) {
  defines.push(`-DCMAKE_OSX_ARCHITECTURES=${triplet.startsWith('arm64') ? 'arm64' : 'x86_64'}`);
}
if (a.installed) defines.push(`-DVCPKG_INSTALLED_DIR=${path.resolve(a.installed)}`);
if (a.fuzz) defines.push('-DBM_ENGINE_FUZZ=ON');
if (a.sanitize) defines.push(`-DBM_SANITIZE=${a.sanitize}`);
if (a.exclude) defines.push(`-DBM_OPS_EXCLUDE=${a.exclude.split(',').join(';')}`);

const ccache = env.BINEYE_CCACHE;
if (ccache) {
  if (a.wasm) {
    // Let emcc handle its sysroot and driver options, and cache the underlying Clang compile.
    env.EM_COMPILER_WRAPPER = ccache;
  } else {
    defines.push(
      `-DCMAKE_C_COMPILER_LAUNCHER=${ccache}`,
      `-DCMAKE_CXX_COMPILER_LAUNCHER=${ccache}`
    );
  }
  defines.push('-DBM_CACHE_DEBUG_PATHS=ON');
}

const ninja = findTool('ninja', [
  env.DevEnvDir &&
    path.join(env.DevEnvDir, 'CommonExtensions', 'Microsoft', 'CMake', 'Ninja', 'ninja.exe'),
]);
if (ninja) defines.push(`-DCMAKE_MAKE_PROGRAM=${ninja}`);

const t0 = Date.now();
if (!fs.existsSync(path.join(build, 'CMakeCache.txt')) || a.reconfigure) {
  const source = path.join(REPO, 'src-shared', 'cpp');
  const status = run(
    'cmake',
    ['-S', source, '-B', build, '-G', ninja ? 'Ninja' : 'Unix Makefiles', ...defines],
    {
      env,
      timeoutMin: 60, // the first configure builds the vcpkg packages
    }
  );
  if (status !== 0) process.exit(status ?? 1); // killed by a signal: no status, a failure
}
const targets = a.target ? ['--target', ...a.target.split(',')] : [];
// The web worker's engine gets a stamp of the sources it's built from, hashed before the build
// starts (a source changed during the build makes the stamp stale, never wrongly fresh); the Vite
// plugin won't ship an engine whose stamp doesn't match the sources (lib/engine-stamp.ts)
const worker = a.wasm && (!a.target || a.target.split(',').includes('bm-engine-worker'));
const sources = worker ? sourcesHash(REPO) : null;
const status = run('cmake', ['--build', build, ...targets], {
  env,
  timeoutMin: Number(process.env.BINEYE_BUILD_MINUTES || 30),
});
if (status === 0 && sources) {
  if (fs.existsSync(path.join(build, GLUE_FILE)) && fs.existsSync(path.join(build, WASM_FILE))) {
    writeStamp(build, sources);
    log(`stamp: ${sources.slice(0, 12)} (the engine's sources)`);
  }
}
log(`build ${status ? 'FAILED' : 'done'} in ${Math.round((Date.now() - t0) / 1000)} s`);
if (ccache && env.CCACHE_STATSLOG && fs.existsSync(env.CCACHE_STATSLOG)) {
  log('ccache statistics for this job');
  spawnSync(ccache, ['--show-log-stats'], { env, stdio: 'inherit' });
  spawnSync(ccache, ['--show-stats'], { env, stdio: 'inherit' });
}
process.exit(status ?? 1);
