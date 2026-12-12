#!/usr/bin/env node
// The evaluator's benchmarks (bitsmixer.md 14.5.2's targets: a preview under 100 ms on a 2 GB
// value, a cancel under 50 ms), with a rerun after an edit and a run under a small budget. Run by
// hand on each machine, never in CI (ENGINE.md, "Benchmarks").
//
//   node scripts/bitsmixer/bench-engine.mjs --build <dir> --work <dir> [--size <bytes>]
//        [--repeat 5] [--json <file>] [--timeout <min>]
//
// --build is a native build (build-engine.mjs); --work gets the 2 GiB input and the spill, and
// what the benchmark writes there is removed when it ends. It needs about 2.5x --size free there.
import fs from 'node:fs';
import path from 'node:path';
import { log, parseArgs, run } from './lib/toolchain.mjs';

const a = parseArgs();
if (!a.build || !a.work) {
  console.error(
    'usage: bench-engine.mjs --build <dir> --work <dir> [--size n] [--repeat n] [--json f]'
  );
  process.exit(2);
}
const exe = path.join(
  path.resolve(a.build),
  process.platform === 'win32' ? 'bm-engine-bench.exe' : 'bm-engine-bench'
);
if (!fs.existsSync(exe)) throw new Error(`no ${exe}: build the engine first`);
const work = path.resolve(a.work);
fs.mkdirSync(work, { recursive: true });
const args = ['--work', work, '--repeat', String(a.repeat ?? 5)];
if (a.size) args.push('--size', String(a.size));
if (a.json) args.push('--json', path.resolve(a.json));
log(`benchmarks in ${work}`);
let status;
try {
  status = run(exe, args, { timeoutMin: Number(a.timeout ?? 30), env: process.env });
} finally {
  // The input and the spill, whatever happened
  for (const f of ['bench-input.b64', 'spill']) {
    fs.rmSync(path.join(work, f), { recursive: true, force: true });
  }
}
log(`benchmarks ${status === 0 ? 'done' : 'FAILED'}`);
process.exit(status ?? 1); // killed by a signal: no status, a failure
