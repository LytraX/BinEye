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
 * - With `waitsAfterStops`, for a page whose views ask again by themselves: what ends each engine
 *   that is asked for it waits, and what is worked out from it, until the graph is another one or
 *   `resume` is called; a "failing" event names it (stop-suspects.ts).
 * - Documents (DOCUMENT.md): docOpen, docCreate, docSave, docCompact over files the
 *   transport opened writable. The documents open are opened again in a new engine before the
 *   graph (whose embedded sources read from them). One that no save has answered for is made anew
 *   only when its file has no container in it: a save can be written and its answer lost.
 */
import { BmError, errorOfReply, heldBackError, isHeldBack, type BmErrorCode } from './errors';
import { splitWindow } from './framing';
import { StopSuspects, type Asked, type OpenCall } from './stop-suspects';
import { ValueNeeds } from './value-needs';
import type {
  DocumentSecretsBlock,
  DocumentSecretsError,
  OpenedSecrets,
  OpenSecrets,
  SealedSecrets,
  SealSecrets,
  SecretsRefusal,
} from '../document-secrets';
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

interface OpenDoc {
  file: string;
  writable: boolean;
  /** No save has answered: its file may have no container yet, or a part of one */
  unsaved?: boolean;
}

interface Pending {
  node: string;
  call: OpenCall;
  cancel: () => void;
  reject: (e: BmError) => void;
}

/** The ids of a request's calls to the engine, for its cancel; both throw once the request is over */
interface CallIds {
  next(): number;
  /** No call is under way */
  none(): void;
  /** Whether that call is under way */
  has(rid: number): boolean;
}

/** Each byte's two hex digits, for the commands that carry bytes as hex */
const HEX = Array.from({ length: 256 }, (_, b) => b.toString(16).padStart(2, '0'));
const CONTENT_PIECE = 64 * 1024;
/** A compaction or an export that is followed writes this much between two answers */
const WRITE_STEP = 16 << 20;
/** How often a cancel is sent until the engine answers */
const CANCEL_AGAIN_MS = 300;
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

/** The errors that an engine gave after it did what it was asked */
const ANSWERS: ReadonlySet<BmErrorCode> = new Set([
  'op-error',
  'refused',
  'bad-command',
  'document',
]);

/** What the engine says of a file without a whole container in it (container.cpp) */
const NO_CONTAINER: ReadonlySet<string | undefined> = new Set([
  'notContainer',
  'notBitsMixer',
  'noDirectory',
  // A file embedded by a first save that was cut short can have a directory of its own
  'badDirectory',
  'badZip64',
]);

/** The browser's engine says it in a text that it has ready, as it has no memory for another */
const isNoMemory = ({ key, message }: BmError) =>
  key === 'engine.errors.limitNoMemory' || message === 'out of memory';

const cancelledError = () => new BmError('cancelled', 'the request was cancelled');

const askedOf = (
  node: string,
  port: string | undefined,
  offset: number,
  { item, pass, value }: BmRequestOptions
): Asked => ({ node, port, offset, isStep: item !== undefined || pass !== undefined, value });

/** The same for each time that the same is asked */
const askKey = (
  what: string,
  node: string,
  port: string | undefined,
  offset: number,
  { item, pass, value, shown }: BmRequestOptions
) => JSON.stringify([what, node, port, offset, item, pass, value, shown]);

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
  /** The engine has neither the documents nor the graph: another one than the one that had them */
  private needsDocs = false;
  private needsGraph = false;
  private docsAgain: Promise<void> | null = null;
  private graphAgain: Promise<void> | null = null;
  /** How often either was begun: a call from before it says nothing of the engine it's for */
  private begun = 0;
  /** How many engines ended */
  private ended = 0;
  private readonly waitsAfterStops: boolean;
  private readonly stops = new StopSuspects(
    () => this.values(),
    () => this.tellFailing()
  );
  private valuesOf: { graph: BmGraph | null; values: ValueNeeds } | null = null;
  /** What the last "failing" event said */
  private toldFailing = '';
  private stopReason: string | undefined;
  private enginePid = 0;
  private restartCount = 0;
  private disposed = false;
  /** The documents open in the engine: opened again, in order, before a replayed graph */
  private readonly docs = new Map<string, OpenDoc>();
  private readonly content = new Map<string, StagedInput>();

  constructor(transport: BmTransport, options: { waitsAfterStops?: boolean } = {}) {
    this.transport = transport;
    this.waitsAfterStops = options.waitsAfterStops === true;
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

  /** Something ends each engine, and it's still asked for (`waitsAfterStops`) */
  get failing(): boolean {
    return this.stops.isGraphAtFault || this.stops.named.length > 0;
  }

  /** The graph itself ended two engines: only another one is worth sending */
  get graphHeld(): boolean {
    return this.stops.graphHeld;
  }

  /**
   * The node that ends each engine, where a value waits for it: its own, or one before it. `isAll`: where
   * any part of the value does, else its start
   */
  culpritOf(node: string, port?: string, isAll = false): string | null {
    return this.stops.culpritOf({ node, port }, isAll);
  }

  /** The user wants it tried again: what waits is asked, of a new engine */
  resume(): void {
    this.stops.release(true);
  }

  /** As `resume`, and nothing fails until it has ended another engine */
  tryAgain(): void {
    this.stops.release(true, true);
  }

  /** Another graph than the one that ended the engines is to be sent */
  resumeGraph(): void {
    this.stops.graphHeld = false;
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
    if (this.needsGraph && this.stops.replayHeld) {
      // The one before ends each engine: it goes without being sent once more
      this.graph = null;
      this.edits = [];
      this.stops.dropGraph();
    }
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
    // An engine that ended left nothing to cancel
    if (this.needsGraph) return;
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

  private async uploadContent(reference: ContentRef, bytes: Uint8Array, counted = true) {
    let at = 0;
    do {
      const end = Math.min(bytes.length, at + CONTENT_PIECE);
      const hex = bytesToHex(bytes.subarray(at, end));
      const last = end === bytes.length;
      await this.command({ cmd: 'stageInput', ...reference.content, at, hex, last }, counted);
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
    this.stops.graphSettled();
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
    await this.docsReady();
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
    await this.docsReady();
    const r = await this.command({ cmd: 'docOpen', doc, file, writable });
    this.docs.set(doc, { file, writable });
    return r as unknown as BmDocOpened;
  }

  /** A new, empty container in a writable file; nothing is in it until its first save */
  async docCreate(doc: string, file: string): Promise<void> {
    await this.docsReady();
    await this.command({ cmd: 'docCreate', doc, file });
    this.docs.set(doc, { file, writable: true, unsaved: true });
  }

  /** Appends a save to a document and commits it */
  async docSave(doc: string, spec: BmDocSaveSpec): Promise<BmDocSaved> {
    await this.docsReady();
    const r = await this.command({ cmd: 'docSave', doc, ...spec });
    const saved = this.docs.get(doc);
    if (saved) saved.unsaved = false;
    return r as unknown as BmDocSaved;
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
    await this.docsReady();
    const step = watch && { step: WRITE_STEP };
    let r = await this.command({ cmd: 'docCompact', doc, into, file, ...spec, ...step });
    try {
      while (r.more === true) {
        watch?.progress?.(Number(r.done), Number(r.total));
        watch?.signal?.throwIfAborted();
        await this.docsReady();
        r = await this.command({ cmd: 'docCompactMore', into, ...step });
      }
    } catch (error) {
      await this.command({ cmd: 'docClose', doc: into }).catch(() => undefined);
      throw error;
    }
    this.docs.set(into, { file, writable: true });
    return r as unknown as BmDocSaved;
  }

  /**
   * An entry's bytes, unmasked, into a writable file (Save the data as a file), in steps that let
   * other commands go between them. `docOf` gives the document that has the entry, asked at each
   * step, as a save can have put it into another one. The signal stops it at the next step
   */
  async docExport(
    docOf: () => string,
    entry: string,
    mask: string | null,
    file: string,
    watch?: { signal?: AbortSignal; progress?: (written: number) => void }
  ): Promise<number> {
    for (let at = 0; ; ) {
      await this.docsReady();
      watch?.signal?.throwIfAborted();
      const doc = docOf();
      const cmd = { cmd: 'docExport', doc, entry, mask, file, at, step: WRITE_STEP };
      const r = await this.command(cmd).catch((error: unknown) => {
        // A save closed that document as the step was on its way: the same step, where it is now
        if (docOf() === doc) throw error;
        return { written: at, more: true };
      });
      at = Number(r.written);
      if (r.more !== true) return at;
      watch?.progress?.(at);
    }
  }

  /**
   * Bytes into a writable file at an offset (a text the page makes, saved a chunk at a time): at 0
   * the file is emptied first; `last` flushes it
   */
  async fileWrite(file: string, at: number, bytes: Uint8Array, last: boolean): Promise<number> {
    await this.docsReady();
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
    await this.docsReady();
    return (await this.command({ cmd: 'docInfo', doc })) as unknown as BmDocInfo;
  }

  /**
   * Closes a document. A graph the engine still has goes on reading it, which keeps its file open;
   * with `letGo` the file is free at once, and that graph's nodes can't read it any more
   */
  async docClose(doc: string, letGo = false): Promise<void> {
    this.docs.delete(doc);
    await this.docsReady();
    if (letGo) await this.command({ cmd: 'docClose', doc, keep: true });
    await this.command({ cmd: 'docClose', doc });
  }

  /**
   * The secrets that a document keeps with a password (document-secrets.ts). The engine keeps the key
   * until `secretsLock`, which the page calls as it closes the document or opens another one
   */
  async secretsSeal(
    { values, password, old }: SealSecrets,
    options: { signal?: AbortSignal } = {}
  ): Promise<SealedSecrets> {
    const cmd = { cmd: 'secretsSeal', values, ...(password && { password }), ...(old && { old }) };
    return this.secrets(
      cmd,
      ({ block }) => ({ block: block as DocumentSecretsBlock }),
      options.signal
    );
  }

  async secretsOpen(
    { block, password }: OpenSecrets,
    options: { signal?: AbortSignal } = {}
  ): Promise<OpenedSecrets> {
    return this.secrets(
      { cmd: 'secretsOpen', block, password },
      ({ values }) => ({ values: values as Record<string, string> }),
      options.signal
    );
  }

  /** Gives up what is under way too. An engine that ended took its key along */
  async secretsLock(): Promise<void> {
    await this.command({ cmd: 'secretsLock' });
  }

  private async secrets<T>(
    cmd: Record<string, unknown>,
    read: (reply: Record<string, unknown>) => T,
    signal?: AbortSignal
  ): Promise<T | SecretsRefusal> {
    if (signal?.aborted) return { error: 'cancelled' };
    const rid = this.nextId++;
    let over = false;
    const cancel = () => this.cancelCall(rid, { has: () => !over });
    signal?.addEventListener('abort', cancel);
    try {
      const reply = await this.command(cmd, true, () => this.transport.secrets(rid, cmd));
      return 'refused' in reply ? { error: reply.refused as DocumentSecretsError } : read(reply);
    } catch (error) {
      if (!(error instanceof BmError)) throw error;
      if (error.code === 'cancelled') return { error: 'cancelled' };
      if (isNoMemory(error)) return { error: 'noMemory' };
      throw error;
    } finally {
      over = true;
      signal?.removeEventListener('abort', cancel);
    }
  }

  /** A file's quick fingerprint (bitsmixer-sources.md 2.2): "blake3:<hex>" and its size */
  async fileQuick(file: string): Promise<{ size: number; quick: string }> {
    await this.docsReady();
    const r = await this.command({ cmd: 'fileQuick', file });
    return { size: Number(r.size), quick: String(r.quick) };
  }

  /** The linked snapshot's cache identity, without reading any file bytes. */
  async fileStamp(file: string): Promise<string> {
    await this.docsReady();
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
    const key = askKey('request', node, port, offset, options);
    const call = this.stops.begin(key, askedOf(node, port, offset, options), options.now);
    return this.track(node, call, options.signal, async rids => {
      await this.turn(call);
      const parts: Uint8Array[] = [];
      let size: number | null = null;
      let state: BmNodeState = 'idle';
      let cut: BmWindow['cut'];
      let repeat: BmWindow['repeat'];
      let lift: BmWindow['lift'];
      let formats: BmWindow['formats'];
      for (const p of pieces) {
        const { reply, bytes } = await this.untilDone(call, rids, async rid => {
          const given = await this.transport.piece({
            rid,
            node,
            port,
            offset: p.offset,
            length: p.length,
            priority: options.priority,
            pin: options.pin,
            ...(options.format ? { format: true } : {}),
            ...(options.item ? { item: options.item } : {}),
            ...(options.pass ? { pass: options.pass } : {}),
            ...(options.shown?.length ? { shown: options.shown } : {}),
            ...(options.runCovered ? { runCovered: true } : {}),
          });
          const err = errorOfReply(given.reply);
          if (err) throw err;
          return given;
        });
        call.sent = false;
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
    options: Pick<BmRequestOptions, 'priority' | 'signal' | 'item' | 'pass' | 'shown'> = {}
  ): Promise<BmWritten> {
    const { priority, signal, item, pass, shown } = options;
    const key = askKey('write', node, port, offset, options);
    const call = this.stops.begin(key, askedOf(node, port, offset, options), true);
    return this.track(node, call, signal, async rids => {
      await this.turn(call);
      const reply = await this.untilDone(call, rids, async rid => {
        const given = await this.transport.write({
          rid,
          node,
          offset,
          length,
          ...into,
          ...(port === undefined ? {} : { port }),
          ...(priority === undefined ? {} : { priority }),
          ...(item === undefined ? {} : { item }),
          ...(pass === undefined ? {} : { pass }),
          ...(shown?.length ? { shown } : {}),
        });
        const err = errorOfReply(given);
        if (err) throw err;
        return given;
      });
      const size = typeof reply.size === 'number' && reply.size >= 0 ? reply.size : null;
      return { written: Number(reply.written), size };
    }).result;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    this.failPending('exit', true);
    this.transport.dispose();
  }

  // ---- internals ------------------------------------------------------------------------------

  /**
   * Until the call is over: the desktop's cancel can come before the engine has its request, which finds
   * nothing to cancel, and what works on for nobody keeps the others waiting. The command line program has no
   * timers
   */
  private cancelCall(rid: number, rids: Pick<CallIds, 'has'>): void {
    if (!rids.has(rid)) return;
    this.transport.cancel(rid);
    if (this.waitsAfterStops) setTimeout(() => this.cancelCall(rid, rids), CANCEL_AGAIN_MS);
  }

  /** One call to the engine: made again, once it's its turn, when it was given up for others */
  private async untilDone<T>(
    call: OpenCall,
    rids: CallIds,
    ask: (rid: number) => Promise<T>
  ): Promise<T> {
    for (;;) {
      const rid = rids.next();
      this.stops.sent(call);
      call.giveUp = () => this.cancelCall(rid, rids);
      try {
        return await ask(rid);
      } catch (error) {
        const isCancelled = error instanceof BmError && error.code === 'cancelled';
        if (!isCancelled || !this.stops.wasGivenUp(call)) throw error;
      } finally {
        call.giveUp = null;
      }
      rids.none();
      await this.turn(call);
    }
  }

  /**
   * A request under way: its cancel, and its end when the engine stops. `work` takes the id of each
   * call it makes from `rids`
   */
  private track<T>(
    node: string,
    call: OpenCall,
    signal: AbortSignal | undefined,
    work: (rids: CallIds) => Promise<T>
  ): { id: number; result: Promise<T>; cancel: () => void } {
    const id = this.nextId++;
    let cancelled = false;
    let over = false;
    let currentRid = 0;
    let rejectGone: (e: BmError) => void = () => undefined;
    const gone = new Promise<never>((_, reject) => {
      rejectGone = reject;
    });
    // An unhandled rejection of `gone` alone would be reported: the race below handles it
    gone.catch(() => undefined);
    const has = (rid: number) => !over && currentRid === rid;
    const cancel = (): void => {
      if (cancelled) return;
      cancelled = true;
      if (currentRid) this.cancelCall(currentRid, { has });
      // No engine has it yet, and none is waited for
      else rejectGone(cancelledError());
    };
    const reject = (e: BmError): void => {
      // At once: a call that was just let go would start the next engine, before its graph is in it
      over = true;
      rejectGone(e);
    };
    this.pending.set(id, { node, call, cancel, reject });
    let { begun } = this;
    const none = () => {
      if (cancelled || over) throw cancelledError();
      currentRid = 0;
    };
    const next = () => {
      none();
      begun = this.begun;
      return (currentRid = this.nextId++);
    };
    const result = Promise.race([work({ next, none, has }), gone])
      .catch((error: unknown) => {
        this.callFailed(call, error, begun);
        throw error;
      })
      .then(got => {
        this.stops.end(call, true);
        return got;
      })
      .finally(() => {
        over = true;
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

  /** `counted`: as a call of its own, not a part of one that is counted (stop-suspects.ts) */
  private async command(
    cmd: Record<string, unknown>,
    counted = true,
    send = () => this.transport.command(cmd)
  ): Promise<Record<string, unknown>> {
    const call = counted ? this.stops.begin(String(cmd.cmd)) : null;
    const { begun, ended } = this;
    try {
      const r = await send();
      const err = errorOfReply(r);
      // The desktop's host starts an engine for what was sent as the one before ended: that one knows neither
      // the graph nor the documents, and refuses it
      if (err && ended !== this.ended)
        throw new BmError('engine-gone', 'another engine answered', { reason: 'crash' });
      if (err) throw err;
      if (call) this.stops.end(call, true);
      return r;
    } catch (error) {
      this.callFailed(call, error, begun);
      throw error;
    }
  }

  /** Resolves once the engine can be asked, with this client's documents and graph in it */
  private async turn(call: OpenCall): Promise<void> {
    if (!this.waitsAfterStops) return this.ready();
    do {
      if (!(await this.stops.turn(call))) throw heldBackError();
      await this.ready();
      // An engine can have ended meanwhile, at this too
    } while (!this.stops.canGo(call));
  }

  /** What the engine's values are worked out from */
  private values(): ValueNeeds {
    if (this.valuesOf?.graph !== this.graph || !this.valuesOf)
      this.valuesOf = { graph: this.graph, values: new ValueNeeds(this.graph ?? { nodes: {} }) };
    return this.valuesOf.values;
  }

  /** A call that ended without what it asked for: by the engine's own word, or with the engine */
  private callFailed(call: OpenCall | null, error: unknown, begun: number): void {
    const failure = error instanceof BmError ? error : null;
    if (failure?.code === 'engine-gone' && !isHeldBack(failure)) {
      if (begun === this.begun) this.markGone();
      // An engine that never started is told by no event
      if (call?.sent) this.engineStopped(failure.reason ?? 'crash');
    }
    if (!call) return;
    const isAnswer = failure !== null && ANSWERS.has(failure.code);
    this.stops.end(call, isAnswer, failure?.code === 'cancelled');
  }

  private engineStopped(reason: string): void {
    this.stopReason = reason;
    // One that the page replaced itself says nothing of what it was asked
    this.stops.stopped(this.waitsAfterStops && reason !== 'killed');
  }

  private tellFailing(): void {
    const { named: nodes, isGraphAtFault: graph } = this.stops;
    const { failing, stopReason: reason } = this;
    const told = failing ? JSON.stringify([nodes, graph]) : '';
    if (told === this.toldFailing || this.disposed) return;
    this.toldFailing = told;
    this.emit({ type: 'failing', failing, nodes, graph, ...(failing && reason && { reason }) });
  }

  private markGone(): void {
    this.needsDocs = true;
    this.needsGraph = true;
  }

  /** What waits for its turn has lost nothing with an engine: only `all` ends that too */
  private failPending(reason: BmGoneReason, all = false): void {
    for (const [id, p] of [...this.pending]) {
      if (p.call.go && !all) continue;
      this.pending.delete(id);
      p.reject(new BmError('engine-gone', `the engine stopped (${reason})`, { reason }));
    }
  }

  private onEngineEvent(e: BmEngineEvent): void {
    if (e.event === 'status') {
      this.emit({ type: 'status', generation: e.generation, nodes: e.nodes });
      return;
    }
    if (e.state === 'gone') {
      this.enginePid = 0;
      this.ended++;
      this.markGone();
      // First: what is given its turn after the stop is the next engine's
      this.failPending(e.reason);
      this.engineStopped(e.reason);
      this.emit({ type: 'engine-gone', reason: e.reason, exitCode: e.exitCode, detail: { ...e } });
      return;
    }
    if (e.state === 'started') {
      // Another engine than the one that has our graph, whose end nobody told: it needs the graph
      // again. Unless a replay is under way: it's the replay's own commands that started this
      // engine (a transport that starts its engine as the first command comes, as the worker's does)
      const replays = this.docsAgain !== null || this.graphAgain !== null;
      if (this.enginePid && e.pid !== this.enginePid && !replays) this.markGone();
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

  /** Opens the documents again in a new engine, once, before anything else */
  private docsReady(): Promise<void> {
    if (this.needsDocs && !this.docsAgain) {
      this.needsDocs = false;
      this.begun++;
      this.docsAgain = this.openDocs()
        .catch((error: unknown) => {
          this.needsDocs = true;
          throw error;
        })
        .finally(() => (this.docsAgain = null));
    }
    return this.docsAgain ?? Promise.resolve();
  }

  private async openDocs(): Promise<void> {
    if (!this.docs.size) return;
    const call = this.stops.begin('docs');
    const { begun } = this;
    try {
      for (const [doc, open] of this.docs) await this.openDoc(doc, open);
      this.stops.end(call, true);
    } catch (error) {
      this.callFailed(call, error, begun);
      throw error;
    }
  }

  private async openDoc(doc: string, open: OpenDoc): Promise<void> {
    const { file, writable, unsaved } = open;
    try {
      await this.command({ cmd: 'docOpen', doc, file, writable }, false);
      open.unsaved = false;
    } catch (error) {
      const isEmpty =
        error instanceof BmError && error.code === 'document' && NO_CONTAINER.has(error.reason);
      if (!unsaved || !isEmpty) throw error;
      await this.command({ cmd: 'docCreate', doc, file }, false);
    }
  }

  /** The documents, then the graph and its edits, sent again to a new engine, once */
  private ready(): Promise<void> {
    if (this.needsGraph && !this.graphAgain) {
      if (this.stops.replayHeld) return Promise.reject(heldBackError());
      this.needsGraph = false;
      this.begun++;
      this.graphAgain = this.replay()
        .catch((error: unknown) => {
          this.needsGraph = true;
          throw error;
        })
        .finally(() => (this.graphAgain = null));
    }
    return this.graphAgain ?? this.docsReady();
  }

  private async replay(): Promise<void> {
    // The documents first: the graph's embedded sources read from them
    await this.docsReady();
    if (!this.graph && !this.content.size) return;
    const call = this.stops.begin('replay');
    const { begun } = this;
    try {
      for (const { reference, bytes } of this.content.values())
        await this.uploadContent(reference, bytes, false);
      if (this.graph) await this.replayGraph(this.graph);
      this.stops.end(call, true);
    } catch (error) {
      this.callFailed(call, error, begun);
      throw error;
    }
  }

  private async replayGraph(graph: BmGraph): Promise<void> {
    let r = await this.command({ cmd: 'load', graph }, false);
    for (const sent of this.edits) r = await this.command({ cmd: 'edit', ...sent }, false);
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
  }
}
