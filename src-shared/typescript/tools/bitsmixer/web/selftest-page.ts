/**
 * BitsMixer's self-test on the web (docs/en/architecture/bitsmixer/WEB.md, "The self-test"): the
 * shared script (selftest/script.ts) through the worker transport, and the web's own failures:
 *
 * - the worker terminated mid-run, and a cancel whose slice never ends (terminate(), the last
 *   resort);
 * - a trap and an abort in the engine;
 * - memory.grow failing (the memory at its 512 MB maximum);
 * - hostile messages, and a page of another protocol version;
 * - the disk cap, and in Chrome the OPFS quota (set by the runner through CDP).
 *
 * The page is built by scripts/bitsmixer/build-web-selftest.mjs into a folder of its own, never
 * into dist/. Where it runs:
 * - a browser, from scripts/bitsmixer/web-selftest.mjs's server, which takes the results
 *   (POST /log, /partial, /done) and, in Chrome, sets the file input and the quota (/control);
 * - the VS Code webview (src-vscode, only in an extension development host with
 *   BINEYE_BM_SELFTEST set): the worker is a blob: worker and the results go to the extension.
 *
 * The input (?input=): "file", a disk File set on the page's file input (Chrome through CDP), or
 * "opfs", written into OPFS by the worker (browsers that can't be given a file without a person).
 */
import { BmClient } from '../client/client';
import { BmError } from '../client/errors';
import type { BmFileRef, BmGraph, BmInputValue, BmNode } from '../client/types';
import {
  equal,
  INPUT_SIZE,
  iv,
  KB64,
  round,
  runSelftest,
  sleep,
  timed,
  type Json,
  type Results,
  type Selftest,
  type SelftestHost,
} from '../selftest/script';
import { BM_WORKER_PROTOCOL } from './protocol';
import { WorkerTransport, type WorkerTransportOptions } from './transport';

/** What the page that hosts this script says (the VS Code webview sets it; else the URL's query) */
interface PageConfig {
  /** Where engine-worker.js, bm-engine.mjs and bm-engine.wasm are */
  base?: string;
  /** file: a File on the page's input; opfs: generated into OPFS by the worker; extension: the
   * VS Code extension reads the file, and the page copies it into OPFS */
  input?: 'file' | 'opfs' | 'extension';
  /** VS Code: the worker's code, the glue and the .wasm come as blob: URLs and bytes */
  vscode?: boolean;
  run?: string;
}

interface VsCodeApi {
  postMessage(m: unknown): void;
}

const query = new URLSearchParams(location.search);
const cfg: PageConfig = {
  input: (query.get('input') as PageConfig['input']) ?? 'file',
  run: query.get('run') ?? '',
  ...((globalThis as { __bmSelftestConfig?: PageConfig }).__bmSelftestConfig ?? {}),
};
const base = cfg.base ?? new URL('./', location.href).href;
const CANCEL_DEADLINE_MS = 1000;
const INPUT_NAME = 'bm-selftest-input.b64';
const vscode: VsCodeApi | null =
  typeof (globalThis as { acquireVsCodeApi?: () => VsCodeApi }).acquireVsCodeApi === 'function'
    ? (globalThis as unknown as { acquireVsCodeApi: () => VsCodeApi }).acquireVsCodeApi()
    : null;

// ---- reporting: the runner's server, or the extension ----------------------------------------------

let sending: Promise<unknown> = Promise.resolve();

/** In order, and never failing the script */
function send(kind: 'log' | 'partial' | 'done', body: unknown): Promise<unknown> {
  const text = JSON.stringify(body);
  sending = sending.then(async () => {
    try {
      if (vscode) vscode.postMessage({ bmSelftest: kind, body });
      else await fetch(`/${kind}`, { method: 'POST', body: text });
    } catch {
      // the runner reads the console too
    }
  });
  return sending;
}

/** The runner's own controls (Chrome through CDP): null when there's none */
async function control(op: string, args: Json = {}): Promise<Json | null> {
  if (vscode) return null;
  try {
    const r = await fetch(`/control`, { method: 'POST', body: JSON.stringify({ op, ...args }) });
    return r.ok ? ((await r.json()) as Json) : null;
  } catch {
    return null;
  }
}

// ---- the worker -----------------------------------------------------------------------------------

/** The worker's parts: URLs on the web; blob: URLs and bytes in VS Code (14.5.3) */
async function parts(): Promise<Pick<WorkerTransportOptions, 'createWorker' | 'glue' | 'wasm'>> {
  const url = (p: string): string => new URL(p, base).href;
  const wasm = await (await fetch(url('bm-engine.wasm'))).arrayBuffer();
  if (!cfg.vscode) {
    return {
      createWorker: () => new Worker(url('engine-worker.js'), { type: 'module' }),
      glue: url('bm-engine.mjs'),
      wasm,
    };
  }
  // A webview's worker can't come from its resource origin: fetched, then made a blob: URL; the
  // glue the same, for the worker's import
  const blobOf = async (p: string): Promise<string> =>
    URL.createObjectURL(
      new Blob([await (await fetch(url(p))).text()], { type: 'text/javascript' })
    );
  const worker = await blobOf('engine-worker.js');
  const glue = await blobOf('bm-engine.mjs');
  return { createWorker: () => new Worker(worker, { type: 'module' }), glue, wasm };
}

let workerParts: Awaited<ReturnType<typeof parts>>;
let transport: WorkerTransport;
const extraTransports: WorkerTransport[] = [];

function makeTransport(o: Partial<WorkerTransportOptions> = {}): WorkerTransport {
  return new WorkerTransport({
    ...workerParts,
    test: true,
    cancelDeadlineMs: CANCEL_DEADLINE_MS,
    ...o,
  });
}

// ---- the input ------------------------------------------------------------------------------------

async function waitForFileInput(ms: number): Promise<File | null> {
  const input = document.getElementById('input') as HTMLInputElement | null;
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    if (input?.files?.length) return input.files[0];
    await sleep(100);
  }
  return null;
}

/**
 * VS Code's route (WEB.md, "VS Code's files"): the extension reads the file, 4 MiB a message, 4 in
 * flight, and the page writes each piece into OPFS in order. Neither holds the whole file; the
 * worker then reads the OPFS copy through a sync access handle.
 */
async function copyFromExtension(): Promise<{ handle: FileSystemFileHandle; info: Json }> {
  const vs = vscode as VsCodeApi;
  const waiting = new Map<number, (m: Json) => void>();
  let nextId = 1;
  globalThis.addEventListener('message', (ev: MessageEvent) => {
    const m = ev.data as Json | null;
    const id = Number(m?.id);
    if (m && typeof m.bmFile === 'string' && waiting.has(id)) {
      const resolve = waiting.get(id) as (m: Json) => void;
      waiting.delete(id);
      resolve(m);
    }
  });
  const ask = (msg: Json): Promise<Json> =>
    new Promise(resolve => {
      const id = nextId++;
      waiting.set(id, resolve);
      vs.postMessage({ ...msg, id });
    });
  const t0 = performance.now();
  const open = await ask({ bmSelftest: 'file-open' });
  if (open.bmFile !== 'open')
    throw new Error(`the extension could not open the file: ${JSON.stringify(open)}`);
  const size = Number(open.size);
  const dir = await navigator.storage.getDirectory();
  const handle = await dir.getFileHandle(INPUT_NAME, { create: true });
  const writable = await (
    handle as unknown as {
      createWritable(): Promise<{
        write(o: { type: 'write'; position: number; data: Uint8Array }): Promise<void>;
        close(): Promise<void>;
      }>;
    }
  ).createWritable();
  const PIECE = 4 << 20;
  const IN_FLIGHT = 4;
  const inFlight = new Map<number, Promise<Json>>();
  let asked = 0;
  const fill = (): void => {
    while (inFlight.size < IN_FLIGHT && asked < size) {
      inFlight.set(asked, ask({ bmSelftest: 'file-read', offset: asked, length: PIECE }));
      asked += PIECE;
    }
  };
  fill();
  let writeMs = 0;
  for (let at = 0; at < size; at += PIECE) {
    const m = await (inFlight.get(at) as Promise<Json>);
    inFlight.delete(at);
    fill();
    if (m.bmFile !== 'data') throw new Error(`a piece did not come: ${JSON.stringify(m)}`);
    const w0 = performance.now();
    await writable.write({ type: 'write', position: at, data: m.bytes as Uint8Array });
    writeMs += performance.now() - w0;
  }
  await writable.close();
  const ms = performance.now() - t0;
  return {
    handle,
    info: {
      how: 'VS Code: the extension reads the file, the page copies it into OPFS (sync access handle)',
      size,
      copyMs: round(ms),
      mbPerS: round(size / 1e6 / (ms / 1000)),
      writeMs: round(writeMs),
    },
  };
}

async function openInput(t: Selftest): Promise<BmFileRef> {
  await checkFirstEdit(t);
  const client = t.client;
  let ref: BmFileRef;
  if (cfg.input === 'extension') {
    const copy = await copyFromExtension();
    t.measures.input = copy.info;
    t.measures.generateMs = copy.info.copyMs;
    ref = await client.openFile(copy.handle);
  } else if (cfg.input === 'opfs') {
    // Written into OPFS by the engine's own generator, then given as an OPFS file handle
    const g = await timed(() => transport.test('generate', { name: INPUT_NAME, size: INPUT_SIZE }));
    t.measures.generateMs = round(g.ms);
    t.measures.input = { how: 'OPFS, sync access handle', ...g.value };
    const dir = await navigator.storage.getDirectory();
    ref = await client.openFile(await dir.getFileHandle(INPUT_NAME));
  } else {
    await send('log', { line: 'waiting for the file input (the runner sets it)' });
    await control('file');
    const file = await waitForFileInput(120000);
    if (!file) throw new Error('no file was set on the file input in 120 s');
    t.measures.input = {
      how: 'a disk File (file input), FileReaderSync',
      name: file.name,
      size: file.size,
    };
    ref = await client.openFile(file);
  }
  // The web has no paths: a path is refused, so a sheet can't name a file the user didn't give
  const refused = await client.openFile('/etc/passwd').catch((e: unknown) => e);
  t.check(
    'a path is refused: the worker reads only files the user gave',
    refused instanceof BmError && refused.code === 'unavailable',
    String(refused)
  );
  return ref;
}

/**
 * The input again, for a worker of its own. An OPFS file is given as a File (getFile()): the main
 * worker holds its sync access handle, and those are exclusive.
 */
async function inputSource(): Promise<File> {
  if (cfg.input !== 'file')
    return (await (await navigator.storage.getDirectory()).getFileHandle(INPUT_NAME)).getFile();
  const input = document.getElementById('input') as HTMLInputElement;
  return (input.files as FileList)[0];
}

function chain(file: string, ivByte = 0): BmGraph {
  return {
    nodes: {
      in: { type: 'input', value: { file } },
      b64: { type: 'op', op: 'encode.base64.decode' },
      aes: {
        type: 'op',
        op: 'cipher.aes.decrypt',
        params: { key: { hex: '2b'.repeat(16) }, iv: { hex: iv(ivByte) }, padding: 'none' },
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

async function slices(tr: WorkerTransport): Promise<Json> {
  return tr.command({ cmd: 'slices' });
}

async function checkFirstEdit(t: Selftest): Promise<void> {
  t.step('first graph edit');
  // Run before the main worker exercises any op. Workers can share compiled code.
  const client = new BmClient(makeTransport());
  try {
    const empty = await client.load({ nodes: {} });
    const { ms, value } = await timed(() =>
      client.edit({ addNode: { id: 'parse', type: 'op', op: 'parse.media.parse' } })
    );
    // Leave room for scheduling and transport, while catching the old cold registry compile.
    const limit = 150;
    t.check(
      'the first op edit takes under 150 ms after worker startup',
      value > empty && ms < limit,
      {
        ms: round(ms),
        limit,
      }
    );
  } finally {
    client.dispose();
  }
}

/** 5,335 CBR MPEG-1 Layer III frames at 192 kb/s, with ID3v2.3 and ID3v1 and no Xing/VBRI. */
function readCacheMp3(): Blob {
  const bytes = new Uint8Array(3_340_288);
  // A 450-byte ID3v2.3 tag, including the header and padding.
  bytes.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 3, 56]);
  const frameHeader = [0xff, 0xfb, 0xb0, 0];
  const end = bytes.length - 128;
  for (let at = 450; at < end; at += 626) bytes.set(frameHeader, at);
  bytes.set([0x54, 0x41, 0x47], end);
  return new Blob([bytes], { type: 'audio/mpeg' });
}

async function checkReadCache(t: Selftest): Promise<void> {
  t.step('small file reads');
  const tr = makeTransport();
  extraTransports.push(tr);
  const client = new BmClient(tr);
  const mp3 = readCacheMp3();
  const dir = await navigator.storage.getDirectory();
  const name = `bm-selftest-reads-${crypto.randomUUID()}.bineye`;
  const entry = 'sources/test.mp3';
  const mask = '67452301efcdab890f1e2d3c4b5a6978';

  async function check(value: BmInputValue, kind: 'blob' | 'sah', maxEntries: number) {
    const before = Number(((await slices(tr)).fileReads as Json)[kind]);
    await client.load({
      nodes: {
        file: { type: 'input', value },
        parse: { type: 'op', op: 'parse.media.parse', params: { maxEntries } },
      },
      wires: [{ from: 'file.out', to: 'parse.in' }],
    });
    const result = await client.request('parse', 'formatName', 0, 3).result;
    const reads = Number(((await slices(tr)).fileReads as Json)[kind]) - before;
    // One for each 64 KiB, the first whole-chunk reads for hashes, and an extra trip to a distant
    // tag block
    const limit = Math.ceil(mp3.size / KB64) + 2 * Math.ceil(mp3.size / (1 << 20)) + 4;
    t.check(
      `Parse media on a ${kind === 'blob' ? 'Blob' : 'masked OPFS document entry'} reads no more than about once per 64 KiB`,
      new TextDecoder().decode(result.bytes) === 'mp3' && reads > 0 && reads <= limit,
      { reads, limit }
    );
  }

  try {
    const { file } = await client.openFile(mp3);
    await check({ file }, 'blob', 1_000_000);
    const handle = await dir.getFileHandle(name, { create: true });
    const doc = (await client.openFile(handle, { writable: true })).file;
    await client.docCreate('doc', doc);
    await client.docSave('doc', { manifest: '{}', add: [{ name: entry, from: { file }, mask }] });
    await client.docClose('doc');
    await client.docOpen('doc', doc, true);
    // A different limit ensures this run has its own evaluation key; both allow every frame.
    await check({ entry: { doc: 'doc', name: entry, mask } }, 'sah', 1_000_001);
    await client.docClose('doc');
    await client.closeFile(doc);
  } finally {
    client.dispose();
    await dir.removeEntry(name).catch(() => undefined);
  }
}

// ---- the web's failures ---------------------------------------------------------------------------

async function failures(t: Selftest): Promise<void> {
  const client = t.client;
  const m = t.measures;
  // The slices so far: the longest is the longest wait a message had (ENGINE.md, "Slices")
  m.slices = await slices(transport);
  m.stats = await client.stats();
  const st = m.stats as Json;
  t.check(
    "memory within the budget: the store's peak, and the WebAssembly memory at most 512 MB",
    Number(st.peak) <= Number(st.budget) && Number((m.slices as Json).memory) <= 512 * 2 ** 20,
    { peak: st.peak, budget: st.budget, memory: (m.slices as Json).memory }
  );
  // The slice rule (ENGINE.md, "Slices"): about 10 ms. Over it are reads of a File
  // (FileReaderSync) and the worker's garbage collection, not the engine's work
  const sl = m.slices as Json;
  t.check(
    'slices of about 10 ms: 99 % within 10 ms, none over 30 ms (ENGINE.md, "Slices")',
    Number(sl.p99) <= 10 && Number(sl.maxMs) <= 30,
    sl
  );

  await checkReadCache(t);

  t.step('terminate');
  // The worker terminated mid-run: the pending request ends, the next one starts a new worker
  {
    await client.edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(30) } } });
    const pid0 = transport.pid;
    const r = client.request('rev', undefined, 0, KB64, { priority: 5 });
    await sleep(300);
    const t0 = performance.now();
    transport.kill();
    const e = await r.result.catch((x: unknown) => x);
    const endMs = performance.now() - t0;
    t.check(
      'a worker terminated mid-run ends the pending request with engine-gone (killed)',
      e instanceof BmError && e.code === 'engine-gone' && e.reason === 'killed',
      String(e)
    );
    await client
      .edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(0) } } })
      .catch(() => 0);
    const next = await t.nextRequest();
    const pid1 = transport.pid;
    t.check(
      'the next request starts a new worker, with the file and the graph again, and the same bytes',
      pid1 !== pid0 && next.ok,
      { pid0, pid1, hello: transport.lastHello }
    );
    m.terminate = {
      pendingEndedMs: round(endMs),
      nextRequestMs: next.ms,
      hello: transport.lastHello,
    };
  }

  t.step('cancel by terminate');
  // A slice that never yields: the cancel can't get in, and terminate() after the deadline does
  {
    await client.edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(31) } } });
    await transport.test('stall', { ms: 5000 });
    const r = client.request('rev', undefined, 0, KB64, { priority: 5 });
    await sleep(100);
    const t0 = performance.now();
    r.cancel();
    client.enforceCancels();
    const e = await r.result.catch((x: unknown) => x);
    const ms = performance.now() - t0;
    await client
      .edit({ setParam: { node: 'aes', param: 'iv', value: { hex: iv(0) } } })
      .catch(() => 0);
    const next = await t.nextRequest();
    t.check(
      `a cancel that a slice holds up ends by terminate() after ${CANCEL_DEADLINE_MS} ms, and the next request works`,
      e instanceof BmError &&
        (e.code === 'engine-gone' || e.code === 'cancelled') &&
        ms < CANCEL_DEADLINE_MS + 500 &&
        next.ok,
      { error: String(e), ms: round(ms) }
    );
    m.cancelByTerminate = { ms: round(ms), deadlineMs: CANCEL_DEADLINE_MS, nextRequestMs: next.ms };
  }

  for (const kind of ['trap', 'abort'] as const) {
    t.step(kind);
    // A trap or an abort: the worker says so and ends, the page doesn't
    const gones = t.events('engine-gone').length;
    const t0 = performance.now();
    const r = await transport.test(kind);
    const seenMs = performance.now() - t0;
    while (t.events('engine-gone').length === gones && performance.now() - t0 < 10000)
      await sleep(5);
    const gone = t.events('engine-gone').pop();
    const next = await t.nextRequest();
    t.check(
      `${kind === 'trap' ? 'a trap' : 'an abort'}: the worker goes (crash), and the next request works`,
      gone?.reason === 'crash' && next.ok,
      { reply: r, gone }
    );
    m[kind] = { seenMs: round(seenMs), nextRequestMs: next.ms };
  }

  t.step('memory.grow fails');
  // A worker of its own: memory taken outside the budget until memory.grow fails at the 512 MB
  // maximum; a window that needs new chunks is then a node's error, and after the memory is given
  // back, the same worker answers
  {
    const tr = makeTransport();
    extraTransports.push(tr);
    const c = new BmClient(tr);
    const file = await c.openFile(await inputSource());
    await c.load(chain(file.file));
    const fill = await tr.test('fill');
    const during = await c
      .request('aes', undefined, 0, 4 << 20, { priority: 10 })
      .result.then(w => ({ ok: true, bytes: w.bytes.byteLength }))
      .catch((e: unknown) => ({ ok: false, code: (e as BmError).code, key: (e as BmError).key }));
    await tr.test('release');
    const pid = tr.pid;
    // A node's error stays its own until its limits change (ENGINE.md, "Bypass and limits"):
    // as a user's retry would, raise maxInput (not in the key) on the nodes that ran
    for (const node of ['b64', 'aes'])
      await c.edit({ setLimits: { node, limits: { maxInput: 2 ** 40 } } });
    const after = await c.request('aes', undefined, 0, KB64, { priority: 10 }).result;
    t.check(
      "a failed memory.grow is the node's LimitError, and the same worker answers after",
      during.ok === false &&
        'key' in during &&
        String(during.key).startsWith('engine.errors.') &&
        tr.pid === pid &&
        equal(after.bytes, t.firstPreview),
      { fill, during }
    );
    m.memoryGrow = { fill, during };
    c.dispose();
  }

  t.step("an op's own memory");
  // A worker of its own, its store filled with finished values: XZ's default preset wants 94 MB and
  // this scrypt 128 MiB in one piece, outside the store. The kept values make room for them; a
  // preset that the 512 MB can't hold at all is refused, and drops none of them
  {
    const tr = makeTransport();
    extraTransports.push(tr);
    const c = new BmClient(tr);
    const hex = (b: Uint8Array): string =>
      [...b].map(v => v.toString(16).padStart(2, '0')).join('');
    const bytes = (text: string): { hex: string } => ({ hex: hex(new TextEncoder().encode(text)) });
    const line = new TextEncoder().encode('QUJDREVGR0hJSktMTU5PUFFSU1RVVldY');
    const block = new Uint8Array(8 << 20).map((_, i) => line[i % line.length]);
    const kept = [40, 41].map(n => new Blob(new Array<BlobPart>(n).fill(block)));
    const files: { file: string }[] = [];
    for (const blob of kept) files.push(await c.openFile(blob));
    const op = (id: string, params: Json = {}): Json => ({
      type: 'op',
      op: id,
      opVersion: 1,
      params,
    });
    const graph = {
      nodes: {
        f0: { type: 'input', value: { file: files[0].file } },
        f1: { type: 'input', value: { file: files[1].file } },
        kept0: op('encode.base64.decode'),
        kept1: op('encode.base64.decode'),
        text: { type: 'input', value: bytes('an op and its memory') },
        xz: op('compress.xz.compress'),
        back: op('compress.xz.decompress'),
        password: { type: 'input', value: bytes('password') },
        scrypt: op('kdf.scrypt.derive', { n: 131072, r: 8, p: 1, length: 32, salt: bytes('NaCl') }),
        xz9: op('compress.xz.compress', { preset: 9 }),
      },
      wires: [
        { from: 'f0.out', to: 'kept0.in' },
        { from: 'f1.out', to: 'kept1.in' },
        { from: 'text.out', to: 'xz.in' },
        { from: 'xz.out', to: 'back.in' },
        { from: 'password.out', to: 'scrypt.in' },
        { from: 'text.out', to: 'xz9.in' },
      ],
    };
    await c.load(graph as unknown as Parameters<typeof c.load>[0]);
    const ask = (
      node: string,
      at = 0
    ): Promise<{ size?: number | null; hex?: string; key?: string }> =>
      c
        .request(node, undefined, at, KB64, { priority: 10 })
        .result.then(w => ({ size: w.size, hex: hex(new Uint8Array(w.bytes).slice(0, 32)) }))
        .catch((e: unknown) => ({ key: (e as BmError).key ?? String(e) }));
    const fill = async (): Promise<number> => {
      for (const [i, blob] of kept.entries()) await ask(`kept${i}`, (blob.size / 4) * 3 - KB64);
      return Number((await c.stats()).used);
    };
    const full = await fill();
    const back = await ask('back');
    const afterXz = Number((await c.stats()).used);
    const scrypt = await ask('scrypt');
    const before9 = Number((await c.stats()).used);
    const xz9 = await ask('xz9');
    const after9 = Number((await c.stats()).used);
    const keptStill = await ask('kept0');
    const seen = { full, afterXz, back, scrypt, before9, xz9, after9, keptStill };
    t.check(
      "kept results make room for an op's own memory, and what can't fit at all is refused with them in place",
      full > 400 * 2 ** 20 &&
        back.hex === bytes('an op and its memory').hex &&
        // hashlib.scrypt in Python
        scrypt.hex === 'c2071233af7bbe61585462b1f1e38324299497e9114e275b595b925b38323267' &&
        xz9.key === 'compress.xz.compress.errors.memoryNeed' &&
        before9 > 100 * 2 ** 20 &&
        after9 >= before9 &&
        keptStill.hex === bytes('ABCDEFGHIJKLMNOPQRSTUVWXABCDEFGH').hex,
      seen
    );
    m.opMemory = seen;
    c.dispose();
  }

  t.step('a large picture again and again');
  // A lossless WebP of 50 megapixels wants 191 MiB in one block. The small results made while it's
  // held stay when it goes, and the next one finds such a piece again
  {
    const tr = makeTransport();
    extraTransports.push(tr);
    const c = new BmClient(tr);
    // No transforms, and five codes of one symbol: all of its pixels are 0
    const picture = async (width: number, height: number): Promise<BmInputValue> => {
      const webp = new Uint8Array(28);
      const view = new DataView(webp.buffer);
      webp.set(new TextEncoder().encode('RIFF....WEBPVP8L'));
      view.setUint32(4, webp.length - 8, true);
      view.setUint32(16, 8, true);
      webp[20] = 0x2f;
      view.setUint32(21, (width - 1) | ((height - 1) << 14), true);
      webp.set([0x88, 0x88, 0x08], 25);
      return { file: (await c.openFile(new Blob([webp]))).file };
    };
    const op = (id: string): BmNode => ({ type: 'op', op: id, opVersion: 1, params: {} });
    const small = Array.from({ length: 10 }, (_, i) => i);
    // None of a run is kept for the next: the picture is a row shorter, the small values are others
    const inputs = async (run: number): Promise<Record<string, BmInputValue>> => ({
      file: await picture(8660, 5774 - run),
      ...Object.fromEntries(small.map(i => [`text${i}`, { hex: `0${run}0${i}` }])),
    });
    const first = Object.entries(await inputs(0));
    await c.load({
      nodes: {
        ...Object.fromEntries(first.map(([id, value]) => [id, { type: 'input', value }])),
        ...Object.fromEntries(small.map(i => [`small${i}`, op('encode.base64.encode')])),
        picture: op('image.file.decode'),
        shown: op('image.view.fit'),
      },
      wires: [
        { from: 'file.out', to: 'picture.in' },
        { from: 'picture.image', to: 'shown.in' },
        ...small.map(i => ({ from: `text${i}.out`, to: `small${i}.in` })),
      ],
    });
    const seen: unknown[] = [];
    for (let run = 0; run < 5; run++) {
      if (run)
        for (const [node, value] of Object.entries(await inputs(run)))
          await c.edit({ setInput: { node, value } });
      const t0 = performance.now();
      // What a node shows of it: the picture made smaller, and the head of its own output
      for (const node of ['shown', 'picture', ...small.map(i => `small${i}`)])
        await c
          .request(node, undefined, 0, KB64, { priority: 10 })
          .result.catch((e: unknown) => seen.push(String((e as BmError).key ?? e)));
      seen.push(round(performance.now() - t0));
    }
    t.check(
      'a picture that takes most of the memory is read again and again, by the same worker',
      seen.every(ms => typeof ms === 'number') && tr.pid === 1,
      { seen, heap: (await slices(tr)).heap }
    );
    m.largePicture = seen;
    c.dispose();
  }

  t.step('hostile messages');
  // Each gets an error reply, or none when it has no usable id; the same worker answers after
  {
    const pid = transport.pid;
    const blob = new Blob(['x']);
    const rq = (o: Json): Json => ({
      t: 'request',
      id: 0,
      node: 'aes',
      offset: 0,
      length: 10,
      ...o,
    });
    const withId: Json[] = [
      rq({ offset: -1 }),
      rq({ offset: 2 ** 60 }),
      rq({ offset: 1.5 }),
      rq({ length: 0 }),
      rq({ length: 5 << 20 }),
      rq({ offset: 2 ** 53 - 5 }),
      rq({ node: 5 }),
      rq({ node: '' }),
      rq({ port: 7 }),
      rq({ priority: 'x' }),
      rq({ pin: 'yes' }),
      { t: 'command', id: 0, cmd: 'load' },
      { t: 'command', id: 0, cmd: { cmd: 7 } },
      { t: 'command', id: 0, cmd: { cmd: 'nope' } },
      {
        t: 'command',
        id: 0,
        cmd: { cmd: 'load', graph: { nodes: { a: { type: 'op', op: 'x', params: { k: [1] } } } } },
      },
      {
        t: 'command',
        id: 0,
        cmd: { cmd: 'edit', edit: { connect: { from: 'rev.out', to: 'b64.in' } } },
      },
      { t: 'command', id: 0, cmd: { cmd: 'load', graph: 'not a graph' } },
      { t: 'file', id: 0, file: '../etc/passwd', source: blob },
      { t: 'file', id: 0, file: 'f9', source: 'C:\\Windows\\win.ini' },
      {
        t: 'hello',
        id: 0,
        protocol: BM_WORKER_PROTOCOL,
        budget: 1 << 20,
        spillLimit: 0,
        glue: 'x',
        wasm: new ArrayBuffer(8),
      },
      { t: 'test', id: 0, test: 'nope' },
      { t: 'cancel', id: 0, rid: -1 },
      { t: 'nope', id: 0 },
    ];
    const noId: unknown[] = [
      'a string',
      12345,
      null,
      [1, 2],
      { t: 'request', node: 'aes', offset: 0, length: 10 },
      { t: 'request', id: 2 ** 53 + 2, node: 'aes', offset: 0, length: 10 },
    ];
    let next = 900000;
    const replies: (Json | null)[] = [];
    for (const msg of withId) replies.push(await transport.raw({ ...msg, id: next++ }));
    const silent: (Json | null)[] = [];
    for (const msg of noId) silent.push(await transport.raw(msg, 300));
    const after = await t.window('aes', 0);
    t.check(
      `${withId.length + noId.length} hostile messages: each refused (or, with no id, dropped), the same worker answers after them`,
      replies.every(r => r !== null && r.ok === false) &&
        silent.every(r => r === null) &&
        transport.pid === pid &&
        equal(after.bytes, t.firstPreview),
      replies
    );
  }

  t.step('protocol');
  // A page of another protocol version: the worker refuses it and ends
  {
    const w = workerParts.createWorker();
    const wasm = (workerParts.wasm as ArrayBuffer).slice(0);
    const t0 = performance.now();
    const reply = await new Promise<Json | null>(resolve => {
      const timer = setTimeout(() => resolve(null), 10000);
      w.onmessage = ev => {
        clearTimeout(timer);
        resolve((ev.data as { reply?: Json }).reply ?? null);
      };
      w.postMessage({
        t: 'hello',
        id: 1,
        protocol: BM_WORKER_PROTOCOL + 1,
        budget: 64 << 20,
        spillLimit: 1 << 30,
        glue: workerParts.glue,
        wasm,
      });
    });
    const ms = performance.now() - t0;
    // It ended: another message gets no answer
    const after = await new Promise<unknown>(resolve => {
      const timer = setTimeout(() => resolve(null), 500);
      w.onmessage = ev => {
        clearTimeout(timer);
        resolve(ev.data);
      };
      w.postMessage({ t: 'command', id: 2, cmd: { cmd: 'stats' } });
    });
    w.terminate();
    const err = (reply?.error ?? {}) as Json;
    t.check(
      'a worker refuses a page of another protocol version, and ends',
      reply?.ok === false && err.code === 'protocol' && after === null,
      { reply, ms: round(ms) }
    );
  }

  t.step('disk cap');
  // A worker of its own with a small budget and a small disk cap: the full run reaches the cap,
  // which is the node's LimitError, and the spill never passes it (Safari grows its quota
  // without limit, so the cap is the engine's own)
  {
    const cap = 256 << 20;
    const tr = makeTransport({ budget: 32 << 20, spillLimit: cap });
    extraTransports.push(tr);
    const c = new BmClient(tr);
    const file = await c.openFile(await inputSource());
    await c.load(chain(file.file, 40));
    const t0 = performance.now();
    const r = await c
      .request('rev', undefined, 0, KB64, { priority: 5 })
      .result.then(() => ({ ok: true }) as Json)
      .catch(
        (e: unknown) => ({ ok: false, code: (e as BmError).code, key: (e as BmError).key }) as Json
      );
    const ms = performance.now() - t0;
    const s = await c.stats();
    const after = await c.request('in', undefined, 0, KB64).result;
    t.check(
      "the disk cap: a full run past it is the node's LimitError, the spill stays under it, and the worker answers after",
      r.ok === false &&
        String(r.key).startsWith('engine.errors.limit') &&
        Number(s.spillFileBytes) <= cap &&
        after.bytes.byteLength === KB64,
      { r, ms: round(ms), stats: s }
    );
    m.diskCap = { cap, result: r, ms: round(ms), spillFileBytes: s.spillFileBytes };
    c.dispose();
  }

  t.step('quota');
  // The browser's own quota (Chrome: the runner lowers it through CDP): a spill write that fails
  // is the node's LimitError, and the worker answers after
  {
    const usage = (await navigator.storage.estimate()).usage ?? 0;
    const q = await control('quota', { extra: 256 << 20, usage });
    if (!q || q.ok !== true) {
      m.quota = { skipped: 'the runner sets no quota here (only Chrome, through CDP)' };
      t.log('quota: skipped (no runner control)');
    } else {
      const tr = makeTransport({ budget: 32 << 20, spillLimit: 64 * 2 ** 30 });
      extraTransports.push(tr);
      const c = new BmClient(tr);
      const file = await c.openFile(await inputSource());
      await c.load(chain(file.file, 41));
      const t0 = performance.now();
      const r = await c
        .request('rev', undefined, 0, KB64, { priority: 5 })
        .result.then(() => ({ ok: true }) as Json)
        .catch(
          (e: unknown) =>
            ({ ok: false, code: (e as BmError).code, key: (e as BmError).key }) as Json
        );
      const ms = performance.now() - t0;
      const after = await c.request('in', undefined, 0, KB64).result;
      await control('quota', { reset: true });
      t.check(
        "the OPFS quota reached: the node's LimitError, and the worker answers after",
        r.ok === false &&
          String(r.key).startsWith('engine.errors.') &&
          after.bytes.byteLength === KB64,
        { r, ms: round(ms), quota: q }
      );
      m.quota = { result: r, ms: round(ms), set: q };
      c.dispose();
    }
  }

  m.slicesEnd = await slices(transport);
}

// ---- OPFS after the run ---------------------------------------------------------------------------

/** The page's own cleanup: the input it wrote, and any folder whose worker is gone */
async function cleanOpfs(): Promise<Json> {
  const dir = await navigator.storage.getDirectory();
  // The workers' byes remove their folders and release their locks asynchronously: up to 5 s
  let alive = new Set<string>();
  for (let k = 0; k < 50; k++) {
    const q = await navigator.locks.query();
    alive = new Set(
      [...(q.held ?? []), ...(q.pending ?? [])]
        .map(l => l.name ?? '')
        .filter(n => n.startsWith('bm-spill-'))
    );
    if (alive.size === 0) break;
    await sleep(100);
  }
  const removed: string[] = [];
  const left: string[] = [];
  for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) {
    const ours = name === INPUT_NAME || name.startsWith('bm-spill-');
    if (!ours || alive.has(name)) {
      left.push(name);
      continue;
    }
    // A terminated worker's handles may stay locked a little (Chrome: about 2 s)
    for (let k = 0; k < 40; k++) {
      try {
        await dir.removeEntry(name, { recursive: true });
        removed.push(name);
        break;
      } catch {
        await sleep(100);
      }
    }
  }
  const after: string[] = [];
  for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys())
    after.push(name);
  const est = await navigator.storage.estimate();
  return { removed, left, after, usage: est.usage };
}

// ---- the host -------------------------------------------------------------------------------------

const web: SelftestHost = {
  name: 'web',
  info: () =>
    Promise.resolve({
      pid: transport?.pid ?? 0,
      hello: transport?.lastHello ?? {},
      input: cfg.input,
      run: cfg.run,
      vscode: !!cfg.vscode,
      crossOriginIsolated: self.crossOriginIsolated,
      protocol: BM_WORKER_PROTOCOL,
    }),
  log: line => void send('log', { line }),
  makeClient: async () => {
    workerParts = await parts();
    transport = makeTransport();
    return new BmClient(transport);
  },
  openInput,
  failures,
  partial: async results => void (await send('partial', results)),
  done: async (results: Results) => {
    // A script that stopped early left its transports up: their workers end now
    transport?.dispose();
    for (const tr of extraTransports) tr.dispose();
    try {
      results.measures.opfs = await cleanOpfs();
      const o = results.measures.opfs as Json;
      results.checks.push({
        name: 'OPFS is clean after the run: no spill folder, no input left',
        ok: (o.after as string[]).every(n => n !== INPUT_NAME && !n.startsWith('bm-spill-')),
        detail: o,
      });
      results.passed = results.checks.every(c => c.ok);
    } catch (error) {
      results.measures.opfs = { error: String(error) };
    }
    await send('done', results);
  },
  stallFrames: query.get('stall') === 'frames',
};

void runSelftest(web).then(r => {
  document.title = r.passed ? 'bm-selftest: passed' : 'bm-selftest: FAILED';
});
