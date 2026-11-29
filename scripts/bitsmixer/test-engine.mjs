#!/usr/bin/env node
// Runs the engine's test runner from a build (build-engine.mjs): the core's tests, every op's
// vectors and the generic checks (chunk boundaries, determinism, sizes, seeks, budgets), and the
// built-in chains' vectors (with the test fixture's chains).
//
//   node scripts/bitsmixer/test-engine.mjs --build <dir> [--report <file.jsonl>] [--op <id>]
//        [--timeout <min>] [--suites core,vectors,graphs,container,concurrency] [--scale <n>]
//        [--format-corpus <file.tsv> [--time-formats]]
//
// The suites: by default core, vectors, graphs (the graph scenarios and the evaluator's own
// tests) and container (the document container). concurrency (the store and the evaluator from
// several threads, --scale times the rounds) is for the sanitizer builds (build-engine.mjs
// --sanitize).
//
// A WebAssembly build (bm-engine-tests.js) runs under the Node that runs this script.
// Compare a native and a WebAssembly report with compare-reports.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OPS_DIR, REPO } from './lib/ops.mjs';
import { log, parseArgs, run } from './lib/toolchain.mjs';

const CHAIN_FIXTURES = path.join(REPO, 'src-shared', 'ops-fixtures', 'chains');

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
// Every path the runner is given has forward slashes. The WebAssembly runner's std::filesystem is
// POSIX's, where a backslash isn't a separator: a Windows path's folder (parent_path) comes out
// empty, so a file found beside another (a corpus sample beside its list) reads as missing. Its
// file system is Node's (NODERAWFS), which takes "C:/…". The native runner takes either.
const runnerPath = p => path.resolve(p).split(path.sep).join('/');
const spill = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-tests-'));
// The test fixture's chains (src-shared/ops-fixtures/chains, never shipped) run beside the ops
// folders' own, so the chain vectors' path is tested while no chain ships
const args = ['--ops', runnerPath(OPS_DIR), '--chains', runnerPath(CHAIN_FIXTURES)];
if (a.report) args.push('--report', runnerPath(a.report));
if (a.op) args.push('--op', a.op);
if (a['format-corpus']) args.push('--format-corpus', runnerPath(a['format-corpus']));
if (a['time-formats']) args.push('--time-formats');
for (const s of (a.suites ?? '').split(',').filter(Boolean)) {
  if (!['core', 'vectors', 'graphs', 'container', 'concurrency'].includes(s))
    throw new Error(`unknown suite ${s}`);
  args.push(`--${s}`);
  if (s === 'concurrency') args.push(String(a.scale ?? 1));
}
try {
  let status;
  if (fs.existsSync(js)) {
    log('WebAssembly runner, under Node');
    status = run(process.execPath, [js, ...args, '--spill-root', runnerPath(spill)], {
      timeoutMin: Number(a.timeout ?? 20),
      env: process.env,
    });
  } else {
    // A sanitizer build (build-engine.mjs --sanitize) runs with address randomisation off on
    // Linux: ThreadSanitizer and AddressSanitizer before LLVM 18 can die as they start when the
    // kernel randomises with 32 bits (fuzz.mjs says more)
    const cache = path.join(build, 'CMakeCache.txt');
    const sanitized =
      fs.existsSync(cache) && /^BM_SANITIZE:STRING=\w+/m.test(fs.readFileSync(cache, 'utf8'));
    const [cmd, pre] =
      sanitized && process.platform === 'linux'
        ? ['setarch', [os.machine(), '-R', exe]]
        : [exe, []];
    status = run(cmd, [...pre, ...args, '--spill-root', spill], {
      timeoutMin: Number(a.timeout ?? 20),
      env: process.env,
    });
  }
  // A runner killed by a signal (an abort, a sanitizer) has no status: a failure
  process.exitCode = status ?? 1;
} finally {
  fs.rmSync(spill, { recursive: true, force: true });
}
