/**
 * BitsMixer's engine worker (docs/en/architecture/bitsmixer/WEB.md): it holds the engine, the same
 * C++ as the desktop's compiled to WebAssembly (src-shared/cpp/bitsmixer/web/worker_main.cpp), and
 * answers the page's messages (web/protocol.ts).
 *
 * - One thread, no pthreads (bitsmixer.md 14.5.3): the engine runs in slices of one chunk, pumped
 *   from this worker's event loop for about 8 ms at a time, so a window request or a cancel waits
 *   at most a slice (ENGINE.md, "Slices").
 * - Before the engine starts: the stale OPFS folders are swept, and this launch's folder, its
 *   navigator.locks lock and its spill file are made (the engine can't do these: they're
 *   asynchronous). The engine's files are handles in a table here (Module.bmIO), read by
 *   platform_web.cpp.
 * - A trap or an abort in the engine ends this worker: it says so ('fatal') and closes, and the
 *   page starts a new one. Its C++ state can't be trusted after an unwound stack.
 *
 * Built as one file (the VS Code webview makes it a blob: worker, which can't import).
 */
import {
  BM_WORKER_PROTOCOL,
  checkToWorker,
  errorReply,
  fileStamp,
  idOf,
  type FromWorker,
  type Json,
  type ToWorker,
} from './protocol';

// ---- the engine's module (the Emscripten glue's exports) -----------------------------------------

interface EngineModule {
  HEAPU8: Uint8Array;
  UTF8ToString(p: number): string;
  stringToNewUTF8(s: string): number;
  _malloc(n: number): number;
  _free(p: number): void;
  _bm_init(config: number): number;
  _bm_shutdown(): void;
  _bm_command(json: number): number;
  _bm_request(rid: number, json: number): number;
  _bm_write(rid: number, json: number): number;
  _bm_secrets(rid: number, json: number): number;
  _bm_cancel(rid: number): number;
  _bm_take(): number;
  _bm_window_ptr(): number;
  _bm_window_copy(rid: number): number;
  _bm_last(): number;
  _bm_pump(chunks: number): number;
  _bm_busy(): number;
  _bm_status(): number;
  _bm_heap(): number;
  /** `access`: 0 read-only, 1 writable, 2 a save target (writable, and a save's to write) */
  _bm_add_file(id: number, handle: number, size: number, stamp: number, access: number): number;
  _bm_test_trap(): void;
  _bm_test_abort(): void;
  _bm_test_fill(): number;
  _bm_test_release(): void;
  _bm_test_stall(ms: number): void;
  _bm_test_generate(dst: number, offset: number, n: number): void;
}

type CreateEngine = (args: Json) => Promise<EngineModule>;

// ---- worker-only APIs the app's TypeScript library (DOM) doesn't declare --------------------------

interface FileSystemSyncAccessHandle {
  read(buffer: Uint8Array, options?: { at?: number }): number;
  write(buffer: Uint8Array, options?: { at?: number }): number;
  truncate(size: number): void;
  getSize(): number;
  flush(): void;
  close(): void;
}

declare const FileReaderSync: new () => { readAsArrayBuffer(blob: Blob): ArrayBuffer };

function syncHandle(f: FileSystemFileHandle): Promise<FileSystemSyncAccessHandle> {
  return (
    f as unknown as { createSyncAccessHandle(): Promise<FileSystemSyncAccessHandle> }
  ).createSyncAccessHandle();
}

// ---- the file table platform_web.cpp reads (Module.bmIO) ----------------------------------------

type Entry =
  | { kind: 'blob'; blob: Blob }
  | { kind: 'sah'; sah: FileSystemSyncAccessHandle; spill: boolean };

const io = {
  handles: new Map<number, Entry>(),
  byPath: new Map<string, number>(),
  next: 1,
  lockedFolder: '',
  lastError: '',
  writeFailures: 0,
  fileReads: { blob: 0, sah: 0 },

  add(e: Entry): number {
    const h = this.next++;
    this.handles.set(h, e);
    return h;
  },

  read(h: number, off: number, heap: Uint8Array, dst: number, n: number): number {
    const e = this.handles.get(h);
    if (!e) return -1;
    if (testHooks) this.fileReads[e.kind]++;
    try {
      if (e.kind === 'blob') {
        const ab = new FileReaderSync().readAsArrayBuffer(e.blob.slice(off, off + n));
        heap.set(new Uint8Array(ab), dst);
        return ab.byteLength;
      }
      return e.sah.read(heap.subarray(dst, dst + n), { at: off });
    } catch (error) {
      this.lastError = describe(error);
      return -1;
    }
  },

  write(h: number, off: number, heap: Uint8Array, src: number, n: number): number {
    const e = this.handles.get(h);
    if (!e || e.kind !== 'sah') return 0;
    try {
      // Chrome throws QuotaExceededError at the quota; Firefox writes short
      if (e.sah.write(heap.subarray(src, src + n), { at: off }) === n) return 1;
      this.lastError = 'a short write (the storage quota?)';
    } catch (error) {
      this.lastError = describe(error);
    }
    this.writeFailures++;
    return 0;
  },

  /** The handle's length now (a document's container grows as it's saved) */
  length(h: number): number {
    const e = this.handles.get(h);
    if (!e) return 0;
    try {
      return e.kind === 'blob' ? e.blob.size : e.sah.getSize();
    } catch (error) {
      this.lastError = describe(error);
      return 0;
    }
  },

  truncate(h: number, size: number): number {
    const e = this.handles.get(h);
    if (!e || e.kind !== 'sah') return 0;
    try {
      e.sah.truncate(size);
      return 1;
    } catch (error) {
      this.lastError = describe(error);
      return 0;
    }
  },

  flush(h: number): number {
    const e = this.handles.get(h);
    if (!e || e.kind !== 'sah') return 0;
    try {
      e.sah.flush();
      return 1;
    } catch (error) {
      this.lastError = describe(error);
      return 0;
    }
  },

  close(h: number): void {
    const e = this.handles.get(h);
    if (!e) return;
    try {
      if (e.kind === 'sah' && e.spill) {
        // OPFS has no delete-on-close: truncating gives the space back at once
        e.sah.truncate(0);
        e.sah.flush();
        return; // stays, closed and removed with the folder
      }
      if (e.kind === 'sah') e.sah.close();
    } catch (error) {
      this.lastError = describe(error);
    }
    this.handles.delete(h);
  },

  holdsLock(path: string): boolean {
    return this.lockedFolder !== '' && path === `${this.lockedFolder}/lock`;
  },
};

// ---- state ------------------------------------------------------------------------------------

const PREFIX = 'bm-spill-';
let mod: EngineModule | null = null;
let root: FileSystemDirectoryHandle | null = null;
let folderName = '';
let spillHandle: FileSystemSyncAccessHandle | null = null;
let releaseLock: (() => void) | null = null;
let testHooks = false;
let ending = false;
const started = performance.now();
// The slices: the longest one, and how many, for the self-test (the slice rule, ENGINE.md)
const slices = {
  count: 0,
  totalMs: 0,
  maxMs: 0,
  over5: 0,
  over10: 0,
  over20: 0,
  pumps: 0,
  pumpMs: 0,
  /** The first slices over 10 ms: when, how long, and the nodes running or waiting after it */
  long: [] as { atMs: number; ms: number; nodes: string[] }[],
  /** How many slices took [k/2, (k+1)/2) ms, k < 200; the last bucket holds the rest */
  histogram: new Array<number>(201).fill(0),
};

/** The slice length at or under which this fraction of the slices fall */
function percentile(q: number): number {
  const target = q * slices.count;
  let seen = 0;
  for (let k = 0; k < slices.histogram.length; k++) {
    seen += slices.histogram[k];
    if (seen >= target) return (k + 1) / 2;
  }
  return slices.maxMs;
}
let lastStatus = 0;
let wasBusy = false;
let scheduled = false;
const tick = new MessageChannel();

function describe(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

function post(m: FromWorker, transfer: Transferable[] = []): void {
  (self as unknown as Worker).postMessage(m, transfer);
}

function reply(id: number, r: Json, bytes?: ArrayBuffer): void {
  if (!id) return;
  post({ t: 'reply', id, reply: r, bytes }, bytes ? [bytes] : []);
}

// Calls into the engine with a string, and reads its string back
function call(fn: (p: number) => number, text: string): string {
  const m = mod as EngineModule;
  const p = m.stringToNewUTF8(text);
  try {
    return m.UTF8ToString(fn(p));
  } finally {
    m._free(p);
  }
}

function parse(text: string): Json {
  return JSON.parse(text) as Json;
}

/** The engine can't go on: say why, end, and let the page start another (WEB.md) */
function fatal(reason: 'crash' | 'protocol', error: unknown): void {
  if (ending) return;
  ending = true;
  post({ t: 'fatal', reason, message: describe(error) });
  // Nothing more of a state that can't be trusted: a shutdown closes the documents' files
  mod = null;
  // The lock goes with the worker; the folder is the next worker's sweep's
  void close();
}

// ---- OPFS: the sweep, this launch's folder --------------------------------------------------------

/** Removes the folders whose lock nobody holds or waits for: their worker or page is gone */
async function sweep(dir: FileSystemDirectoryHandle): Promise<Json> {
  const t0 = performance.now();
  const q = await navigator.locks.query();
  const alive = new Set([...(q.held ?? []), ...(q.pending ?? [])].map(l => l.name));
  const removed: string[] = [];
  const kept: string[] = [];
  for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) {
    if (!name.startsWith(PREFIX)) continue;
    if (alive.has(name)) {
      kept.push(name);
      continue;
    }
    try {
      await dir.removeEntry(name, { recursive: true });
      removed.push(name);
    } catch (error) {
      // A handle a terminated worker held may stay locked a little longer (Chrome: about 2 s):
      // the next start's sweep removes it
      kept.push(`${name} (${describe(error)})`);
    }
  }
  return { ms: Math.round((performance.now() - t0) * 10) / 10, removed, kept };
}

/** This launch's folder, its lock (held for the worker's life) and its spill file */
async function makeFolder(dir: FileSystemDirectoryHandle): Promise<string> {
  const tag = crypto.getRandomValues(new Uint32Array(2));
  const name = `${PREFIX}${tag[0].toString(16).padStart(8, '0')}${tag[1].toString(16).padStart(8, '0')}`;
  await new Promise<void>((granted, refused) => {
    navigator.locks
      .request(name, { mode: 'exclusive', ifAvailable: true }, lock => {
        if (!lock) {
          refused(new Error('the lock is taken'));
          return undefined;
        }
        granted();
        return new Promise<void>(release => {
          releaseLock = release;
        });
      })
      .catch(refused);
  });
  const folder = await dir.getDirectoryHandle(name, { create: true });
  const fh = await folder.getFileHandle('spill.bin', { create: true });
  spillHandle = await syncHandle(fh);
  folderName = name;
  const path = `/opfs/${name}`;
  io.lockedFolder = path;
  io.byPath.set(`${path}/spill.bin`, io.add({ kind: 'sah', sah: spillHandle, spill: true }));
  return path;
}

/** The worker's end: the engine, the spill file, the folder, the lock */
async function close(): Promise<void> {
  try {
    if (mod) mod._bm_shutdown();
  } catch {
    // its state is gone with the worker
  }
  mod = null;
  for (const e of io.handles.values()) {
    try {
      if (e.kind === 'sah') e.sah.close();
    } catch {
      // closed already
    }
  }
  io.handles.clear();
  spillHandle = null;
  if (root && folderName) {
    try {
      await root.removeEntry(folderName, { recursive: true });
    } catch {
      // the next start's sweep
    }
  }
  releaseLock?.();
  releaseLock = null;
  self.close();
}

// ---- start --------------------------------------------------------------------------------------

async function hello(m: Extract<ToWorker, { t: 'hello' }>): Promise<void> {
  if (m.protocol !== BM_WORKER_PROTOCOL) {
    // A page of another version: refused, and the worker ends (as the desktop's engine exits 2)
    reply(m.id, {
      ok: false,
      error: {
        code: 'protocol',
        message: `the page speaks protocol ${m.protocol}, this worker ${BM_WORKER_PROTOCOL}`,
      },
    });
    ending = true;
    self.close();
    return;
  }
  if (mod) {
    reply(m.id, errorReply('bad-command', 'the engine is started already'));
    return;
  }
  const t0 = performance.now();
  testHooks = m.test === true;
  root = await navigator.storage.getDirectory();
  const swept = await sweep(root);
  const folder = await makeFolder(root);
  const t1 = performance.now();
  const create = ((await import(/* @vite-ignore */ m.glue)) as { default: CreateEngine }).default;
  const wasm = m.wasm;
  mod = await create({
    bmIO: io,
    // Emscripten 7 compiles the wasmBinary option out; its instantiateWasm hook stays (14.5.3)
    instantiateWasm: (
      imports: WebAssembly.Imports,
      receive: (i: WebAssembly.Instance, m: WebAssembly.Module) => void
    ) => {
      // The glue waits for `receive` alone: it hears nothing of a failure
      WebAssembly.instantiate(wasm, imports)
        .then(r => receive(r.instance, r.module))
        .catch((error: unknown) => fatal('crash', error));
      return {};
    },
    print: (s: string) => console.warn(`bm engine: ${s}`),
    printErr: (s: string) => console.warn(`bm engine: ${s}`),
  });
  const t2 = performance.now();
  const config = {
    budget: m.budget,
    spillLimit: m.spillLimit,
    spillFolder: folder,
    test: testHooks,
  };
  const err = call(p => (mod as EngineModule)._bm_init(p), JSON.stringify(config));
  if (err) {
    reply(m.id, errorReply('failed', err));
    return;
  }
  const est = await navigator.storage.estimate().catch(() => null);
  reply(m.id, {
    ok: true,
    protocol: BM_WORKER_PROTOCOL,
    folder: folderName,
    sweep: swept,
    estimate: est ? { usage: est.usage, quota: est.quota } : null,
    crossOriginIsolated: self.crossOriginIsolated,
    ms: {
      opfs: Math.round((t1 - t0) * 10) / 10,
      module: Math.round((t2 - t1) * 10) / 10,
      total: Math.round((performance.now() - t0) * 10) / 10,
      sinceWorkerStart: Math.round(performance.now() - started),
    },
  });
}

// ---- the work loop: slices between messages ------------------------------------------------------

function schedule(): void {
  if (scheduled || ending) return;
  scheduled = true;
  tick.port2.postMessage(0);
}

tick.port1.onmessage = () => {
  scheduled = false;
  pumpFor(8);
};

/** Runs slices for about `ms`, then answers what finished; again later if work is left */
function pumpFor(ms: number): void {
  const m = mod;
  if (!m || ending) return;
  const startedBusy = m._bm_busy() !== 0;
  let used = 0;
  try {
    const t0 = performance.now();
    for (;;) {
      const s0 = performance.now();
      used = m._bm_pump(1);
      const d = performance.now() - s0;
      if (used) {
        slices.count++;
        slices.totalMs += d;
        slices.histogram[Math.min(200, Math.floor(d * 2))]++;
        if (d > slices.maxMs) slices.maxMs = d;
        if (d > 5) slices.over5++;
        if (d > 10) {
          slices.over10++;
          if (slices.long.length < 40) {
            const st = parse(m.UTF8ToString(m._bm_status()));
            const nodes = Object.entries((st.nodes ?? {}) as Record<string, Json>)
              .filter(([, v]) => v.state === 'running' || v.state === 'waiting')
              .map(([k, v]) => `${k}:${String(v.state)}`);
            slices.long.push({
              atMs: Math.round(s0 - started),
              ms: Math.round(d * 10) / 10,
              nodes,
            });
          }
        }
        if (d > 20) slices.over20++;
      }
      // -1: a long call comes next, and nothing gets out of this thread while it runs
      if (used <= 0 || performance.now() - t0 >= ms) break;
    }
    deliver();
    slices.pumps++;
    slices.pumpMs += performance.now() - t0;
  } catch (error) {
    fatal('crash', error);
    return;
  }
  const busy = m._bm_busy() !== 0;
  const now = performance.now();
  // Status and progress while work goes on, at most 10 a second, before a long call, and once more
  // when it stops
  if ((busy && (used < 0 || now - lastStatus >= 100)) || (!busy && (wasBusy || startedBusy))) {
    post({ t: 'event', event: { event: 'status', ...parse(m.UTF8ToString(m._bm_status())) } });
    lastStatus = now;
  }
  wasBusy = busy;
  if (used) schedule();
}

/** Answers the requests that finished: each window copied out and transferred */
function deliver(): void {
  const m = mod as EngineModule;
  for (;;) {
    const done = JSON.parse(m.UTF8ToString(m._bm_take())) as Json[];
    if (!done.length) return;
    for (const r of done) answer(m, r);
  }
}

function answer(m: EngineModule, r: Json): void {
  const rid = Number(r.rid);
  const write = r.write === true;
  delete r.rid;
  delete r.write;
  // A secrets' answer has no outcome
  if (write || r.outcome !== 'value') {
    reply(rid, r);
    return;
  }
  const n = m._bm_window_copy(rid);
  if (n < 0) {
    reply(rid, parse(m.UTF8ToString(m._bm_last())));
    return;
  }
  const ptr = m._bm_window_ptr();
  const bytes = m.HEAPU8.slice(ptr, ptr + n);
  reply(rid, { ...r, length: n }, bytes.buffer);
}

// ---- messages ---------------------------------------------------------------------------------

async function openFile(m: Extract<ToWorker, { t: 'file' }>): Promise<Json> {
  const engine = mod as EngineModule;
  let entry: Entry;
  let stamp: string;
  let size: number;
  if (m.opfsPath) {
    // A path in the origin's OPFS (a browser that can't post the handle): opened here
    let dir = root ?? (await navigator.storage.getDirectory());
    for (const name of m.opfsPath.slice(0, -1)) dir = await dir.getDirectoryHandle(name);
    m = { ...m, source: await dir.getFileHandle(m.opfsPath[m.opfsPath.length - 1]) };
  }
  const saveTarget = m.saveTarget === true;
  const writable = m.writable === true || saveTarget;
  if (writable && m.source instanceof Blob) return errorReply('refused', 'a File is read-only');
  if (m.source instanceof Blob) {
    const f = m.source as Blob & { name?: string; lastModified?: number };
    entry = { kind: 'blob', blob: f };
    size = f.size;
    stamp = fileStamp({ name: f.name ?? m.file, size, lastModified: f.lastModified ?? 0 });
  } else {
    const handle = m.source as FileSystemFileHandle;
    const meta = await handle.getFile();
    // A terminated worker's handle on the same file may stay locked a little: retry
    // for up to 10 s. Chrome says NoModificationAllowedError, Safari InvalidStateError; only a
    // file that isn't there ends it at once.
    let sah: FileSystemSyncAccessHandle | null = null;
    const t0 = performance.now();
    for (;;) {
      try {
        sah = await syncHandle(handle);
        break;
      } catch (error) {
        if ((error as Error).name === 'NotFoundError' || performance.now() - t0 > 10000) {
          throw new Error(`the file's sync access handle: ${describe(error)}`);
        }
        await new Promise(r => setTimeout(r, 5));
      }
    }
    entry = { kind: 'sah', sah, spill: false };
    size = sah.getSize();
    stamp = fileStamp({ name: meta.name, size, lastModified: meta.lastModified });
  }
  const h = io.add(entry);
  const id = engine.stringToNewUTF8(m.file);
  const st = engine.stringToNewUTF8(stamp);
  try {
    const r = parse(
      engine.UTF8ToString(engine._bm_add_file(id, h, size, st, saveTarget ? 2 : writable ? 1 : 0))
    );
    if (r.ok !== true) io.close(h);
    return { ...r, stamp };
  } finally {
    engine._free(id);
    engine._free(st);
  }
}

async function test(m: Extract<ToWorker, { t: 'test' }>): Promise<Json> {
  if (!testHooks) return errorReply('refused', 'test messages need a self-test worker');
  const engine = mod as EngineModule;
  switch (m.test) {
    case 'trap':
      engine._bm_test_trap();
      return { ok: false, error: { code: 'failed', message: 'the trap did not trap' } };
    case 'abort':
      engine._bm_test_abort();
      return { ok: false, error: { code: 'failed', message: 'the abort did not abort' } };
    case 'fill': {
      const t0 = performance.now();
      const mib = engine._bm_test_fill();
      return {
        ok: true,
        mib,
        ms: Math.round(performance.now() - t0),
        memory: engine.HEAPU8.byteLength,
      };
    }
    case 'release':
      engine._bm_test_release();
      return { ok: true };
    case 'stall':
      engine._bm_test_stall(m.ms ?? 1000);
      schedule();
      return { ok: true };
    case 'generate':
      return generate(m.name ?? 'bm-selftest-input.b64', m.size ?? 2 ** 31);
    case 'opfs': {
      const names: string[] = [];
      const dir = root ?? (await navigator.storage.getDirectory());
      for await (const n of (dir as unknown as { keys(): AsyncIterable<string> }).keys())
        names.push(n);
      const est = await navigator.storage.estimate();
      return { ok: true, names, usage: est.usage, quota: est.quota };
    }
  }
}

/** The self-test's input in OPFS, generated by the engine's own generator (SelfTest.cpp's) */
async function generate(name: string, size: number): Promise<Json> {
  const engine = mod as EngineModule;
  const dir = root ?? (await navigator.storage.getDirectory());
  const t0 = performance.now();
  const fh = await dir.getFileHandle(name, { create: true });
  const sah = await syncHandle(fh);
  const piece = 4 << 20;
  const buf = engine._malloc(piece);
  try {
    sah.truncate(0);
    for (let at = 0; at < size; at += piece) {
      const n = Math.min(piece, size - at);
      engine._bm_test_generate(buf, at, n);
      if (sah.write(engine.HEAPU8.subarray(buf, buf + n), { at }) !== n)
        throw new Error('a short write');
    }
    sah.flush();
    return { ok: true, name, size: sah.getSize(), ms: Math.round(performance.now() - t0) };
  } finally {
    engine._free(buf);
    sah.close();
  }
}

async function handle(m: ToWorker): Promise<void> {
  switch (m.t) {
    case 'hello':
      await hello(m);
      return;
    case 'bye':
      ending = true;
      reply(m.id, { ok: true, slices });
      await close();
      return;
    default:
      break;
  }
  const engine = mod;
  if (!engine) {
    reply(m.id, errorReply('bad-command', "the engine isn't started: hello first"));
    return;
  }
  switch (m.t) {
    case 'command': {
      if (m.cmd.cmd === 'slices') {
        // The worker's own numbers: the slices so far (the self-test's slice check)
        const { histogram: _h, ...rest } = slices;
        void _h;
        reply(m.id, {
          ok: true,
          ...rest,
          p99: percentile(0.99),
          p999: percentile(0.999),
          memory: engine.HEAPU8.byteLength,
          ...(testHooks ? { fileReads: io.fileReads } : {}),
          heap: parse(engine.UTF8ToString(engine._bm_heap())),
        });
        return;
      }
      reply(m.id, parse(call(p => engine._bm_command(p), JSON.stringify(m.cmd))));
      // An edit may make requests stale, a load may make work
      deliver();
      schedule();
      return;
    }
    case 'request': {
      const { t: _t, id, ...rq } = m;
      void _t;
      const err = call(p => engine._bm_request(id, p), JSON.stringify(rq));
      if (err) {
        reply(id, parse(err));
        return;
      }
      deliver(); // a cached window is there at once
      schedule();
      return;
    }
    case 'write': {
      const { t: _t, id, ...rq } = m;
      void _t;
      const err = call(p => engine._bm_write(id, p), JSON.stringify(rq));
      if (err) reply(id, parse(err));
      else schedule();
      return;
    }
    case 'secrets': {
      const err = call(p => engine._bm_secrets(m.id, p), JSON.stringify(m.cmd));
      if (err) reply(m.id, parse(err));
      else schedule();
      return;
    }
    case 'cancel':
      reply(m.id, { ok: true, found: engine._bm_cancel(m.rid) === 1 });
      deliver();
      schedule();
      return;
    case 'file':
      reply(m.id, await openFile(m));
      return;
    case 'test':
      reply(m.id, await test(m));
      return;
  }
}

/**
 * Whether the engine ended with this: a trap, an abort, a full stack (a RangeError), an exception that
 * nothing in it caught. A file that can't be opened is thrown by the browser, and the engine goes on
 */
function endsEngine(m: ToWorker, error: unknown): boolean {
  if (['command', 'request', 'write', 'secrets', 'cancel'].includes(m.t)) return true;
  return error instanceof WebAssembly.RuntimeError || /Aborted/.test(describe(error));
}

self.onmessage = (ev: MessageEvent) => {
  if (ending) return;
  const m = ev.data as unknown;
  const bad = checkToWorker(m);
  if (bad) {
    // A bad message ends the message, never the worker
    reply(idOf(m), errorReply('bad-command', bad));
    return;
  }
  handle(m as ToWorker).catch((error: unknown) => {
    if (endsEngine(m as ToWorker, error)) fatal('crash', error);
    else reply(idOf(m), errorReply('failed', describe(error)));
  });
};

self.onmessageerror = () => {
  // A message that couldn't be deserialized has no id to answer
};
