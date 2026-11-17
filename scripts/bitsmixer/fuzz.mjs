#!/usr/bin/env node
// Runs the per-op fuzz targets (libFuzzer + AddressSanitizer) of a --fuzz build, each for a set
// time, with small seeds made from the op's own vectors (task 105 saw libFuzzer crawl at 2 inputs/s
// on large seeds, so seeds and inputs stay small: -max_len).
//
//   node scripts/bitsmixer/fuzz.mjs --build <dir> [--seconds 60] [--max-len 4096] [--op <id>]
//        [--json <file>]
//
// A target fails on a crash, a leak, an AddressSanitizer report, an exception that isn't a typed
// op error, or a run past -timeout. Each target also gets a deadline of its time plus 2 minutes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSeedFiles } from './lib/seeds.mjs';
import { cppName, loadOps } from './lib/ops.mjs';
import { buildEnv, isWindows, log, parseArgs, run } from './lib/toolchain.mjs';

const a = parseArgs();
if (!a.build) {
  console.error('usage: fuzz.mjs --build <dir> [--seconds 60] [--max-len 4096] [--op <id>]');
  process.exit(2);
}
const build = path.resolve(a.build);
const seconds = Number(a.seconds ?? 60);
const maxLen = Number(a['max-len'] ?? 4096);
const results = [];
let failures = 0;

for (const op of loadOps()) {
  if (a.op && op.spec.id !== a.op) continue;
  const exe = path.join(build, `bm-fuzz-${cppName(op.spec.id)}${isWindows ? '.exe' : ''}`);
  if (!fs.existsSync(exe)) {
    console.log(`${op.spec.id}: no target ${exe}`);
    failures++;
    continue;
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-fuzz-'));
  const corpus = path.join(work, 'corpus');
  const seedCount = generateSeedFiles(op, corpus, maxLen);
  log(`${op.spec.id}: ${seedCount} seeds, ${seconds} s`);
  // On Linux the target runs with address randomisation off for its own process. AddressSanitizer
  // before LLVM 18 can die as it starts when the kernel randomises with 32 bits
  // (vm.mmap_rnd_bits = 32, as WSL's and newer kernels do): CI's clang 14 on Ubuntu 22.04 did,
  // with a signal and no output. Fuzzing doesn't need the randomisation.
  const [cmd, pre] =
    process.platform === 'linux' ? ['setarch', [os.machine(), '-R', exe]] : [exe, []];
  const r = run(
    cmd,
    [
      ...pre,
      corpus,
      `-max_total_time=${seconds}`,
      `-max_len=${maxLen}`,
      '-timeout=10',
      '-rss_limit_mb=2048',
      '-print_final_stats=1',
      `-artifact_prefix=${work}${path.sep}`,
    ],
    { timeoutMin: seconds / 60 + 2, cwd: work, env: buildEnv(), quiet: true }
  );
  const text = `${r.stdout}\n${r.stderr}`;
  const stat = name => Number(text.match(new RegExp(`stat::${name}:\\s+(\\d+)`))?.[1] ?? NaN);
  const result = {
    op: op.spec.id,
    seconds,
    maxLen,
    seeds: seedCount,
    status: r.status,
    runs: stat('number_of_executed_units'),
    execPerSec: stat('average_exec_per_sec'),
    peakRssMb: stat('peak_rss_mb'),
    corpus: fs.existsSync(corpus) ? fs.readdirSync(corpus).length : 0,
  };
  results.push(result);
  if (r.status !== 0) {
    failures++;
    console.log(text.split('\n').slice(-40).join('\n'));
    const crashes = fs.readdirSync(work).filter(f => /^(crash|leak|timeout|oom)-/.test(f));
    const how = r.signal ? `signal ${r.signal}` : `exit ${r.status}`;
    console.log(`${op.spec.id}: FAILED (${how}) ${crashes.join(' ')}`);
  } else {
    console.log(
      `${op.spec.id}: ok, ${result.runs} runs (${result.execPerSec}/s), corpus ${result.corpus}, peak ${result.peakRssMb} MB`
    );
  }
  if (r.status === 0) fs.rmSync(work, { recursive: true, force: true });
  else console.log(`  kept for inspection: ${work}`);
}
if (a.json) fs.writeFileSync(a.json, `${JSON.stringify(results, null, 2)}\n`);
process.exit(failures ? 1 : 0);
