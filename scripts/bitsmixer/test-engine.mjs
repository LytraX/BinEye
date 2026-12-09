#!/usr/bin/env node
// Runs the engine's test runner from a build (build-engine.mjs): the core's tests, every op's
// vectors and the generic checks (chunk boundaries, determinism, sizes, seeks, budgets), and the
// built-in chains' vectors (with the test fixture's chains).
//
//   node scripts/bitsmixer/test-engine.mjs --build <dir> [--report <file.jsonl>] [--op <id>]
//        [--chain <id>] [--timeout <min>] [--suites core,vectors,graphs,container,concurrency]
//        [--jobs <n>] [--item-timeout <min>] [--timings <file.json>] [--serial]
//        [--max-jobs <n>] [--worker-memory-mib <n>]
//        [--scale <n>] [--format-corpus <file.tsv> [--time-formats]]
//
// What runs:
// - --op: that op's vectors (the runner's --op) and the vectors of every built-in chain whose graph
//   form runs it, directly or through a chain inside it;
// - --chain: that chain's vectors alone (the runner's --plan-only: no op vectors and no other
//   suite's cases);
// - both: the op's vectors as --op runs them, and the one chain's vectors.
//
// The chains' graph forms come from the page's own projection (lib/chain-plan.mjs): this script
// writes them with the cases to a file the runner reads (--chain-plan), so the runner and the page
// can't build different graphs from one definition. The plan is made only when the vectors suite
// runs: the projection needs the npm packages, which the other suites don't.
//
// The suites: by default core, vectors, graphs (the graph scenarios and the evaluator's own
// tests) and container (the document container). concurrency (the store and the evaluator from
// several threads, --scale times the rounds) is for the sanitizer builds (build-engine.mjs
// --sanitize).
//
// A WebAssembly build (bm-engine-tests.cjs) runs under the Node that runs this script.
// Compare a native and a WebAssembly report with compare-reports.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { runEngineQueue } from './lib/engine-queue.mjs';
import { OPS_DIR, REPO } from './lib/ops.mjs';
import { availableMemory, parseArgs, run } from './lib/toolchain.mjs';

const CHAIN_FIXTURES = path.join(REPO, 'src-shared', 'ops-fixtures', 'chains');

const a = parseArgs();
if (!a.build) {
  console.error(
    'usage: test-engine.mjs --build <dir> [--report <file>] [--op <id>] [--chain <id>] [--timeout <min>]'
  );
  process.exit(2);
}
const build = path.resolve(a.build);
const js = path.join(build, 'bm-engine-tests.cjs');
const exe = path.join(
  build,
  process.platform === 'win32' ? 'bm-engine-tests.exe' : 'bm-engine-tests'
);
// Every path the runner is given has forward slashes. The WebAssembly runner's std::filesystem is
// POSIX's, where a backslash isn't a separator: a Windows path's folder (parent_path) comes out
// empty, so a file found beside another (a corpus sample beside its list) reads as missing. Its
// file system is Node's (NODERAWFS), which takes "C:/…". The native runner takes either.
const runnerPath = p => path.resolve(p).split(path.sep).join('/');

// The test fixture's chains (src-shared/ops-fixtures/chains, never shipped) run beside the ops
// folders' own, so the chain vectors' path is tested while no chain ships
const suites = (a.suites ?? '').split(',').filter(Boolean);
const withPlan =
  !a['format-corpus'] && (Boolean(a.chain) || !suites.length || suites.includes('vectors'));
const args = ['--ops', runnerPath(OPS_DIR)];
const timeout = Number(a.timeout ?? 20);
const itemTimeout = Number(a['item-timeout'] ?? 15);
const cores = os.availableParallelism();
const automaticJobs = Math.max(1, Math.floor(cores / 2));
const maxJobs = Number(a['max-jobs'] ?? 8);
const workerMemory = Number(a['worker-memory-mib'] ?? 0) * 1024 ** 2;
// Leave half the available memory for other jobs, tools and the OS when applying a CI budget.
const memoryJobs = workerMemory ? Math.floor(availableMemory() / 2 / workerMemory) : Infinity;
const jobs = Number(a.jobs ?? Math.max(1, Math.min(automaticJobs, maxJobs, memoryJobs)));
if (
  ![timeout, itemTimeout].every(n => Number.isFinite(n) && n > 0 && n * 60_000 < 2 ** 31) ||
  ![jobs, maxJobs].every(n => Number.isSafeInteger(n) && n > 0) ||
  !Number.isSafeInteger(workerMemory) ||
  workerMemory < 0 ||
  ['jobs', 'max-jobs', 'worker-memory-mib', 'timeout', 'item-timeout', 'timings'].some(
    key => a[key] === true
  )
)
  throw new Error('test deadlines, worker limits and timing paths need explicit valid values');
if (a.op) args.push('--op', a.op);
else if (a.chain) args.push('--plan-only');
if (a['format-corpus']) args.push('--format-corpus', runnerPath(a['format-corpus']));
if (a['time-formats']) args.push('--time-formats');
for (const s of suites) {
  if (!['core', 'vectors', 'graphs', 'container', 'concurrency'].includes(s))
    throw new Error(`unknown suite ${s}`);
  args.push(`--${s}`);
  if (s === 'concurrency') args.push(String(a.scale ?? 1));
}
const stopAt = performance.now() + timeout * 60_000;
const scratch = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'bm-tests-'));
const plan = withPlan && path.join(scratch, 'chain-plan.json');
try {
  if (plan) {
    const { chainPlan } = await import('./lib/chain-plan.mjs');
    const made = await chainPlan([OPS_DIR, CHAIN_FIXTURES], {
      op: a.op,
      chain: a.chain,
      toRunner: runnerPath,
    });
    if (made.error) {
      console.log(`FAIL: --chain: ${made.error}`);
      process.exitCode = 2;
    } else {
      fs.writeFileSync(plan, JSON.stringify(made));
      args.push('--chain-plan', runnerPath(plan));
    }
  }
  if (!process.exitCode) {
    // Sanitizer builds before LLVM 18 can fail at startup on Linux with 32-bit ASLR.
    const cache = path.join(build, 'CMakeCache.txt');
    const sanitized =
      fs.existsSync(cache) && /^BM_SANITIZE:STRING=\w+/m.test(fs.readFileSync(cache, 'utf8'));
    const [cmd, pre] = fs.existsSync(js)
      ? [process.execPath, [js]]
      : sanitized && process.platform === 'linux'
        ? ['setarch', [os.machine(), '-R', exe]]
        : [exe, []];
    const commandArgs = [...pre, ...args];
    if (a.serial || a.op || a.chain || a['format-corpus'] || process.env.BM_RECORD_DUMP) {
      // The record oracle shares one labels file across its cases.
      if (a.report) commandArgs.push('--report', runnerPath(a.report));
      const remaining = (stopAt - performance.now()) / 60_000;
      if (remaining <= 0) throw new Error('engine test deadline reached while preparing the run');
      process.exitCode =
        run(cmd, [...commandArgs, '--spill-root', runnerPath(scratch), '--peak-rss'], {
          timeoutMin: remaining,
          env: process.env,
        }) ?? 1;
    } else {
      process.exitCode = await runEngineQueue({
        cmd,
        args: commandArgs,
        scratch,
        pathForRunner: runnerPath,
        report: a.report && path.resolve(a.report),
        timingsFile: path.resolve(a.timings ?? path.join(build, '.bm-engine-timings.json')),
        jobs,
        stopAt,
        itemTimeout: itemTimeout * 60_000,
      });
    }
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
