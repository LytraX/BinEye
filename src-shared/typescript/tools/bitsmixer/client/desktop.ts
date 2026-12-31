/**
 * BitsMixer's desktop transports (docs/en/architecture/bitsmixer/HOST.md, "The routes"): the
 * host's bindings carry the commands, and the bytes go by the webview's route.
 * - WebView2: the SharedBuffer (E). The page cuts it into slots; a read names its slot, and the
 *   engine writes the window there.
 * - WKWebView and WebKitGTK: the custom scheme (D), one window of at most 1 MiB per request.
 *
 * createDesktopTransport() asks the host which one this webview has.
 */
import { isBlob } from '../../../utils/is-file';
import { BmError, errorOfReply } from './errors';
import { MAX_SCHEME_PIECE, SlotPool, parseFramedBody, windowUrl } from './framing';
import type {
  BmEngineEvent,
  BmFileRef,
  BmFileSource,
  BmOpenOptions,
  BmPieceReply,
  BmPieceRequest,
  BmTransport,
  BmWritePiece,
} from './types';

type Json = Record<string, unknown>;

/** What the desktop host puts on window (src-bin/bitsmixer/Bindings.h) */
export interface BmHostWindow {
  __bmInfo(): Promise<Json>;
  __bmCommand(cmd: Json): Promise<Json>;
  __bmRead?(req: Json): Promise<BmPieceReply>;
  __bmCancel(rid: number): Promise<Json>;
  __bmOpenFile(path: string): Promise<Json>;
  /**
   * Documents' files (HOST.md "Documents"): { op: "open", path, writable, create },
   * { op: "work", doc, docPath, create }, { op: "workList" }, { op: "workMeta", doc, meta },
   * { op: "workRemove", doc, docPath, keepMeta? }, { op: "base", doc, docPath },
   * { op: "workMove", doc, docPath, to }, { op: "close", file }. A working copy is the document's
   * id's and its file's (docPath, "" for none): the host names it by the file's real path.
   * The chain library: { op: "library", action, ... } (`@shared/tools/bitsmixer/library/store`),
   * answered { ok: true, reply }
   */
  __bmDocFile?(req: Json): Promise<Json>;
  /**
   * Show in folder (bindings 2): { path, doc?, docPath?, folder? }. The host opens its file
   * manager with the file selected, only for a path it knows (a file picked, handed over or saved
   * to this session, one a node of the document writes to, an approved link); any other is refused
   * (`not-approved`). `folder: true` opens a folder a node writes to
   */
  __bmReveal?(req: Json): Promise<Json>;
  /** Files dragged over the window: how many, and nothing the host would ask a disk for */
  __bmGivenFiles?(from: 'drag'): Promise<{ ok: boolean; files: { path: string; name: string }[] }>;
  /** Files the user dropped or pasted, by their paths (HOST.md, "Files without a path") */
  __bmGivenFiles?(from: 'drop' | 'clipboard' | 'posted'): Promise<{
    ok: boolean;
    files: { path: string; name: string; folder: boolean; size: number; temporary: boolean }[];
  }>;
  __bmSharedInit?(): Promise<Json>;
  __bineyeBm?: { onEvent(e: BmEngineEvent): void };
  chrome?: {
    webview?: {
      addEventListener(
        type: 'sharedbufferreceived',
        fn: (e: { additionalData?: Json; getBuffer(): ArrayBuffer }) => void
      ): void;
      postMessageWithAdditionalObjects?(message: Json, objects: readonly File[]): void;
    };
  };
}

/** The shared buffer's slot: 4 MiB, so a 64 MiB buffer holds 16 windows in flight */
export const SHARED_SLOT = 4 << 20;

/**
 * The version of the host's bindings this page uses (HOST.md, "The page and the host"): the
 * host's `kBindingsVersion` (src-bin/bitsmixer/Bindings.h), raised with it. 3: the
 * host's engine takes a patched input, which this page sends for a large Input value's edits.
 * 4: the working copies are named by the document's file (`docPath`), and `workMove`.
 * 5: the chain library (`library`). 7: `__bmCommand` takes `valueWrite`.
 * 8: `docCompact` in steps. 9: `__bmDocFile`'s `take`, and `__bmGivenFiles`.
 * 10: a linked or a picked file's bytes for the page (`resolve` with `read`, `head` with `whole`)
 * 11: `docCheck`. 12: a document's `.env` file (`secretsRead` and its like)
 * 13: the secrets on this device (`bmDeviceSecrets`). 14: `secretsOpen`, `secretsSeal`, `secretsLock`
 */
export const BM_HOST_BINDINGS = 14;

/** How the host's bindings compare with this page's: the same, older (or without a version), newer */
export type HostMatch = 'same' | 'older' | 'newer';

/** The host's bindings against this page's, from its `__bmInfo` (`bindings`) */
export function hostMatchOf(info: Record<string, unknown>): HostMatch {
  const v = info.bindings;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < BM_HOST_BINDINGS) return 'older';
  return v > BM_HOST_BINDINGS ? 'newer' : 'same';
}

/** Asks the desktop host which bindings it has; 'same' outside the desktop */
export async function hostMatch(win: unknown = globalThis): Promise<HostMatch> {
  if (!hasDesktopHost(win)) return 'same';
  try {
    return hostMatchOf(await win.__bmInfo());
  } catch {
    return 'older';
  }
}

/** True when the page runs in the desktop host */
export function hasDesktopHost(win: unknown = globalThis): win is BmHostWindow {
  return typeof (win as BmHostWindow).__bmCommand === 'function';
}

/** The host's events, to every transport's listeners */
function eventHub(win: BmHostWindow): { add(fn: (e: BmEngineEvent) => void): () => void } {
  const listeners = new Set<(e: BmEngineEvent) => void>();
  win.__bineyeBm = {
    onEvent(e: BmEngineEvent) {
      for (const l of [...listeners]) l(e);
    },
  };
  return {
    add(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** Whole groups of base64, so that no piece but the last ends in padding */
const TAKEN_PIECE = 3 << 20;

/** The browser's own encoder: a page's loop over the bytes is several times slower */
function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = reader.result as string;
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('the file can’t be read'));
    reader.readAsDataURL(blob);
  });
}

abstract class DesktopTransport implements BmTransport {
  abstract readonly kind: string;
  abstract readonly maxPiece: number;
  protected readonly win: BmHostWindow;
  private readonly hub: { add(fn: (e: BmEngineEvent) => void): () => void };

  constructor(win: BmHostWindow) {
    this.win = win;
    this.hub = eventHub(win);
  }

  command(cmd: Json): Promise<Json> {
    return this.win.__bmCommand(cmd);
  }

  abstract piece(req: BmPieceRequest): Promise<{ reply: BmPieceReply; bytes: Uint8Array }>;

  async write(req: BmWritePiece): Promise<BmPieceReply> {
    const reply = await this.command({ cmd: 'valueWrite', ...req });
    return reply as unknown as BmPieceReply;
  }

  secrets(rid: number, cmd: Json): Promise<Json> {
    return this.command({ ...cmd, rid });
  }

  cancel(rid: number): void {
    void this.win.__bmCancel(rid);
  }

  onEvent(listener: (e: BmEngineEvent) => void): () => void {
    return this.hub.add(listener);
  }

  async openFile(source: string | BmFileSource, options: BmOpenOptions = {}): Promise<BmFileRef> {
    if (typeof source !== 'string') return this.takeFile(source);
    const r = options.writable
      ? await docFile(this.win, { op: 'open', path: source, writable: true })
      : await this.win.__bmOpenFile(source);
    const err = errorOfReply(r);
    if (err) throw err;
    return { file: String(r.file), size: Number(r.size), writable: r.writable === true };
  }

  /**
   * A dropped or a pasted file: the webview gives the page its bytes and no path, so they go to the
   * host in pieces, into a file of its own that ends with the engine's use of it
   */
  private async takeFile(source: BmFileSource): Promise<BmFileRef> {
    const file = isBlob(source) ? source : await source.getFile();
    let id = '';
    for (let at = 0; ; at += TAKEN_PIECE) {
      const last = at + TAKEN_PIECE >= file.size;
      try {
        const data = await base64Of(file.slice(at, at + TAKEN_PIECE));
        const r = await docFile(this.win, { op: 'take', id, data, last });
        if (last) return { file: String(r.file), size: Number(r.size), writable: false };
        id = String(r.id);
      } catch (error) {
        // The host gave it up itself when its own write failed
        if (id) await docFile(this.win, { op: 'take', id, drop: true }).catch(() => undefined);
        throw error;
      }
    }
  }

  async closeFile(file: string): Promise<void> {
    await docFile(this.win, { op: 'close', file });
  }

  async runningEngine(): Promise<{ pid: number; startMs: number; starts: number } | null> {
    const info = await this.win.__bmInfo();
    const pid = Number(info.pid);
    if (info.running !== true || !(pid > 0)) return null;
    return { pid, startMs: Number(info.lastStartMs) || 0, starts: Number(info.starts) || 0 };
  }

  dispose(): void {
    this.win.__bineyeBm = undefined;
  }
}

/** WebView2: the SharedBuffer (E) */
export class SharedBufferTransport extends DesktopTransport {
  readonly kind = 'shared-buffer';
  readonly maxPiece: number;
  private readonly buffer: ArrayBuffer;
  private readonly slots: SlotPool;

  private constructor(win: BmHostWindow, buffer: ArrayBuffer) {
    super(win);
    this.buffer = buffer;
    this.slots = new SlotPool(buffer.byteLength, Math.min(SHARED_SLOT, buffer.byteLength));
    this.maxPiece = this.slots.slotSize;
  }

  static async create(win: BmHostWindow, timeoutMs = 5000): Promise<SharedBufferTransport> {
    const webview = win.chrome?.webview;
    if (!webview || !win.__bmSharedInit || !win.__bmRead) {
      throw new BmError('unavailable', 'no WebView2 shared buffer here');
    }
    const received = new Promise<ArrayBuffer>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new BmError('unavailable', 'the shared buffer never came')),
        timeoutMs
      );
      webview.addEventListener('sharedbufferreceived', e => {
        if (e.additionalData && e.additionalData.bineyeBm) {
          clearTimeout(timer);
          resolve(e.getBuffer());
        }
      });
    });
    const r = await win.__bmSharedInit();
    const err = errorOfReply(r);
    if (err) throw err;
    return new SharedBufferTransport(win, await received);
  }

  async piece(req: BmPieceRequest): Promise<{ reply: BmPieceReply; bytes: Uint8Array }> {
    const slot = await this.slots.acquire();
    try {
      const dst = this.slots.offsetOf(slot);
      const read = this.win.__bmRead?.bind(this.win);
      if (!read) throw new BmError('unavailable', 'no __bmRead binding');
      const reply = await read({ ...req, dst, cap: this.slots.slotSize });
      let bytes = new Uint8Array(0);
      if (reply.ok && reply.outcome === 'value') {
        const n = reply.length ?? 0;
        if (n > this.slots.slotSize) throw new BmError('transport', 'a reply larger than its slot');
        // Copied out before the slot is given back
        bytes = new Uint8Array(this.buffer, dst, n).slice();
      }
      return { reply, bytes };
    } finally {
      this.slots.release(slot);
    }
  }
}

/** WKWebView and WebKitGTK: the custom scheme (D) */
export class SchemeTransport extends DesktopTransport {
  readonly kind = 'scheme';
  readonly maxPiece = MAX_SCHEME_PIECE;

  async piece(req: BmPieceRequest): Promise<{ reply: BmPieceReply; bytes: Uint8Array }> {
    let body: ArrayBuffer;
    try {
      const res = await fetch(windowUrl(req), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      body = await res.arrayBuffer();
    } catch (error) {
      throw new BmError('transport', `the custom scheme failed: ${String(error)}`);
    }
    try {
      return parseFramedBody(body);
    } catch (error) {
      throw new BmError('transport', String(error));
    }
  }
}

/** A document file operation of the desktop host (`__bmDocFile`); its error thrown as BmError */
export async function docFile(win: unknown, req: Json): Promise<Json> {
  const w = win as BmHostWindow;
  if (!w.__bmDocFile) throw new BmError('unavailable', 'this desktop host opens no documents');
  const r = await w.__bmDocFile(req);
  const err = errorOfReply(r);
  if (err) throw err;
  return r;
}

/**
 * Show in folder on the desktop (`__bmReveal`): the file manager opens with the file selected. A
 * path the host doesn't know is refused there, and thrown here as BmError (`not-approved`)
 */
export async function revealFile(
  win: unknown,
  req: { path: string; doc?: string; docPath?: string | null; folder?: boolean }
): Promise<void> {
  const w = win as BmHostWindow;
  if (!w.__bmReveal) throw new BmError('unavailable', 'this desktop host shows no folders');
  const r = await w.__bmReveal({ ...req, docPath: req.docPath ?? '' });
  const err = errorOfReply(r);
  if (err) throw err;
}

/** The transport of the desktop host this page runs in */
export async function createDesktopTransport(
  win: unknown = globalThis
): Promise<SharedBufferTransport | SchemeTransport> {
  if (!hasDesktopHost(win)) throw new BmError('unavailable', 'not in the desktop host');
  const info = await win.__bmInfo();
  if (info.route === 'shared-buffer') return SharedBufferTransport.create(win);
  return new SchemeTransport(win);
}
