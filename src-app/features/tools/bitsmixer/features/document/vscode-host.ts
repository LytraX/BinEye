/**
 * The page's side of BitsMixer's VS Code editor (VSCODE.md; the messages are
 * `@shared/tools/bitsmixer/vscode/protocol`): requests to the extension, its asks and events, the
 * files the page serves it (a save, a backup, data saved as a file), and the copies of its files
 * into the private file system, where the engine's worker reads them (WEB.md, "VS Code's files").
 */
import {
  BM_PIECE,
  BM_PIECES_IN_FLIGHT,
  BM_VSCODE_PROTOCOL,
  isBmEvent,
  isBmReply,
  malformedBmAskId,
  parseBmAsk,
  type BmAsk,
  type BmEventMessage,
  type BmInit,
  type BmRequest,
} from '@shared/tools/bitsmixer/vscode/protocol';
import { vscodeApi } from '@utils/system';

/** The extension's refusal of a request: its code (`missing`, `not-approved`, `restricted`, ...) */
export class VscodeHostError extends Error {
  constructor(
    readonly code: string,
    message?: string
  ) {
    super(message ?? code);
  }
}

type Reply = Record<string, unknown>;

const LINK_REPLY_TIMEOUT_MS = 30_000;
let nextId = 1;
const waiting = new Map<
  number,
  { resolve: (r: Reply) => void; reject: (e: Error) => void; timer?: number }
>();
let askHandler: ((a: BmAsk) => Promise<Reply>) | null = null;
const eventHandlers = new Set<(e: BmEventMessage) => void>();
/** Files the extension may pull, by name: each read gets the file afresh (an OPFS `File` taken
 * before the worker appends to it can't be read after) */
const served = new Map<
  string,
  {
    file: () => Promise<File>;
    onPull?: (offset: number, length: number) => void;
  }
>();
let listening = false;

function post(message: unknown): void {
  vscodeApi?.postMessage(message);
}

function listen(): void {
  if (listening) return;
  listening = true;
  window.addEventListener('message', ev => {
    const m: unknown = ev.data;
    if (isBmReply(m)) {
      const w = waiting.get(m.id);
      if (!w) {
        // A resolve can outlive its caller; return the handle the late reply opened.
        if (m.ok && m.state === 'ready' && typeof m.token === 'string') {
          post({ type: 'bm', id: nextId++, op: 'close', token: m.token });
        }
        return;
      }
      waiting.delete(m.id);
      if (w.timer !== undefined) window.clearTimeout(w.timer);
      if (m.ok) w.resolve(m as Reply);
      else w.reject(new VscodeHostError(m.error.code, m.error.message));
      return;
    }
    const ask = parseBmAsk(m);
    if (ask) {
      void answer(ask).then(
        r => post({ ...r, type: 'bmAnswer', id: ask.id, ok: true }),
        (e: unknown) =>
          post({
            type: 'bmAnswer',
            id: ask.id,
            ok: false,
            error: {
              code: e instanceof VscodeHostError ? e.code : 'failed',
              message: e instanceof Error ? e.message : String(e),
            },
          })
      );
      return;
    }
    const bad = malformedBmAskId(m);
    if (bad !== null) {
      post({
        type: 'bmAnswer',
        id: bad,
        ok: false,
        error: { code: 'bad-ask', message: 'a malformed ask' },
      });
      return;
    }
    if (isBmEvent(m)) for (const h of eventHandlers) h(m);
  });
}

async function answer(a: BmAsk): Promise<Reply> {
  if (a.op === 'pull') {
    const source = served.get(a.src);
    if (!source) throw new VscodeHostError('not-served', `${a.src} isn't served`);
    // A piece below the size the page gave is written once and never changes; a File taken
    // before an append can't be read after it, so a failed read takes the file again
    for (let attempt = 0; ; attempt++) {
      try {
        const f = await source.file();
        const bytes = new Uint8Array(await f.slice(a.offset, a.offset + a.length).arrayBuffer());
        source.onPull?.(a.offset, bytes.length);
        return { bytes };
      } catch (e) {
        if (attempt >= 3 || (e as Error).name !== 'NotReadableError') throw e;
      }
    }
  }
  if (a.op === 'release') {
    served.delete(a.src);
  }
  if (!askHandler) throw new VscodeHostError('not-ready', 'the sheet has not started');
  return askHandler(a);
}

/** A request to the extension: its reply, or its refusal as a VscodeHostError */
export function request<T extends Reply = Reply>(r: BmRequest): Promise<T> {
  listen();
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const timer =
      r.op === 'resolve' || r.op === 'stat' || r.op === 'read'
        ? window.setTimeout(() => {
            waiting.delete(id);
            reject(new VscodeHostError('timeout', 'VS Code did not reply in time'));
          }, LINK_REPLY_TIMEOUT_MS)
        : undefined;
    waiting.set(id, { resolve: resolve as (r: Reply) => void, reject, timer });
    post({ ...r, type: 'bm', id });
  });
}

/** The first request: what the extension says about the document */
export async function connect(): Promise<BmInit> {
  const r = await request({ op: 'ready', protocol: BM_VSCODE_PROTOCOL });
  return r as unknown as BmInit;
}

/** The extension's asks (save, backup, revert...) go to `fn` from now on */
export function onAsk(fn: (a: BmAsk) => Promise<Reply>): void {
  askHandler = fn;
}

export function onEvent(fn: (e: BmEventMessage) => void): () => void {
  listen();
  eventHandlers.add(fn);
  return () => eventHandlers.delete(fn);
}

export function serve(
  src: string,
  file: () => Promise<File>,
  onPull?: (offset: number, length: number) => void
): void {
  served.set(src, { file, onPull });
}

export function unserve(src: string): void {
  served.delete(src);
}

/**
 * A file the extension opened (its token, its size) copied into an OPFS file: 4 MiB pieces, a
 * few in flight, each written in order, so neither side holds the whole file
 */
export async function copyIn(
  token: string,
  size: number,
  into: FileSystemFileHandle,
  progress?: (done: number) => void
): Promise<void> {
  const writable = await (
    into as unknown as {
      createWritable(o?: { keepExistingData: boolean }): Promise<{
        write(o: { type: 'write'; position: number; data: Uint8Array }): Promise<void>;
        truncate(n: number): Promise<void>;
        close(): Promise<void>;
        abort(): Promise<void>;
      }>;
    }
  ).createWritable({ keepExistingData: false });
  const inFlight = new Map<number, Promise<Reply>>();
  let asked = 0;
  const fill = (): void => {
    while (inFlight.size < BM_PIECES_IN_FLIGHT && asked < size) {
      const length = Math.min(BM_PIECE, size - asked);
      const p = request({ op: 'read', token, offset: asked, length });
      p.catch(() => undefined); // awaited in order below
      inFlight.set(asked, p);
      asked += length;
    }
  };
  try {
    fill();
    for (let at = 0; at < size; ) {
      const r = await (inFlight.get(at) as Promise<Reply>);
      inFlight.delete(at);
      fill();
      const bytes = r.bytes;
      if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
        throw new VscodeHostError('short', 'the file ended early (it changed while it was read)');
      }
      await writable.write({ type: 'write', position: at, data: bytes });
      at += bytes.byteLength;
      progress?.(at);
    }
    await writable.truncate(size);
    await writable.close();
  } catch (e) {
    await writable.abort().catch(() => undefined);
    throw e;
  }
}
