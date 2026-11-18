/**
 * BitsMixer's self-test script (BinEye --bm-selftest <out.json>; docs/en/architecture/bitsmixer/
 * HOST.md, "The self-test"). The host serves this page hidden, and the page runs a fixed script
 * against the real engine through the real client and route, so every number is what a page sees:
 *
 * - task 107's chain on a generated 2 GiB file: Base64 decode -> AES-CBC decrypt -> Reverse;
 * - previews, kept and cold 64 KB windows, a seek, an edit, a full run, a cancel;
 * - the frame gaps at 4 windows per frame, against an idle control (task 101 fix 1's probe) and
 *   the same allocations with no engine (task 108 fix 1);
 * - the engine killed mid-run, a crash, a limit breach, and the next request each time;
 * - hostile frames, and a host of another protocol version.
 *
 * Built for the page by scripts/bitsmixer/build-selftest-page.mjs (Node's type stripping), so it
 * uses only erasable TypeScript.
 */
import { BmClient } from '../client/client';
import { BmError } from '../client/errors';
import { createDesktopTransport } from '../client/desktop';
import type { BmClientEvent, BmGraph, BmWindow } from '../client/types';

type Json = Record<string, unknown>;

interface TestWindow {
  __bmInfo(): Promise<Json>;
  __bmTest(op: Json): Promise<Json>;
}

const win = globalThis as unknown as TestWindow;
const KB64 = 64 * 1024;
const INPUT_SIZE = 2 ** 31;
const DECODED = (INPUT_SIZE / 4) * 3;

interface Check {
  name: string;
  ok: boolean;
  detail?: unknown;
}

const results: {
  passed: boolean;
  route: string;
  userAgent: string;
  hardwareConcurrency: number;
  info: Json;
  checks: Check[];
  measures: Record<string, unknown>;
  events: { engine: Json[]; statusEvents: number; progressSeen: boolean };
  error?: string;
} = {
  passed: false,
  route: '',
  userAgent: navigator.userAgent,
  hardwareConcurrency: navigator.hardwareConcurrency,
  info: {},
  checks: [],
  measures: {},
  events: { engine: [], statusEvents: 0, progressSeen: false },
};

function check(name: string, ok: boolean, detail?: unknown): boolean {
  results.checks.push({ name, ok, detail });
  void win.__bmTest({ op: 'log', line: `${ok ? 'ok  ' : 'FAIL'} ${name}` });
  return ok;
}

function log(line: string): void {
  void win.__bmTest({ op: 'log', line });
}

function stats(xs: number[]): { n: number; median: number; p99: number; max: number; min: number } {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number): number => s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
  return {
    n: s.length,
    median: round(at(0.5)),
    p99: round(at(0.99)),
    max: round(s[s.length - 1] ?? 0),
    min: round(s[0] ?? 0),
  };
}

function round(x: number): number {
  return Math.round(x * 1000) / 1000;
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** The next frame's time, or -1 when none came in a second (the webview stopped drawing) */
function nextFrame(): Promise<number> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(-1), 1000);
    requestAnimationFrame(t => {
      clearTimeout(timer);
      resolve(t);
    });
  });
}

// ---- the generated input (SelfTest.cpp writes the same) -----------------------------------------

function patternByte(i: number): number {
  return ((Math.imul(i, 2654435761) >>> 24) ^ (i >>> 13)) & 0xff;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function inputWindow(offset: number, length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let k = 0; k < length; k++) {
    const p = offset + k;
    const g = Math.floor(p / 4) * 3;
    const v = (patternByte(g) << 16) | (patternByte(g + 1) << 8) | patternByte(g + 2);
    out[k] = B64.charCodeAt((v >>> (18 - 6 * (p % 4))) & 63);
  }
  return out;
}

function decodedWindow(offset: number, length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let k = 0; k < length; k++) out[k] = patternByte(offset + k);
  return out;
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let k = 0; k < a.byteLength; k++) if (a[k] !== b[k]) return false;
  return true;
}

function randomOffset(span: number, align = 1): number {
  return Math.floor(Math.random() * Math.floor(span / align)) * align;
}

// ---- the graph ----------------------------------------------------------------------------------

function iv(byte: number): string {
  return byte.toString(16).padStart(2, '0').repeat(16);
}

function chain(file: string): BmGraph {
  return {
    nodes: {
      in: { type: 'input', value: { file } },
      b64: { type: 'op', op: 'encode.base64.decode' },
      aes: {
        type: 'op',
        op: 'cipher.aes.cbc-decrypt',
        params: { key: { hex: '2b'.repeat(16) }, iv: { hex: iv(0) }, padding: 'none' },
      },
      rev: { type: 'op', op: 'bytes.order.reverse' },
    },
    wires: [
      { from: 'in.out', to: 'b64.in' },
      { from: 'b64.out', to: 'aes.in' },
      { from: 'aes.out', to: 'rev.in' },
    ],
  };
}

async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const t0 = performance.now();
  const value = await fn();
  return { ms: performance.now() - t0, value };
}

async function window(
  client: BmClient,
  node: string,
  offset: number,
  length = KB64,
  priority = 10
): Promise<BmWindow> {
  const r = client.request(node, undefined, offset, length, { priority });
  // A request that never ends fails the script here, instead of at the host's deadline
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      r.cancel();
      reject(
        new Error(`${node} [${offset}, +${length}) had no answer in 60 s (step: ${currentStep})`)
      );
    }, 60000);
  });
  try {
    return await Promise.race([r.result, late]);
  } finally {
    clearTimeout(timer);
  }
}

let currentStep = '';
function step(name: string): void {
  currentStep = name;
  log(`step: ${name}`);
}

/** Waits until none of these nodes is running (a cancel's "last slice") */
async function untilStopped(client: BmClient, nodes: string[], ms: number): Promise<number> {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    const s = await client.status(nodes);
    if (nodes.every(n => s.nodes[n]?.state !== 'running' && s.nodes[n]?.state !== 'waiting'))
      return performance.now() - t0;
    await sleep(1);
  }
  return -1;
}

// ---- the frame probe (task 101 fix 1) -------------------------------------------------------------

interface FrameStats {
  frames: number;
  max: number;
  p99: number;
  median: number;
  over17: number;
  over34: number;
  over50: number;
  busy: number;
  stalled: boolean;
  batch?: ReturnType<typeof stats>;
  /** The gaps over 20 ms: [frame index, ms] (task 108 fix 1: where a lone long gap falls) */
  long: [number, number][];
}

async function frameProbe(
  seconds: number,
  k: number,
  read: (() => Promise<unknown>) | null
): Promise<FrameStats> {
  const gaps: number[] = [];
  const batches: number[] = [];
  let busy = 0;
  let stalled = false;
  let inFlight = false;
  let last = await nextFrame();
  const end = last + seconds * 1000;
  for (;;) {
    const t = await nextFrame();
    if (t < 0 || last < 0) {
      // No frames: the window is hidden from the webview's own point of view
      stalled = true;
      break;
    }
    gaps.push(t - last);
    last = t;
    if (t >= end) break;
    if (!read) continue;
    if (inFlight) {
      busy++;
      continue;
    }
    inFlight = true;
    const b0 = performance.now();
    void Promise.all(Array.from({ length: k }, () => read())).then(() => {
      batches.push(performance.now() - b0);
      inFlight = false;
    });
  }
  while (inFlight) await sleep(1);
  const s = stats(gaps);
  return {
    frames: gaps.length,
    max: s.max,
    p99: s.p99,
    median: s.median,
    over17: gaps.filter(g => g > 17).length,
    over34: gaps.filter(g => g > 34).length,
    over50: gaps.filter(g => g > 50).length,
    busy,
    stalled,
    batch: read ? stats(batches) : undefined,
    long: gaps.flatMap((g, i): [number, number][] => (g > 20 ? [[i, round(g)]] : [])),
  };
}

// ---- the script ---------------------------------------------------------------------------------

async function run(): Promise<void> {
  results.info = await win.__bmInfo();
  const transport = await createDesktopTransport(globalThis);
  const client = new BmClient(transport);
  results.route = client.route;
  log(`route ${client.route}`);
  client.on((e: BmClientEvent) => {
    if (e.type === 'status') {
      results.events.statusEvents++;
      const a = e.nodes.aes ?? e.nodes.rev;
      if (a && a.state === 'running' && (a.done ?? 0) > 0) results.events.progressSeen = true;
    } else {
      results.events.engine.push({ ...e, at: round(performance.now()) });
    }
  });
  const m = results.measures;

  // The file, opened by the host for the engine
  const f = await win.__bmTest({ op: 'file' });
  m.generateMs = f.generateMs;
  const ref = await client.openFile(String(f.path));
  check('the generated file opens for the engine', ref.size === INPUT_SIZE, ref);
  const refused = await client.openFile('/not/approved/anywhere').catch((e: BmError) => e);
  check(
    'a file the user did not pick is refused',
    refused instanceof BmError && refused.code === 'refused',
    refused instanceof BmError ? refused.message : JSON.stringify(refused)
  );

  // The first command starts the engine (lazily)
  const load = await timed(() => client.load(chain(ref.file)));
  m.firstLoadMs = round(load.ms);
  check('the graph loads', load.value === 1);

  step('input windows');
  // Windows of the input, against the generator: the route's bytes are the file's bytes
  let inputOk = true;
  for (let k = 0; k < 16; k++) {
    const o = k === 0 ? 0 : randomOffset(INPUT_SIZE - KB64);
    const w = await window(client, 'in', o);
    inputOk = inputOk && equal(w.bytes, inputWindow(o, KB64)) && w.size === INPUT_SIZE;
  }
  check('16 windows of the input equal the generated file', inputOk);

  step('previews');
  // Previews: AES-CBC's first 64 KB, cold (the first one starts from nothing; the others after an
  // edit of the IV, Base64 already cached)
  const previews: number[] = [];
  let firstPreview: Uint8Array = new Uint8Array(0);
  for (let k = 0; k < 5; k++) {
    if (k > 0) {
      await client.edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(k) } } });
    }
    const p = await timed(() => window(client, 'aes', 0));
    previews.push(p.ms);
    if (k === 0) firstPreview = p.value.bytes;
    if (k === 0) check('the preview has 64 KB', p.value.bytes.byteLength === KB64);
  }
  await client.edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(0) } } });
  const undo = await timed(() => window(client, 'aes', 0));
  check('an undo of the IV gives the first preview back', equal(undo.value.bytes, firstPreview));
  m.previewMs = { all: previews.map(round), ...stats(previews), afterUndoMs: round(undo.ms) };
  check('previews under 100 ms (14.5.2)', stats(previews).max < 100, m.previewMs);

  // Base64 decode, against the generator
  const b = await window(client, 'b64', 3 * 1000, 3000);
  check(
    'a window of Base64 decode equals the generated bytes',
    equal(b.bytes, decodedWindow(3000, 3000))
  );

  step('prefix windows');
  // The same window of AES-CBC's computed prefix, asked again (the value is a prefix so far)
  const prefix: number[] = [];
  for (let k = 0; k < 100; k++) {
    const t0 = performance.now();
    await window(client, 'aes', 0);
    prefix.push(performance.now() - t0);
  }
  m.prefixWindowMs = stats(prefix);

  step('full run');
  // The full run: Reverse needs all of AES-CBC, which needs all of Base64 (2 GiB of input)
  const full = await timed(() => window(client, 'rev', 0, KB64, 5));
  m.fullRunMs = round(full.ms);
  const aesSize = full.value.size ?? 0;
  check('the full run gives Reverse its whole size', aesSize === DECODED, { size: aesSize });
  check('progress came as status events during the run', results.events.progressSeen);
  // Reverse against AES-CBC: rev[o, o + n) is aes[size - o - n, size - o) reversed
  let mirrorOk = true;
  for (let k = 0; k < 4; k++) {
    const o = randomOffset(DECODED - KB64);
    const r = await window(client, 'rev', o);
    const a = await window(client, 'aes', DECODED - o - KB64);
    mirrorOk = mirrorOk && equal(r.bytes, a.bytes.slice().reverse());
  }
  check('Reverse mirrors AES-CBC at 4 random offsets', mirrorOk);

  step('kept windows');
  // Kept windows: AES-CBC's whole value is in the cache now; its first 64 MiB are read once
  // (from the spill where they went), then 64 KB windows at random in them, one after another
  for (let o = 0; o < 64 * 1024 * 1024; o += 1024 * 1024)
    await window(client, 'aes', o, 1024 * 1024);
  const kept: number[] = [];
  for (let k = 0; k < 400; k++) {
    const o = randomOffset(64 * 1024 * 1024 - KB64);
    const t0 = performance.now();
    await window(client, 'aes', o);
    kept.push(performance.now() - t0);
  }
  m.keptWindowMs = stats(kept);
  check('kept 64 KB windows under 5 ms at the median (S1)', stats(kept).median < 5, m.keptWindowMs);

  step('seek and cold windows');
  // Cold windows and the seek: a new IV, so AES-CBC's value is new; its input is complete, so a
  // window anywhere is computed alone (seekable, 14.5.2)
  await client.edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(9) } } });
  const seek = await timed(() => window(client, 'aes', 2 ** 30 + 5));
  m.seekMs = round(seek.ms);
  check(
    'a window at 1 GiB + 5 by seek, under 100 ms',
    seek.ms < 100 && seek.value.bytes.byteLength === KB64,
    m.seekMs
  );
  const cold: number[] = [];
  for (let k = 0; k < 50; k++) {
    const o = 64 * 1024 * 1024 + randomOffset(DECODED - 128 * 1024 * 1024);
    const t0 = performance.now();
    await window(client, 'aes', o);
    cold.push(performance.now() - t0);
  }
  m.coldWindowMs = stats(cold);
  check('cold 64 KB windows (computed alone) under 100 ms', stats(cold).max < 100, m.coldWindowMs);

  step('cancels');
  // A cancel: Reverse again (a new AES-CBC to run), cancelled after 300 ms
  const cancels: number[] = [];
  const lastSlices: number[] = [];
  for (let k = 0; k < 3; k++) {
    await client.edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(20 + k) } } });
    const r = client.request('rev', undefined, 0, KB64, { priority: 5 });
    await sleep(300);
    const t0 = performance.now();
    r.cancel();
    const e = await r.result.catch((x: unknown) => x);
    cancels.push(performance.now() - t0);
    const stopped = await untilStopped(client, ['aes', 'rev', 'b64'], 5000);
    lastSlices.push(stopped < 0 ? 5000 : performance.now() - t0);
    if (k === 0)
      check(
        'the cancelled request ends as cancelled',
        e instanceof BmError && e.code === 'cancelled',
        String(e)
      );
  }
  m.cancelMs = { ...stats(cancels), toLastSlice: stats(lastSlices) };
  check('cancels under 50 ms (14.5.2)', stats(cancels).max < 50, m.cancelMs);

  step('kill');
  // The engine killed mid-run: the pending request ends, the next one starts a new engine
  {
    await client.edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(30) } } });
    const pid0 = Number((await win.__bmInfo()).pid);
    const r = client.request('rev', undefined, 0, KB64, { priority: 5 });
    await sleep(300);
    const t0 = performance.now();
    const killed = await win.__bmTest({ op: 'kill' });
    const e = await r.result.catch((x: unknown) => x);
    const endMs = performance.now() - t0;
    check(
      'a kill mid-run ends the pending request with engine-gone (killed)',
      killed.ok === true &&
        e instanceof BmError &&
        e.code === 'engine-gone' &&
        e.reason === 'killed',
      String(e)
    );
    await client
      .edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(0) } } })
      .catch(() => 0);
    const next = await timed(() => window(client, 'aes', 0));
    const pid1 = Number((await win.__bmInfo()).pid);
    check(
      'the next request starts a new engine, with the graph again, and the same bytes',
      pid1 !== pid0 && equal(next.value.bytes, firstPreview),
      { pid0, pid1 }
    );
    m.kill = { pendingEndedMs: round(endMs), killMs: killed.ms, nextRequestMs: round(next.ms) };
  }

  step('crash');
  // A crash
  {
    const t0 = performance.now();
    const gones = results.events.engine.filter(x => x.type === 'engine-gone').length;
    const r = await win.__bmTest({ op: 'test', frame: { test: 'crash' } });
    // The engine answers, then crashes: the next request goes after it's gone
    while (results.events.engine.filter(x => x.type === 'engine-gone').length === gones) {
      if (performance.now() - t0 > 10000) break;
      await sleep(5);
    }
    m.crashSeenMs = round(performance.now() - t0);
    const after = await timed(() => window(client, 'aes', 0));
    const gone = results.events.engine.filter(x => x.type === 'engine-gone').pop();
    check(
      'a crash: the engine goes (crash) and the next request works',
      gone?.reason === 'crash' && equal(after.value.bytes, firstPreview),
      { r, gone }
    );
    m.crash = { totalMs: round(performance.now() - t0), nextRequestMs: round(after.ms) };
  }

  step('limit');
  // A limit breach: memory outside the budget, past the OS limit (the host's watchdog on macOS)
  {
    const info = await win.__bmInfo();
    const budget = Number(info.budget);
    const t0 = performance.now();
    const r = await win.__bmTest({
      op: 'test',
      frame: { test: 'alloc', bytes: budget + 256 * 1024 * 1024 },
    });
    const ms = performance.now() - t0;
    const err = (r.error ?? {}) as Json;
    const after = await timed(() => window(client, 'aes', 0));
    check(
      'a limit breach ends the engine (limit), and the next request works',
      r.ok === false && err.reason === 'limit' && equal(after.value.bytes, firstPreview),
      r
    );
    m.limit = {
      breachMs: round(ms),
      nextRequestMs: round(after.ms),
      osLimit: info.osLimit,
      limit: info.limit,
    };
  }

  step('hostile frames');
  // Hostile frames: each gets an error, and the engine stays
  {
    const before = await win.__bmInfo();
    const req = (o: Json): string =>
      JSON.stringify({
        cmd: 'request',
        node: 'aes',
        offset: 0,
        length: 10,
        region: 1,
        dst: 0,
        cap: 10,
        ...o,
      });
    const frames: Json[] = [
      { kind: 2, payload: 'not json' },
      { kind: 2, payload: '[1,2]' },
      { kind: 2, payload: '{"cmd":7}' },
      { kind: 2, payload: '{"cmd":"nope"}' },
      { kind: 2, payload: req({ dst: 1 << 30 }) },
      { kind: 2, payload: req({ cap: 1 << 30 }) },
      { kind: 2, payload: req({ length: 11 }) },
      { kind: 2, payload: req({ length: 0 }) },
      { kind: 2, payload: req({ region: 9 }) },
      {
        kind: 2,
        payload:
          '{"cmd":"request","node":"aes","offset":18446744073709551610,"length":10,"region":1,"dst":0,"cap":10}',
      },
      { kind: 2, payload: req({ offset: -5 }) },
      { kind: 2, payload: req({ node: 5 }) },
      {
        kind: 2,
        payload: '{"cmd":"load","graph":{"nodes":{"a":{"type":"op","op":"x","params":{"k":[1]}}}}}',
      },
      { kind: 2, payload: '{"cmd":"edit","edit":{"connect":{"from":"rev.out","to":"b64.in"}}}' },
      { kind: 6, payload: '{"region":5,"size":1000}' },
      { kind: 6, payload: '{"region":5,"size":99999999999999}' },
      { kind: 5, payload: '{"file":"x","stamp":"s","handle":2147418113}' },
      { kind: 99, payload: '{}' },
      { kind: 2, magic: 0x12345678, payload: '{}' },
      { kind: 2, size: 17 * 1024 * 1024 },
      { kind: 7, payload: '{"test":"nope"}' },
    ];
    const replies = (await win.__bmTest({ op: 'raw', frames })) as unknown as Json[];
    const allRefused =
      Array.isArray(replies) &&
      replies.length === frames.length &&
      replies.every(r => r && r.ok === false);
    const after = await window(client, 'aes', 0);
    const now = await win.__bmInfo();
    check(
      `${frames.length} hostile frames each refused, the same engine answers after them`,
      allRefused && now.pid === before.pid && equal(after.bytes, firstPreview),
      replies
    );
  }

  step('protocol');
  // A host of another protocol version: the engine refuses it and exits
  {
    const r = await win.__bmTest({ op: 'mismatch' });
    const reply = (r.reply ?? {}) as Json;
    const err = (reply.error ?? {}) as Json;
    check(
      'an engine refuses a host of another protocol version',
      reply.ok === false && err.code === 'protocol' && r.exitCode === 2,
      r
    );
  }

  // Last, and saved first: a webview that draws no frames (a locked screen) stops this step's
  // timers too, and the host's deadline then ends the run with what was saved
  results.passed = results.checks.every(x => x.ok);
  await win.__bmTest({ op: 'partial', results });
  step('frame gaps');
  if (new URLSearchParams(location.search).get('stall') === 'frames') {
    // Test only (task 108 fix 1): the step never ends, and the host's deadline must end the run
    log('stall: the frame step never ends (BINEYE_BM_SELFTEST_STALL=frames)');
    await new Promise<never>(() => undefined);
  }
  // What the page and the OS say of the window, before and after: a webview that is hidden or
  // occluded to its own eyes stops its frames (task 108 fix 1)
  const seen = async (when: string): Promise<Json> => ({
    when,
    visibilityState: document.visibilityState,
    hasFocus: document.hasFocus(),
    window: await win.__bmTest({ op: 'window' }),
  });
  const before = await seen('before');
  log(`frames: ${JSON.stringify(before)}`);
  // The frame gaps: idle, then the same allocations with no engine, then 4 kept windows per frame
  // (Base64's first 64 MiB, warmed first). The allocation control (task 108 fix 1): on WKWebView
  // the page's heap takes one pause of 25-35 ms about 180 frames after the warm-up's 64 MiB,
  // wherever those frames fall; with the windows, that was the k = 4 probe's one long gap, and
  // with this control first it falls here instead, and k = 4 then has none.
  for (let o = 0; o < 64 * 1024 * 1024; o += 1024 * 1024)
    await window(client, 'b64', o, 1024 * 1024);
  const idle = await frameProbe(5, 0, null);
  const held: Uint8Array[] = [];
  const alloc = await frameProbe(5, 4, () => {
    // A window's bytes and its framing, as the route's reply allocates them
    const bytes = new Uint8Array(KB64 + 64);
    bytes.fill(7);
    held.push(bytes);
    if (held.length > 8) held.shift();
    return Promise.resolve();
  });
  const k4 = await frameProbe(5, 4, () =>
    window(client, 'b64', randomOffset(64 * 1024 * 1024 - KB64))
  );
  const after = await seen('after');
  const brief = (s: FrameStats): string =>
    `${s.frames} (max ${s.max} ms${s.stalled ? ', stalled' : ''}, long ${JSON.stringify(s.long)})`;
  log(
    `frames: idle ${brief(idle)}, allocations ${brief(alloc)}, k = 4 ${brief(k4)}; ` +
      JSON.stringify(after)
  );
  m.frames = { idle, alloc, k4, seen: [before, after] };
  // Against the worse control: the windows may cost the page nothing the page's own allocations
  // don't
  const control = {
    max: Math.max(idle.max, alloc.max),
    over34: Math.max(idle.over34, alloc.over34),
  };
  check(
    'no frame gaps worse than the idle and allocation controls at k = 4',
    !idle.stalled &&
      !alloc.stalled &&
      !k4.stalled &&
      k4.max <= control.max + 4 &&
      k4.over34 <= control.over34,
    m.frames
  );

  m.engineStarts = results.events.engine
    .filter(x => x.type === 'engine-started')
    .map(x => x.startMs);
  results.info = await win.__bmInfo();
  client.dispose();
}

async function main(): Promise<void> {
  try {
    await run();
  } catch (error) {
    results.error =
      error instanceof Error ? `${error.name}: ${error.message}\n${error.stack}` : String(error);
    check('the script ran to its end', false, results.error);
  }
  results.passed = results.checks.length > 0 && results.checks.every(c => c.ok);
  await win.__bmTest({ op: 'done', results });
}

void main();
