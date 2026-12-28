/**
 * BitsMixer's client: the one interface the UI uses, over any transport (docs/en/architecture/
 * bitsmixer/HOST.md, "The client API").
 *
 * - load and edit send the graph; request asks for a window of a node's output and gives its
 *   bytes; status, and the events, give each node's state and progress.
 * - A window larger than the transport carries in one piece is asked as a series of pieces (bulk
 *   never goes as one large reply, 14.5.1).
 * - When the engine stops (a crash, a kill, a limit), every pending request ends with a BmError
 *   of code "engine-gone", and the page stays usable. The next call starts a new engine: the
 *   client sends it the graph and the edits again first, and says so with a "restart" event.
 * - Documents (DOCUMENT.md): docOpen, docCreate, docSave, docCompact over files the
 *   transport opened writable. The documents open are opened again in a new engine before the
 *   graph (whose embedded sources read from them), a created one as opened: its first save made
 *   it a container.
 */
import { BmError, errorOfReply } from './errors';
import { splitWindow } from './framing';
import { sha256 } from '../../../format/bitsmixer/sha256';
import { bytesToHex, hexToBytes } from '../../../utils/hex';
import type {
  BmClientEvent,
  BmDocCheckAt,
  BmDocChecked,
  BmDocCompactWatch,
  BmDocInfo,
  BmDocOpened,
  BmDocSaveSpec,
  BmDocSaved,
  BmEdit,
  BmEngineEvent,
  BmFileRef,
  BmFileSource,
  BmGoneReason,
  BmGraph,
  BmInputValue,
  BmNodeState,
  BmNodeStatus,
  BmOpenOptions,
  BmRequest,
  BmRequestOptions,
  BmTransport,
  BmWindow,
  BmWritten,
} from './types';

interface Pending {
  node: string;
  cancel: () => void;
  reject: (e: BmError) => void;
}

/** Each byte's two hex digits, for the commands that carry bytes as hex */
const HEX = Array.from({ length: 256 }, (_, b) => b.toString(16).padStart(2, '0'));
const CONTENT_PIECE = 64 * 1024;
/** A compaction that is followed writes this much between two answers */
const COMPACT_STEP = 16 << 20;
type ContentRef = Extract<BmInputValue, { content: unknown }>;

interface StagedInput {
  reference: ContentRef;
  bytes: Uint8Array;
  uploading?: Promise<void>;
  recent: number;
}

function concat(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0];
  const n = parts.reduce((s, p) => s + p.byteLength, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}

export class BmClient {
  private readonly transport: BmTransport;
  private readonly listeners = new Set<(e: BmClientEvent) => void>();
  private readonly unsubscribe: () => void;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private graph: BmGraph | null = null;
  /** The edit commands since `graph`, each sent again as it was */
  private edits: ({ edit: BmEdit } | { edits: BmEdit[] })[] = [];
  private gen = 0;
  private needsReplay = false;
  private replaying: Promise<void> | null = null;
  private enginePid = 0;
  private restartCount = 0;
  private disposed = false;
  /** The documents open in the engine: opened again, in order, before a replayed graph */
  private readonly docs = new Map<string, { file: string; writable: boolean }>();
  private readonly content = new Map<string, StagedInput>();

  constructor(transport: BmTransport) {
    this.transport = transport;
    this.unsubscribe = transport.onEvent(e => this.onEngineEvent(e));
  }

  /** The transport's name ("shared-buffer", "scheme", ...) */
  get route(): string {
    return this.transport.kind;
  }

  /** The graph's generation the engine last answered with */
  get generation(): number {
    return this.gen;
  }

  get restarts(): number {
    return this.restartCount;
  }

  /** The number of requests not finished yet */
  get pendingCount(): number {
    return this.pending.size;
  }

  on(listener: (e: BmClientEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Sends a new graph; its generation */
  async load(graph: BmGraph): Promise<number> {
    await this.ready();
    const r = await this.command({ cmd: 'load', graph });
    this.graph = JSON.parse(JSON.stringify(graph)) as BmGraph;
    this.edits = [];
    this.gen = Number(r.generation);
    return this.gen;
  }

  /** One edit; the new generation. A refused edit throws, and the graph stays as it was. */
  async edit(edit: BmEdit): Promise<number> {
    return this.sendEdits({ edit });
  }

  /**
   * Edits in order as one: the engine never has the graph between two of them. One new generation,
   * or, with one of them refused, a throw and the graph as it was
   */
  async editAll(edits: BmEdit[]): Promise<number> {
    return this.sendEdits({ edits });
  }

  private async sendEdits(sent: { edit: BmEdit } | { edits: BmEdit[] }): Promise<number> {
    if (!this.graph) throw new BmError('bad-command', 'no graph loaded');
    await this.ready();
    const r = await this.command({ cmd: 'edit', ...sent });
    this.edits.push(JSON.parse(JSON.stringify(sent)) as typeof sent);
    this.gen = Number(r.generation);
    return this.gen;
  }

  /** Every node's state and progress, or only these nodes' */
  async status(
    nodes?: string[]
  ): Promise<{ generation: number; nodes: Record<string, BmNodeStatus> }> {
    await this.ready();
    const r = await this.command(nodes ? { cmd: 'status', nodes } : { cmd: 'status' });
    return { generation: Number(r.generation), nodes: r.nodes as Record<string, BmNodeStatus> };
  }

  /** The user stopped the work: the cancels must not wait for a long call (BmTransport) */
  enforceCancels(): void {
    this.transport.enforceCancels?.();
  }

  /** Cancels every pending read of a node, whoever asked it */
  cancelReads(node: string): void {
    for (const p of [...this.pending.values()]) if (p.node === node) p.cancel();
  }

  /** Cancel requests under an instance or an inner path. */
  async cancelNode(node: string): Promise<void> {
    await this.ready();
    await this.command({ cmd: 'cancelNode', node });
  }

  /** The engine's memory and spill numbers */
  async stats(): Promise<Record<string, unknown>> {
    await this.ready();
    return this.command({ cmd: 'stats' });
  }

  /** Stage generated text outside the graph. The engine's store owns its chunked copy. */
  async stageText(bytes: Uint8Array): Promise<ContentRef> {
    const digest = globalThis.crypto?.subtle
      ? new Uint8Array(
          await globalThis.crypto.subtle.digest(
            'SHA-256',
            bytes.buffer instanceof ArrayBuffer
              ? (bytes as Uint8Array<ArrayBuffer>)
              : new Uint8Array(bytes)
          )
        )
      : null;
    const hash = digest ? Array.from(digest, byte => HEX[byte]).join('') : sha256(bytes);
    const id = 'report-' + hash;
    await this.ready();
    const existing = this.content.get(id);
    if (existing) {
      existing.recent = Date.now();
      await existing.uploading;
      return existing.reference;
    }
    const reference: ContentRef = { content: { id, hash }, valueType: 'text' };
    const item = {
      reference,
      bytes,
      uploading: this.uploadContent(reference, bytes),
      recent: Date.now(),
    };
    this.content.set(id, item);
    try {
      await item.uploading;
      item.recent = Date.now();
      return reference;
    } catch (error) {
      this.content.delete(id);
      throw error;
    }
  }

  private async uploadContent(reference: ContentRef, bytes: Uint8Array) {
    let at = 0;
    do {
      const end = Math.min(bytes.length, at + CONTENT_PIECE);
      const hex = bytesToHex(bytes.subarray(at, end));
      await this.command({
        cmd: 'stageInput',
        ...reference.content,
        at,
        hex,
        last: end === bytes.length,
      });
      at = end;
    } while (at < bytes.length);
  }

  /**
   * The current graph supersedes the older replay log, so the log holds only the edits since the
   * last settle, not every value an input had. Retain its staged input bytes for replay.
   */
  checkpoint(graph: BmGraph, waiting: ReadonlySet<string>): void {
    this.graph = graph;
    this.edits = [];
    if (!this.content.size) return;
    const used = new Set(waiting);
    for (const nodes of [
      graph.nodes,
      ...Object.values(graph.chains ?? {}).map(chain => chain.nodes),
    ]) {
      for (const node of Object.values(nodes))
        if (node.type === 'input' && 'content' in node.value) used.add(node.value.content.id);
    }
    for (const [id, item] of this.content) {
      if (used.has(id)) continue;
      // The upload can be in flight while an unrelated graph edit settles.
      void item.uploading?.then(
        () => {
          if (this.content.get(id) !== item || Date.now() - item.recent < 2500) return;
          this.content.delete(id);
          void this.command({ cmd: 'releaseInput', id }).catch(() => undefined);
        },
        () => undefined
      );
    }
  }

  /** A small window of an already authorized file or document source, without a graph input. */
  async readInputBytes(
    value: Extract<BmInputValue, { file: string } | { entry: unknown }>,
    at: number,
    length: number
  ): Promise<Uint8Array> {
    await this.ready();
    const result = await this.command({ cmd: 'readInputBytes', value, at, length });
    if (typeof result.hex !== 'string') throw new BmError('bad-command', 'No input bytes');
    return hexToBytes(result.hex);
  }

  /**
   * Opens a file the user picked, for an input node ({ file: ref.file }): a path on the desktop, a
   * File or an OPFS file handle on the web
   */
  async openFile(source: string | BmFileSource, options?: BmOpenOptions): Promise<BmFileRef> {
    if (!this.transport.openFile) throw new BmError('unavailable', 'this host opens no files');
    return this.transport.openFile(source, options);
  }

  /** Forgets a file: the engine closes it (a document using it must be closed first) */
  async closeFile(file: string): Promise<void> {
    if (this.transport.closeFile) await this.transport.closeFile(file);
    else await this.command({ cmd: 'closeFile', file });
  }

  // ---- documents ----------------------------------------------------------------------------

  /** Opens the container in a file the transport opened: its manifest's text and its entries */
  async docOpen(doc: string, file: string, writable: boolean): Promise<BmDocOpened> {
    await this.ready();
    const r = await this.command({ cmd: 'docOpen', doc, file, writable });
    this.docs.set(doc, { file, writable });
    return r as unknown as BmDocOpened;
  }

  /** A new, empty container in a writable file; nothing is in it until its first save */
  async docCreate(doc: string, file: string): Promise<void> {
    await this.ready();
    await this.command({ cmd: 'docCreate', doc, file });
    this.docs.set(doc, { file, writable: true });
  }

  /** Appends a save to a document and commits it */
  async docSave(doc: string, spec: BmDocSaveSpec): Promise<BmDocSaved> {
    await this.ready();
    return (await this.command({ cmd: 'docSave', doc, ...spec })) as unknown as BmDocSaved;
  }

  /**
   * Writes a document's live entries and `spec` into an empty writable file, open as `into`. With a
   * `watch` it goes in steps: each says how far it is, and the signal stops it at the next one
   */
  async docCompact(
    doc: string,
    into: string,
    file: string,
    spec: BmDocSaveSpec,
    watch?: BmDocCompactWatch
  ): Promise<BmDocSaved> {
    await this.ready();
    const step = watch && { step: COMPACT_STEP };
    let r = await this.command({ cmd: 'docCompact', doc, into, file, ...spec, ...step });
    try {
      while (r.more === true) {
        watch?.progress?.(Number(r.done), Number(r.total));
        watch?.signal?.throwIfAborted();
        await this.ready();
        r = await this.command({ cmd: 'docCompactMore', into, ...step });
      }
    } catch (error) {
      await this.command({ cmd: 'docClose', doc: into }).catch(() => undefined);
      throw error;
    }
    this.docs.set(into, { file, writable: true });
    return r as unknown as BmDocSaved;
  }

  /** An entry's bytes, unmasked, into a writable file (Save the data as a file) */
  async docExport(doc: string, entry: string, mask: string | null, file: string): Promise<number> {
    await this.ready();
    const r = await this.command({ cmd: 'docExport', doc, entry, mask, file });
    return Number(r.written);
  }

  /**
   * Bytes into a writable file at an offset (a text the page makes, saved a chunk at a time): at 0
   * the file is emptied first; `last` flushes it
   */
  async fileWrite(file: string, at: number, bytes: Uint8Array, last: boolean): Promise<number> {
    await this.ready();
    const hex = bytesToHex(bytes);
    const r = await this.command({ cmd: 'fileWrite', file, at, hex, last });
    return Number(r.written);
  }

  /**
   * A step of comparing an entry's bytes with what was stored: `after` is what the step before
   * answered, and may have been read from another document that has the same entry
   */
  async docCheck(
    doc: string,
    entry: string,
    step: number,
    after?: BmDocCheckAt
  ): Promise<BmDocChecked> {
    await this.ready();
    const from = after && { at: after.at, crc: after.crc };
    const r = await this.command({ cmd: 'docCheck', doc, entry, step, ...from });
    const at = { at: Number(r.at), crc: Number(r.crc) };
    return r.more === true ? at : { ...at, damaged: r.damaged === true };
  }

  async docInfo(doc: string): Promise<BmDocInfo> {
    await this.ready();
    return (await this.command({ cmd: 'docInfo', doc })) as unknown as BmDocInfo;
  }

  /**
   * Closes a document. A graph the engine still has goes on reading it, which keeps its file open;
   * with `letGo` the file is free at once, and that graph's nodes can't read it any more
   */
  async docClose(doc: string, letGo = false): Promise<void> {
    this.docs.delete(doc);
    await this.ready();
    if (letGo) await this.command({ cmd: 'docClose', doc, keep: true });
    await this.command({ cmd: 'docClose', doc });
  }

  /** A file's quick fingerprint (bitsmixer-sources.md 2.2): "blake3:<hex>" and its size */
  async fileQuick(file: string): Promise<{ size: number; quick: string }> {
    await this.ready();
    const r = await this.command({ cmd: 'fileQuick', file });
    return { size: Number(r.size), quick: String(r.quick) };
  }

  /** The linked snapshot's cache identity, without reading any file bytes. */
  async fileStamp(file: string): Promise<string> {
    await this.ready();
    const r = await this.command({ cmd: 'fileStamp', file });
    return String(r.stamp);
  }

  /**
   * A window of a node's output: [offset, offset + length), shorter where the value ends. Cut
   * into the transport's pieces when it's larger than one.
   */
  request(
    node: string,
    port: string | undefined,
    offset: number,
    length: number,
    options: BmRequestOptions = {}
  ): BmRequest {
    const pieces = splitWindow(offset, length, this.transport.maxPiece);
    return this.track(node, options.signal, async nextRid => {
      await this.ready();
      const parts: Uint8Array[] = [];
      let size: number | null = null;
      let state: BmNodeState = 'idle';
      let cut: BmWindow['cut'];
      let repeat: BmWindow['repeat'];
      let lift: BmWindow['lift'];
      let formats: BmWindow['formats'];
      for (const p of pieces) {
        const { reply, bytes } = await this.transport.piece({
          rid: nextRid(),
          node,
          port,
          offset: p.offset,
          length: p.length,
          priority: options.priority,
          pin: options.pin,
          ...(options.format ? { format: true } : {}),
          ...(options.item ? { item: options.item } : {}),
          ...(options.pass ? { pass: options.pass } : {}),
        });
        const err = errorOfReply(reply);
        if (err) {
          if (err.code === 'engine-gone') this.markGone();
          throw err;
        }
        parts.push(bytes);
        size = typeof reply.size === 'number' && reply.size >= 0 ? reply.size : null;
        state = reply.state ?? 'done';
        cut = reply.cut;
        repeat = reply.repeat;
        lift = reply.lift;
        formats = reply.formats ?? formats;
        if (bytes.byteLength < p.length) break; // the value ends here
      }
      return {
        bytes: concat(parts),
        offset,
        size,
        state,
        cut,
        ...(repeat ? { repeat } : {}),
        ...(lift ? { lift } : {}),
        ...(formats ? { formats } : {}),
      };
    });
  }

  /**
   * Has the engine write a stretch of a node's output, [offset, offset + length), into a file opened
   * to save into, at `into.at`: the file is cut there first, so a stretch written again replaces what
   * its first try left. `into.last` flushes the file, and may come with a length of 0. Nothing is
   * written any more once this has settled, unless the engine stopped
   */
  writeValue(
    node: string,
    port: string | undefined,
    offset: number,
    length: number,
    into: { file: string; at: number; last?: boolean },
    options: Pick<BmRequestOptions, 'priority' | 'signal' | 'item' | 'pass'> = {}
  ): Promise<BmWritten> {
    const { priority, signal, item, pass } = options;
    return this.track(node, signal, async nextRid => {
      await this.ready();
      const rid = nextRid();
      const reply = await this.transport.write({
        rid,
        node,
        offset,
        length,
        ...into,
        ...(port === undefined ? {} : { port }),
        ...(priority === undefined ? {} : { priority }),
        ...(item === undefined ? {} : { item }),
        ...(pass === undefined ? {} : { pass }),
      });
      const err = errorOfReply(reply);
      if (err) {
        if (err.code === 'engine-gone') this.markGone();
        throw err;
      }
      const size = typeof reply.size === 'number' && reply.size >= 0 ? reply.size : null;
      return { written: Number(reply.written), size };
    }).result;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    this.failPending('exit');
    this.transport.dispose();
  }

  // ---- internals ------------------------------------------------------------------------------

  /**
   * A request under way: its cancel, and its end when the engine stops. `work` takes the id of each
   * call it makes from `nextRid`, which throws once the request is cancelled
   */
  private track<T>(
    node: string,
    signal: AbortSignal | undefined,
    work: (nextRid: () => number) => Promise<T>
  ): { id: number; result: Promise<T>; cancel: () => void } {
    const id = this.nextId++;
    let cancelled = false;
    let currentRid = 0;
    let rejectGone: (e: BmError) => void = () => undefined;
    const gone = new Promise<never>((_, reject) => {
      rejectGone = reject;
    });
    // An unhandled rejection of `gone` alone would be reported: the race below handles it
    gone.catch(() => undefined);
    const cancel = (): void => {
      if (cancelled) return;
      cancelled = true;
      if (currentRid) this.transport.cancel(currentRid);
    };
    this.pending.set(id, { node, cancel, reject: e => rejectGone(e) });
    const nextRid = () => {
      if (cancelled) throw new BmError('cancelled', 'the request was cancelled');
      return (currentRid = this.nextId++);
    };
    const result = Promise.race([work(nextRid), gone]).finally(() => {
      this.pending.delete(id);
      signal?.removeEventListener('abort', cancel);
    });
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel);
    return { id, result, cancel };
  }

  private emit(e: BmClientEvent): void {
    for (const l of [...this.listeners]) {
      try {
        l(e);
      } catch (error) {
        // A listener's bug must not stop the others
        console.error('bitsmixer: a listener threw', error);
      }
    }
  }

  private async command(cmd: Record<string, unknown>): Promise<Record<string, unknown>> {
    const r = await this.transport.command(cmd);
    const err = errorOfReply(r);
    if (err) {
      if (err.code === 'engine-gone') this.markGone();
      throw err;
    }
    return r;
  }

  private markGone(): void {
    this.needsReplay = true;
  }

  private failPending(reason: BmGoneReason): void {
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) {
      p.reject(new BmError('engine-gone', `the engine stopped (${reason})`, { reason }));
    }
  }

  private onEngineEvent(e: BmEngineEvent): void {
    if (e.event === 'status') {
      this.emit({ type: 'status', generation: e.generation, nodes: e.nodes });
      return;
    }
    if (e.state === 'gone') {
      this.markGone();
      this.failPending(e.reason);
      this.emit({ type: 'engine-gone', reason: e.reason, exitCode: e.exitCode, detail: { ...e } });
      return;
    }
    if (e.state === 'started') {
      // Another engine than the one that has our graph: it needs the graph again. Unless a
      // replay is under way: it's the replay's own commands that started this engine (a
      // transport that starts its engine as the first command comes, as the worker's does)
      if (this.enginePid && e.pid !== this.enginePid && !this.replaying) this.needsReplay = true;
      this.enginePid = e.pid;
      this.emit({ type: 'engine-started', pid: e.pid, startMs: e.startMs, starts: e.starts });
    }
  }

  /**
   * An engine already running when this client connected (a page reloaded in a host that kept it):
   * it's this client's engine, as if it had said it started. It holds no graph of this page's: the
   * first load sends one, and a later engine of another pid needs this page's graph again, as any
   * restart does. An engine this client already heard of is left as it is
   */
  noteRunning(engine: { pid: number; startMs: number; starts: number }): void {
    if (this.enginePid) return;
    this.enginePid = engine.pid;
    this.emit({
      type: 'engine-started',
      pid: engine.pid,
      startMs: engine.startMs,
      starts: engine.starts,
    });
  }

  /** Sends the graph and its edits again to a new engine, once, before anything else */
  private ready(): Promise<void> {
    if (!this.needsReplay) return this.replaying ?? Promise.resolve();
    if (!this.replaying) {
      this.needsReplay = false;
      this.replaying = this.replay().finally(() => {
        this.replaying = null;
      });
    }
    return this.replaying;
  }

  private async replay(): Promise<void> {
    if (!this.graph && !this.docs.size) return;
    try {
      // The documents first: the graph's embedded sources read from them
      for (const [doc, d] of this.docs) {
        await this.command({ cmd: 'docOpen', doc, file: d.file, writable: d.writable });
      }
      for (const { reference, bytes } of this.content.values())
        await this.uploadContent(reference, bytes);
      if (!this.graph) return;
      let r = await this.command({ cmd: 'load', graph: this.graph });
      for (const sent of this.edits) r = await this.command({ cmd: 'edit', ...sent });
      const before = this.gen;
      this.gen = Number(r.generation);
      this.restartCount++;
      this.emit({
        type: 'restart',
        restarts: this.restartCount,
        replayed: 1 + this.edits.length,
        before,
        generation: this.gen,
      });
    } catch (error) {
      this.needsReplay = true;
      throw error;
    }
  }
}
