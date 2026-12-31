/**
 * BitsMixer's web worker protocol (docs/en/architecture/bitsmixer/WEB.md, "The protocol"): the
 * messages between the page (web/transport.ts) and the engine's worker (web/engine-worker.ts).
 * They follow the desktop's commands (HOST.md) as closely as a worker allows: the same commands
 * and replies as JSON, but each message is one postMessage, a window's bytes travel as a
 * transferred ArrayBuffer instead of shared memory, and files are a File or an OPFS handle instead
 * of an OS handle.
 *
 * The worker checks every message it gets (checkToWorker): a bad one gets an error reply, or is
 * dropped when it has no usable id, and the worker goes on.
 */

/** Raised on any change to the messages or their fields; the worker refuses a page of another */
export const BM_WORKER_PROTOCOL = 4;

/** The largest window one reply carries: the client cuts larger ones into pieces */
export const WORKER_MAX_PIECE = 4 << 20;

/** The longest stretch one write takes (the engine's own limit, session.cpp) */
export const MAX_STRETCH = 64 << 20;

/** Ids and offsets are JavaScript numbers: exact up to 2^53 */
export const MAX_SAFE = Number.MAX_SAFE_INTEGER;

export type Json = Record<string, unknown>;

/** What the worker's self-test hooks do (only for a worker whose hello said test) */
export type WorkerTest =
  /** A trap (`unreachable`) in the engine */
  | 'trap'
  /** Emscripten's abort() */
  | 'abort'
  /** Memory outside the budget until memory.grow fails, held until 'release' */
  | 'fill'
  | 'release'
  /** The next slice blocks for `ms`, as a slice that never yields would */
  | 'stall'
  /** Writes the self-test's 2 GiB input into OPFS (`name`, `size`): browsers that can't be given a
   * disk file without a person */
  | 'generate'
  /** The OPFS entries at the root, and the storage estimate */
  | 'opfs';

export type ToWorker =
  | {
      t: 'hello';
      id: number;
      protocol: number;
      /** The store's memory budget; the WebAssembly memory's maximum is 512 MB */
      budget: number;
      /** The disk cap on the spill, in OPFS */
      spillLimit: number;
      /** The Emscripten glue's URL (absolute, or a blob: URL in VS Code) */
      glue: string;
      /** The .wasm's bytes: given through instantiateWasm, never fetched by the worker */
      wasm: ArrayBuffer;
      test?: boolean;
    }
  | { t: 'command'; id: number; cmd: Json }
  | {
      t: 'request';
      /** The request's id (the client's rid); a cancel names it */
      id: number;
      node: string;
      port?: string;
      offset: number;
      length: number;
      priority?: number;
      pin?: boolean;
      format?: boolean;
      /** A node inside a chain run per item or repeating: its item and pass (from 1) */
      item?: number;
      pass?: number;
      shown?: readonly string[];
      runCovered?: boolean;
    }
  /** A stretch of a node's output into a save target's file; a cancel names it as a request */
  | {
      t: 'write';
      id: number;
      node: string;
      port?: string;
      offset: number;
      length: number;
      priority?: number;
      file: string;
      at: number;
      last?: boolean;
      item?: number;
      pass?: number;
      shown?: readonly string[];
    }
  /** `secretsOpen` or `secretsSeal`, answered when it's done; a cancel names it as a request */
  | { t: 'secrets'; id: number; cmd: Json }
  | { t: 'cancel'; id: number; rid: number }
  /**
   * A file the user picked: a File (read with FileReaderSync) or an OPFS file handle. Where the
   * browser can't post a handle (Safari: a FileSystemHandle isn't cloneable there), its path in
   * the origin's OPFS instead, which the worker opens itself.
   */
  | {
      t: 'file';
      id: number;
      file: string;
      source?: Blob | FileSystemFileHandle;
      opfsPath?: string[];
      /** An OPFS file opened for writing too: a document's working copy */
      writable?: boolean;
      /** An OPFS file the user chose to save data into: the only kind a save writes */
      saveTarget?: boolean;
    }
  | { t: 'test'; id: number; test: WorkerTest; ms?: number; name?: string; size?: number }
  /** The worker removes its OPFS folder, releases its lock and closes */
  | { t: 'bye'; id: number };

export type FromWorker =
  /** The answer to the message of the same id; a value's bytes come transferred */
  | { t: 'reply'; id: number; reply: Json; bytes?: ArrayBuffer }
  | { t: 'event'; event: Json }
  /** The engine can't go on (a trap, an abort): the worker closes after this */
  | { t: 'fatal'; reason: 'crash' | 'protocol'; message: string };

function isId(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
}

function isCount(v: unknown, max = MAX_SAFE): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
}

const isPriority = (v: unknown) =>
  typeof v === 'number' && Number.isSafeInteger(v) && Math.abs(v) <= 2 ** 31 - 1;

const FILE_ID = /^[A-Za-z0-9_.-]{1,64}$/;

const TESTS: WorkerTest[] = ['trap', 'abort', 'fill', 'release', 'stall', 'generate', 'opfs'];

/** The message's id when it has a usable one, so a refusal can be answered; else 0 */
export function idOf(m: unknown): number {
  const id = (m as { id?: unknown } | null)?.id;
  return isId(id) ? id : 0;
}

/**
 * Checks a message to the worker: null when it's well formed, else why not. Sizes and offsets are
 * checked here; the engine checks them again (worker_main.cpp).
 */
export function checkToWorker(m: unknown): string | null {
  if (typeof m !== 'object' || m === null || Array.isArray(m)) return 'a message is an object';
  const o = m as Json;
  if (typeof o.t !== 'string') return 'a message has a type (t)';
  if (!isId(o.id)) return 'a message has an id: an integer 1..2^53';
  switch (o.t) {
    case 'hello':
      if (!isCount(o.protocol)) return 'hello: protocol';
      if (!isCount(o.budget) || o.budget < 1 << 20 || o.budget > 512 * 2 ** 20)
        return 'hello: budget is 1 MiB..512 MiB';
      if (!isCount(o.spillLimit)) return 'hello: spillLimit';
      if (typeof o.glue !== 'string' || o.glue.length === 0) return 'hello: glue';
      if (!(o.wasm instanceof ArrayBuffer) || o.wasm.byteLength < 8) return 'hello: wasm bytes';
      if (o.test !== undefined && typeof o.test !== 'boolean') return 'hello: test';
      return null;
    case 'command':
    case 'secrets':
      if (typeof o.cmd !== 'object' || o.cmd === null || Array.isArray(o.cmd))
        return 'command: cmd is an object';
      if (typeof (o.cmd as Json).cmd !== 'string') return 'command: { cmd: <name> }';
      return null;
    case 'request':
      if (typeof o.node !== 'string' || o.node.length === 0 || o.node.length > 1024)
        return 'request: node';
      if (o.port !== undefined && (typeof o.port !== 'string' || o.port.length > 1024))
        return 'request: port';
      if (!isCount(o.offset)) return 'request: offset is 0..2^53';
      if (!isCount(o.length, WORKER_MAX_PIECE) || o.length === 0)
        return 'request: length is 1..4 MiB';
      if (o.offset > MAX_SAFE - o.length) return 'request: offset + length is past 2^53';
      if (o.priority !== undefined && !isPriority(o.priority)) return 'request: priority';
      if (o.pin !== undefined && typeof o.pin !== 'boolean') return 'request: pin';
      if (o.format !== undefined && typeof o.format !== 'boolean') return 'request: format';
      return null;
    case 'write':
      if (typeof o.node !== 'string' || o.node.length > 1024) return 'write: node';
      if (o.port !== undefined && (typeof o.port !== 'string' || o.port.length > 1024))
        return 'write: port';
      if (typeof o.file !== 'string' || !FILE_ID.test(o.file)) return 'write: file';
      if (!isCount(o.length, MAX_STRETCH)) return 'write: length is 0..64 MiB';
      if (!isCount(o.offset, MAX_SAFE - o.length)) return 'write: offset + length is past 2^53';
      if (!isCount(o.at, MAX_SAFE - o.length)) return 'write: at + length is past 2^53';
      if (o.priority !== undefined && !isPriority(o.priority)) return 'write: priority';
      if (o.last !== undefined && typeof o.last !== 'boolean') return 'write: last';
      return null;
    case 'cancel':
      return isId(o.rid) ? null : 'cancel: rid';
    case 'file': {
      if (typeof o.file !== 'string' || !FILE_ID.test(o.file))
        return 'file: an id of 1..64 letters, digits, _ . -';
      if (o.writable !== undefined && typeof o.writable !== 'boolean') return 'file: writable';
      if (o.saveTarget !== undefined && typeof o.saveTarget !== 'boolean')
        return 'file: saveTarget';
      if (o.saveTarget === true && typeof Blob !== 'undefined' && o.source instanceof Blob)
        return 'file: a File is read-only';
      if (o.writable === true && typeof Blob !== 'undefined' && o.source instanceof Blob)
        return 'file: a File is read-only';
      if (o.opfsPath !== undefined) {
        const p = o.opfsPath;
        const ok =
          o.source === undefined &&
          Array.isArray(p) &&
          p.length >= 1 &&
          p.length <= 32 &&
          p.every(
            n => typeof n === 'string' && /^[^/\\\0]{1,255}$/.test(n) && n !== '.' && n !== '..'
          );
        return ok ? null : "file: opfsPath is 1..32 names in the origin's OPFS, without a source";
      }
      const s = o.source;
      const isBlob = typeof Blob !== 'undefined' && s instanceof Blob;
      const isHandle =
        typeof FileSystemFileHandle !== 'undefined' && s instanceof FileSystemFileHandle;
      return isBlob || isHandle ? null : 'file: source is a File or an OPFS file handle';
    }
    case 'test':
      if (!TESTS.includes(o.test as WorkerTest)) return 'test: unknown';
      if (o.ms !== undefined && !isCount(o.ms, 60_000)) return 'test: ms';
      if (o.size !== undefined && !isCount(o.size)) return 'test: size';
      if (
        o.name !== undefined &&
        (typeof o.name !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(o.name))
      )
        return 'test: name';
      return null;
    case 'bye':
      return null;
    default:
      return `unknown message type ${JSON.stringify(o.t).slice(0, 40)}`;
  }
}

/** The change stamp of a file: its name, size and last-modified time (a source is keyed by it) */
export function fileStamp(f: { name: string; size: number; lastModified: number }): string {
  return `${f.name}|${f.size}|${f.lastModified}`;
}

/** An error reply, as the engine's own (HOST.md's shape) */
export function errorReply(code: string, message: string): Json {
  return { ok: false, error: { code, message } };
}
