import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pipeline } from 'node:stream/promises';

const MiB = 1024 ** 2;
const firstGraph = 'scenario/graphs/archive-7z-rar.json';
// Start the expensive items early while the timing cache is cold.
const coldOrder = [
  'graphs/lists-rule-1',
  'graphs/lists-rule-2',
  'graphs/lists-rule-3',
  'graphs/lists-rule-4',
  'op/hash/xxhash',
  'op/compress/deflate-compress',
  'op/compress/xz-compress',
  'scenario/graphs/query.json',
  'op/compress/zstd-compress',
  'op/cipher/des-decrypt',
  'op/compress/archive-extract',
  'op/text/decode',
  'scenario/graphs/chain-group-cancel.json',
  'op/kdf/pbkdf2',
];

function readOptional(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
    return '';
  }
}

function rss(pid) {
  const status = readOptional(`/proc/${pid}/status`);
  const field = name =>
    Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(status)?.[1]) * 1024 || 0;
  return { current: field('VmRSS'), peak: field('VmHWM') };
}

async function runChild(cmd, args, output, stopAt, timeout, active, onFailure = () => {}) {
  const now = performance.now();
  if (now >= stopAt) {
    onFailure();
    return { error: 'run deadline reached', seconds: 0 };
  }
  const fd = fs.openSync(output, 'w');
  let child;
  try {
    child = spawn(cmd, args, { stdio: ['ignore', fd, fd], windowsHide: true });
  } finally {
    fs.closeSync(fd);
  }
  const sample = { peak: 0 };
  if (child.pid) active.set(child.pid, sample);
  return await new Promise(resolve => {
    let error;
    const timer = setTimeout(
      () => {
        error = now + timeout < stopAt ? 'item deadline reached' : 'run deadline reached';
        onFailure();
        child.kill('SIGKILL');
      },
      Math.min(timeout, stopAt - now)
    );
    child.once('error', cause => {
      error ??= cause.message;
      onFailure();
    });
    child.once('exit', status => {
      if (status !== 0) onFailure();
    });
    child.once('close', (status, signal) => {
      clearTimeout(timer);
      active.delete(child.pid);
      resolve({
        status,
        error: error ?? (signal ? `killed by ${signal}` : undefined),
        seconds: (performance.now() - now) / 1000,
        sampledPeak: sample.peak,
      });
    });
  });
}

export async function runEngineQueue({
  cmd,
  args,
  scratch,
  pathForRunner,
  report,
  timingsFile,
  jobs,
  stopAt,
  itemTimeout,
}) {
  const active = new Map();
  const listing = path.join(scratch, 'items.txt');
  const listed = await runChild(
    cmd,
    [...args, '--list-items'],
    listing,
    stopAt,
    itemTimeout,
    active
  );
  const inventory = readOptional(listing).trim().split(/\r?\n/).filter(Boolean);
  if (
    listed.error ||
    listed.status !== 0 ||
    !inventory.length ||
    new Set(inventory).size !== inventory.length
  ) {
    const detail =
      listed.error ??
      inventory
        .slice(-10)
        .map(line => line.slice(0, 512))
        .join('\n');
    throw new Error(`could not list engine test items: ${detail || 'empty item list'}`);
  }
  let previous = {};
  try {
    previous = JSON.parse(readOptional(timingsFile) || '{}') ?? {};
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const order = inventory
    .map((id, index) => ({ id, index }))
    .sort((a, b) => {
      const priority = id => (id === firstGraph ? Infinity : Number(previous[id]) || 0);
      const cold = id => {
        const index = coldOrder.indexOf(id);
        return index === -1 ? coldOrder.length : index;
      };
      return priority(b.id) - priority(a.id) || cold(a.id) - cold(b.id) || a.index - b.index;
    });
  const slots = Math.min(jobs, order.length);

  let next = 0;
  let failed;
  let concurrentRss = 0;
  const monitor =
    process.platform === 'linux' &&
    setInterval(() => {
      let total = 0;
      for (const [pid, sample] of active) {
        const value = rss(pid);
        total += value.current;
        sample.peak = Math.max(sample.peak, value.peak);
      }
      concurrentRss = Math.max(concurrentRss, total);
    }, 50);

  async function worker() {
    while (!failed && next < order.length) {
      const entry = order[next++];
      const dir = path.join(scratch, String(entry.index));
      const log = path.join(dir, 'result.log');
      entry.report = path.join(dir, 'report.jsonl');
      // Observe a failed exit or deadline before a different worker can take another item.
      const onFailure = () => {
        failed ??= entry;
      };
      const argv = [...args, '--item', entry.id, '--peak-rss', '--spill-root', pathForRunner(dir)];
      if (report) argv.push('--report', pathForRunner(entry.report));
      try {
        fs.mkdirSync(dir);
        const result = await runChild(cmd, argv, log, stopAt, itemTimeout, active, onFailure);
        const output = readOptional(log);
        const tally = /^(\d+) passed, (\d+) failed$/m.exec(output);
        entry.result = {
          ...result,
          output: result.status === 0 && !result.error ? '' : output,
          peakRss: Math.max(
            Number(/^peak-rss-bytes: (\d+)/m.exec(output)?.[1]) || 0,
            result.sampledPeak || 0
          ),
          passed: Number(tally?.[1] ?? 0),
          failed: Number(tally?.[2] ?? 0),
        };
      } catch (error) {
        onFailure();
        entry.result = {
          error: error.message,
          seconds: 0,
          output: '',
          peakRss: 0,
          passed: 0,
          failed: 0,
        };
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: slots }, worker));
  } finally {
    clearInterval(monitor);
  }

  if (failed) {
    const r = failed.result;
    console.log(`FAIL: ${failed.id} (${r.error ?? `exit ${r.status}`})\n${r.output.trimEnd()}`);
  }
  console.log(`Engine test results (${slots} jobs, start order):`);
  const peaks = [];
  let passed = 0;
  let checksFailed = 0;
  for (const entry of order) {
    const r = entry.result;
    if (!r) {
      console.log(`SKIP ${entry.id} (not started)`);
      continue;
    }
    const ok = r.status === 0 && !r.error;
    console.log(
      `${ok ? 'PASS' : 'FAIL'} ${entry.id} ${r.seconds.toFixed(2)} s, ${r.peakRss ? (r.peakRss / MiB).toFixed(1) + ' MiB peak RSS' : 'peak RSS unavailable'}${r.error ? `, ${r.error}` : ''}`
    );
    if (!ok && entry !== failed) console.log(r.output.trimEnd());
    peaks.push(r.peakRss);
    passed += r.passed;
    checksFailed += r.failed;
  }
  console.log(`${passed} passed, ${checksFailed} failed`);
  const bound = peaks
    .sort((a, b) => b - a)
    .slice(0, slots)
    .reduce((sum, peak) => sum + peak, 0);
  const peakSummary = `largest item ${((peaks[0] ?? 0) / MiB).toFixed(1)} MiB, sum of ${Math.min(peaks.length, slots)} largest peaks ${(bound / MiB).toFixed(1)} MiB`;
  console.log(
    monitor
      ? `RSS: ${peakSummary}, sampled concurrent workers ${(concurrentRss / MiB).toFixed(1)} MiB`
      : `RSS: ${peakSummary}`
  );

  if (report) {
    async function* rows() {
      for (const { report: fragment } of order.sort((a, b) => a.index - b.index)) {
        if (fragment && fs.existsSync(fragment)) yield* fs.createReadStream(fragment);
      }
    }
    await pipeline(rows(), fs.createWriteStream(report));
  }
  if (failed) return failed.result.status || 1;
  const updated = Object.fromEntries(
    order.map(({ id, result }) => [id, Number(result.seconds.toFixed(3))])
  );
  fs.mkdirSync(path.dirname(timingsFile), { recursive: true });
  const pending = `${timingsFile}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(pending, `${JSON.stringify({ ...previous, ...updated })}\n`);
    fs.renameSync(pending, timingsFile);
  } finally {
    fs.rmSync(pending, { force: true });
  }
  return 0;
}
