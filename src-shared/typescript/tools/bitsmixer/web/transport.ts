/**
 * BitsMixer's web transport (docs/en/architecture/bitsmixer/WEB.md, "The transport"): the engine
 * in a worker, behind the same BmTransport as the desktop's routes, so the same BmClient runs on
 * it. kind: "worker".
 *
 * - The worker starts lazily, at the first call, and again after it's gone: a trap or an abort
 *   (its 'fatal' message), an error event, a terminate() of ours, or the browser's end of it, which
 *   only the worker's lock tells (watchEnd). Every pending call then ends
 *   with engine-gone, the 'gone' event comes first, and the files the page opened are given to the
 *   next worker before anything else; the client sends it the graph again (HOST.md, "A restart").
 * - Windows come back as transferred buffers (14.5.3): no shared memory, no cross-origin isolation.
 * - A cancel is a message, taken up between slices. If the user stopped the work (enforceCancels)
 *   and a cancelled request isn't answered within cancelDeadlineMs, the worker is terminated: the
 *   last resort, since a terminated busy worker's OPFS handles stay locked for about 2 s in Chrome.
 *   A view's cancel (a window scrolled past) only waits its turn: the work in its way goes on.
 *
 * Files: the page gives the transport a File (an <input type="file">, a drop) or an OPFS file
 * handle; the worker reads it in place, never as a whole copy.
 */
import { isBlob } from '../../../utils/is-file';
import { BmError, errorOfReply } from '../client/errors';
import type {
  BmEngineEvent,
  BmFileRef,
  BmFileSource,
  BmGoneReason,
  BmPieceReply,
  BmPieceRequest,
  BmTransport,
  BmWritePiece,
} from '../client/types';
import {
  BM_WORKER_PROTOCOL,
  WORKER_MAX_PIECE,
  type FromWorker,
  type Json,
  type WorkerTest,
} from './protocol';

/** Where the transport's own message ids start: far above any request id the client gives */
export const OWN_IDS = 2 ** 40;

export interface WorkerTransportOptions {
  /**
   * Makes a worker running engine-worker.js: `new Worker(url, { type: 'module' })` on the web; in
   * the VS Code webview a blob: URL of the fetched script (a webview's worker can't come from its
   * resource origin, 14.5.3)
   */
  createWorker(): Worker;
  /** The Emscripten glue's URL, which the worker imports: absolute, or a blob: URL */
  glue: string;
  /** The .wasm's bytes (kept, to start the next worker), or a way to get them once */
  wasm: ArrayBuffer | (() => Promise<ArrayBuffer>);
  /** The store's memory budget: 448 MiB (the memory's 512 MB maximum less 64 MB) */
  budget?: number;
  /** The disk cap on the spill in OPFS (Safari grows its quota without limit, 14.5.3) */
  spillLimit?: number;
  /** The self-test's hooks (trap, abort, fill, stall, generate) */
  test?: boolean;
  /** How long a request the user cancelled may take before the worker is terminated (WEB.md) */
  cancelDeadlineMs?: number;
  /** How long a worker may take to start */
  startTimeoutMs?: number;
}

export const WEB_BUDGET = 448 << 20;
export const WEB_SPILL_LIMIT = 8 * 2 ** 30;

/** A message's text, or the fallback when it isn't one */
function text(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v : fallback;
}

interface Waiter {
  resolve(m: Extract<FromWorker, { t: 'reply' }>): void;
  /** A piece's request: a cancel names it */
  piece: boolean;
}

interface FileEntry {
  /** What the worker gets: the source itself, or its path in OPFS (fileForm) */
  form: { source: BmFileSource } | { opfsPath: string[] };
  size: number;
  /** An OPFS file the engine writes too (a document's working copy) */
  writable: boolean;
  /** A file the user chose to save data into: the only kind the engine writes data into */
  saveTarget: boolean;
}

/**
 * How a file reaches the worker: the File or the handle itself, or, where the browser can't post
 * a FileSystemHandle (Safari), the handle's path in the origin's OPFS
 */
async function fileForm(
  source: BmFileSource
): Promise<{ source: BmFileSource } | { opfsPath: string[] }> {
  if (isBlob(source)) return { source };
  try {
    structuredClone(source);
    return { source };
  } catch {
    const root = (await navigator.storage.getDirectory()) as FileSystemDirectoryHandle & {
      resolve(h: FileSystemHandle): Promise<string[] | null>;
    };
    const opfsPath = await root.resolve(source);
    if (!opfsPath) {
      throw new BmError(
        'unavailable',
        "this browser can't give a file handle outside its private file system to the worker"
      );
    }
    return { opfsPath };
  }
}

export class WorkerTransport implements BmTransport {
  readonly kind = 'worker';
  readonly maxPiece = WORKER_MAX_PIECE;
  private readonly opts: WorkerTransportOptions;
  private worker: Worker | null = null;
  private starting: Promise<Worker> | null = null;
  private wasm: ArrayBuffer | null = null;
  private readonly waiters = new Map<number, Waiter>();
  private readonly listeners = new Set<(e: BmEngineEvent) => void>();
  private readonly files = new Map<string, FileEntry>();
  /** The cancelled requests not answered yet, and when each was cancelled */
  private readonly cancels = new Map<number, number>();
  /**
   * The ids of the transport's own messages (commands, files, cancels, hello, bye), apart from the
   * client's request ids (`rid`, counted from 1 by the client): a command and a request of the same
   * id would share a waiter, and one of them would never be answered (a sheet's edits would stick
   * that way, behind a strip's request)
   */
  private nextId = OWN_IDS;
  private nextFile = 1;
  private starts = 0;
  /** An engine has run here: one that doesn't start now isn't missing from the build */
  private hasRun = false;
  private disposed = false;
  /** The last worker's start reply (its folder, its sweep, its times) */
  lastHello: Json = {};

  constructor(opts: WorkerTransportOptions) {
    this.opts = opts;
  }

  /** The number of the current worker (its "pid": a new worker is a new engine), 0 if none */
  get pid(): number {
    return this.worker ? this.starts : 0;
  }

  command(cmd: Json): Promise<Json> {
    return this.call(id => ({ t: 'command', id, cmd })).then(m => m.reply);
  }

  async piece(req: BmPieceRequest): Promise<{ reply: BmPieceReply; bytes: Uint8Array }> {
    const m = await this.call(
      () => ({
        t: 'request',
        id: req.rid,
        node: req.node,
        ...(req.port !== undefined ? { port: req.port } : {}),
        offset: req.offset,
        length: req.length,
        ...(req.priority !== undefined ? { priority: req.priority } : {}),
        ...(req.pin !== undefined ? { pin: req.pin } : {}),
        ...(req.format ? { format: true } : {}),
        ...(req.item ? { item: req.item } : {}),
        ...(req.pass ? { pass: req.pass } : {}),
        ...(req.shown?.length ? { shown: req.shown } : {}),
        ...(req.runCovered ? { runCovered: true } : {}),
      }),
      req.rid
    );
    const reply = m.reply as unknown as BmPieceReply;
    return { reply, bytes: m.bytes ? new Uint8Array(m.bytes) : new Uint8Array(0) };
  }

  async write({ rid, ...req }: BmWritePiece): Promise<BmPieceReply> {
    const m = await this.call(() => ({ t: 'write', id: rid, ...req }), rid);
    return m.reply as unknown as BmPieceReply;
  }

  async secrets(rid: number, cmd: Json): Promise<Json> {
    return (await this.call(() => ({ t: 'secrets', id: rid, cmd }), rid)).reply;
  }

  cancel(rid: number): void {
    const w = this.worker;
    if (!w || !this.waiters.has(rid)) return;
    const id = this.nextId++;
    w.postMessage({ t: 'cancel', id, rid });
    // Sent again while it waits: its age is the first one's
    if (!this.cancels.has(rid)) this.cancels.set(rid, performance.now());
  }

  enforceCancels(): void {
    const w = this.worker;
    if (!w) return;
    // The worker takes a cancel between slices; a slice that never ends gets terminate(). The
    // requests cancelled with the user's Cancel may follow it (a view that reads the node), so it's
    // a cancel's age that counts: one just sent isn't late yet
    const deadline = this.opts.cancelDeadlineMs ?? 1000;
    setTimeout(() => {
      if (this.worker !== w) return;
      const late = performance.now() - deadline / 2;
      if ([...this.cancels.values()].some(at => at <= late))
        this.gone('killed', 'the cancel passed its deadline');
    }, deadline);
  }

  onEvent(listener: (e: BmEngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * A file the user picked (or an OPFS file): the worker reads it in place. `writable` opens an
   * OPFS file for writing too (a document's working copy); a File is read-only. `saveTarget`
   * opens it as a file to save data into (an export's scratch file), writable too.
   */
  async openFile(
    source: string | BmFileSource,
    options: { writable?: boolean; saveTarget?: boolean } = {}
  ): Promise<BmFileRef> {
    if (typeof source === 'string')
      throw new BmError('unavailable', 'the web opens files the user picked, never paths');
    const saveTarget = options.saveTarget === true;
    const writable = options.writable === true || saveTarget;
    if (writable && isBlob(source))
      throw new BmError('unavailable', 'a File the user picked is read-only');
    const file = `f${this.nextFile++}`;
    const form = await fileForm(source);
    const m = await this.call(id => ({ t: 'file', id, file, ...form, writable, saveTarget }));
    const r = m.reply;
    if (r.ok !== true) {
      const error = errorOfReply(r);
      if (error?.code === 'engine-gone') throw error;
      throw new BmError(
        'refused',
        text((r.error as Json | undefined)?.message, 'the file was refused')
      );
    }
    this.files.set(file, { form, size: Number(r.size), writable, saveTarget });
    return { file, size: Number(r.size), writable };
  }

  /** Forgets a file: the engine closes it, and a new worker isn't given it again */
  async closeFile(file: string): Promise<void> {
    if (!this.files.delete(file)) return;
    if (this.worker) await this.command({ cmd: 'closeFile', file });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const w = this.worker;
    this.worker = null;
    this.failAll('exit', 'the transport was disposed');
    if (w) {
      // The worker removes its OPFS folder as it ends; a worker that doesn't is terminated
      w.postMessage({ t: 'bye', id: this.nextId++ });
      setTimeout(() => w.terminate(), 2000);
    }
  }

  // ---- for the self-test (WEB.md, "The self-test") -------------------------------------------

  /** Terminates the worker now, as the cancel's last resort does */
  kill(): void {
    if (this.worker) this.gone('killed', 'terminated by the page');
  }

  /** A test hook of the worker (a worker started with test: true) */
  test(test: WorkerTest, extra: Json = {}): Promise<Json> {
    return this.call(id => ({ t: 'test', id, test, ...extra })).then(m => m.reply);
  }

  /** Posts a message as it is (hostile input): the worker's reply, or null when none came */
  async raw(message: unknown, timeoutMs = 2000): Promise<Json | null> {
    const w = await this.ensure();
    const id =
      typeof message === 'object' && message !== null && typeof (message as Json).id === 'number'
        ? ((message as Json).id as number)
        : 0;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        resolve(null);
      }, timeoutMs);
      if (id) {
        this.waiters.set(id, {
          piece: false,
          resolve: m => {
            clearTimeout(timer);
            resolve(m.reply);
          },
        });
      }
      try {
        w.postMessage(message);
      } catch (error) {
        clearTimeout(timer);
        this.waiters.delete(id);
        resolve({ ok: false, error: { code: 'not-sent', message: String(error) } });
      }
    });
  }

  // ---- internals ------------------------------------------------------------------------------

  private emit(e: BmEngineEvent): void {
    for (const l of [...this.listeners]) {
      try {
        l(e);
      } catch (error) {
        console.error('bitsmixer: a listener threw', error);
      }
    }
  }

  private async call(
    make: (id: number) => Json,
    rid?: number
  ): Promise<Extract<FromWorker, { t: 'reply' }>> {
    if (this.disposed)
      throw new BmError('engine-gone', 'the transport was disposed', { reason: 'exit' });
    const w = await this.ensure();
    const id = rid ?? this.nextId++;
    if (this.waiters.has(id)) {
      // Never two calls under one id: the second would take the first's reply
      throw new BmError('bad-command', `a call with the id ${id} is under way`);
    }
    return new Promise(resolve => {
      this.waiters.set(id, { resolve, piece: rid !== undefined });
      w.postMessage(make(id));
    });
  }

  /** The worker, started if there's none: hello, then the files again */
  private ensure(): Promise<Worker> {
    // While a worker starts, it's this.worker already (its replies must reach it), but it takes
    // nothing before its hello and its files
    if (this.starting) return this.starting;
    if (this.worker) return Promise.resolve(this.worker);
    {
      this.starting = this.start().finally(() => {
        this.starting = null;
      });
    }
    return this.starting;
  }

  private async start(): Promise<Worker> {
    const t0 = performance.now();
    if (!this.wasm) {
      const w = this.opts.wasm;
      this.wasm = w instanceof ArrayBuffer ? w : await w();
    }
    const n = ++this.starts;
    let worker: Worker;
    try {
      worker = this.opts.createWorker();
    } catch (error) {
      this.emit({ event: 'engine', state: 'failed', message: String(error) });
      throw new BmError('unavailable', `the engine's worker did not start: ${String(error)}`);
    }
    worker.onmessage = (ev: MessageEvent) => this.onMessage(worker, ev.data as FromWorker);
    worker.onerror = (ev: ErrorEvent) => {
      ev.preventDefault();
      if (this.worker === worker) this.gone('crash', ev.message || 'the worker failed');
    };
    worker.onmessageerror = () => {
      if (this.worker === worker) this.gone('crash', 'a message from the worker could not be read');
    };
    // Its own hello, before anything else is sent
    const helloId = this.nextId++;
    const hello = new Promise<Extract<FromWorker, { t: 'reply' }>>((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new BmError('engine-gone', 'the worker did not start in time', { reason: 'start' })
          ),
        this.opts.startTimeoutMs ?? 30000
      );
      this.waiters.set(helloId, {
        piece: false,
        resolve: m => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
    this.worker = worker;
    worker.postMessage({
      t: 'hello',
      id: helloId,
      protocol: BM_WORKER_PROTOCOL,
      budget: this.opts.budget ?? WEB_BUDGET,
      spillLimit: this.opts.spillLimit ?? WEB_SPILL_LIMIT,
      glue: this.opts.glue,
      wasm: this.wasm.slice(0), // a copy: the next worker needs the bytes again
      test: this.opts.test === true,
    });
    let r: Extract<FromWorker, { t: 'reply' }>;
    try {
      r = await hello;
    } catch (error) {
      this.waiters.delete(helloId);
      this.worker = null;
      worker.terminate();
      this.emit({ event: 'engine', state: 'failed', message: String(error) });
      throw error;
    }
    if (r.reply.ok !== true) {
      const e = (r.reply.error ?? {}) as Json;
      const message = text(e.message, 'refused');
      if (e.code === 'engine-gone') throw this.startError(message);
      this.worker = null;
      worker.terminate();
      this.emit({ event: 'engine', state: 'refused', message });
      if (e.code === 'protocol') throw new BmError('engine-gone', message, { reason: 'protocol' });
      throw this.hasRun
        ? this.startError(message)
        : new BmError('unavailable', message, { reason: 'start' });
    }
    this.lastHello = r.reply;
    this.watchEnd(worker, text(r.reply.folder, ''));
    // The files the page opened, given to this worker under the same ids
    for (const [file, f] of this.files) {
      const id = this.nextId++;
      const again = new Promise<Extract<FromWorker, { t: 'reply' }>>(resolve =>
        this.waiters.set(id, { piece: false, resolve })
      );
      worker.postMessage({
        t: 'file',
        id,
        file,
        ...f.form,
        writable: f.writable,
        saveTarget: f.saveTarget,
      });
      const fr = await again;
      if (this.worker !== worker) break;
      if (fr.reply.ok !== true) {
        // The graph names it: without it the new worker can't take the graph. The start fails,
        // with the reason, and the next call tries again
        const why = text((fr.reply.error as Json | undefined)?.message, 'refused');
        this.worker = null;
        worker.terminate();
        this.emit({ event: 'engine', state: 'failed', message: `${file}: ${why}` });
        throw this.startError(`the file ${file} could not be given to the new worker: ${why}`);
      }
    }
    if (this.worker !== worker) throw this.startError('the worker ended as it started');
    this.hasRun = true;
    this.emit({
      event: 'engine',
      state: 'started',
      pid: n,
      startMs: Math.round((performance.now() - t0) * 10) / 10,
      starts: n,
    });
    return worker;
  }

  private startError(message: string): BmError {
    return new BmError('engine-gone', message, { reason: 'start' });
  }

  /**
   * A worker that the browser ends sends nothing, and neither does its Worker object: a call would
   * wait for ever. But the lock it holds for its life (engine-worker.ts, `makeFolder`) is free then,
   * and one that only works for long keeps it
   */
  private watchEnd(worker: Worker, lock: string): void {
    const { locks } = navigator;
    if (!lock || !locks) return;
    locks
      .request(lock, () => {
        if (this.worker === worker) this.gone('crash', 'the worker ended without a word');
      })
      .catch((error: unknown) => console.warn('bitsmixer: the worker is not watched', error));
  }

  private onMessage(worker: Worker, m: FromWorker): void {
    if (worker !== this.worker) return; // a gone worker's late words
    if (m.t === 'reply') {
      const w = this.waiters.get(m.id);
      if (!w) return;
      this.waiters.delete(m.id);
      this.cancels.delete(m.id);
      w.resolve(m);
      return;
    }
    if (m.t === 'event') {
      this.emit(m.event as BmEngineEvent);
      return;
    }
    if (m.t === 'fatal') this.gone(m.reason === 'protocol' ? 'protocol' : 'crash', m.message);
  }

  /** The worker is gone: terminated, its pending calls ended with engine-gone, 'gone' said first */
  private gone(reason: BmGoneReason, message: string): void {
    const w = this.worker;
    if (!w) return;
    this.worker = null;
    w.terminate();
    this.emit({ event: 'engine', state: 'gone', reason, exitCode: 0, pid: this.starts });
    this.failAll(reason, message);
  }

  private failAll(reason: BmGoneReason, message: string): void {
    const all = [...this.waiters.entries()];
    this.waiters.clear();
    this.cancels.clear();
    for (const [id, w] of all) {
      w.resolve({
        t: 'reply',
        id,
        reply: { ok: false, error: { code: 'engine-gone', reason, message } },
      });
    }
  }
}

/** A transport for the web: the worker from its URL, the glue and the .wasm beside it */
export function createWorkerTransport(
  base: string,
  options: Partial<WorkerTransportOptions> = {}
): WorkerTransport {
  const url = (p: string): string => new URL(p, base).href;
  return new WorkerTransport({
    createWorker: () => new Worker(url('engine-worker.js'), { type: 'module' }),
    glue: url('bm-engine.mjs'),
    wasm: () => fetch(url('bm-engine.wasm')).then(r => r.arrayBuffer()),
    ...options,
  });
}
