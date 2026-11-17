#!/usr/bin/env node
// Runs the engine's test runner from a build (build-engine.mjs): the core's tests, every op's
// vectors and the generic checks (chunk boundaries, determinism, sizes, seeks, budgets).
//
//   node scripts/bitsmixer/test-engine.mjs --build <dir> [--report <file.jsonl>] [--op <id>]
//        [--timeout <min>]
//
// A WebAssembly build (bm-engine-tests.js) runs under the Node that runs this script.
// Compare a native and a WebAssembly report with compare-reports.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OPS_DIR } from './lib/ops.mjs';
import { log, parseArgs, run } from './lib/toolchain.mjs';

const a = parseArgs();
if (!a.build) {
  console.error(
    'usage: test-engine.mjs --build <dir> [--report <file>] [--op <id>] [--timeout <min>]'
  );
  process.exit(2);
}
const build = path.resolve(a.build);
const js = path.join(build, 'bm-engine-tests.js');
const exe = path.join(
  build,
  process.platform === 'win32' ? 'bm-engine-tests.exe' : 'bm-engine-tests'
);
// Emscripten's file system has no drive letters: forward slashes
const ops = OPS_DIR.split(path.sep).join('/');
const spill = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-tests-'));
const args = ['--ops', ops];
if (a.report) args.push('--report', path.resolve(a.report));
if (a.op) args.push('--op', a.op);
try {
  let status;
  if (fs.existsSync(js)) {
    log('WebAssembly runner, under Node');
    status = run(process.execPath, [js, ...args], {
      timeoutMin: Number(a.timeout ?? 20),
      env: process.env,
    });
  } else {
    status = run(exe, [...args, '--spill-root', spill], {
      timeoutMin: Number(a.timeout ?? 20),
      env: process.env,
    });
  }
  process.exitCode = status;
} finally {
  fs.rmSync(spill, { recursive: true, force: true });
}
