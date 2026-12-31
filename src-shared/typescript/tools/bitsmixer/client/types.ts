/**
 * BitsMixer's client: the types the UI sees (docs/en/architecture/bitsmixer/HOST.md, "The client
 * API"). Nothing here depends on a webview: the transports (desktop.ts, the web worker's and
 * VS Code's) sit behind BmTransport.
 */

/** A parameter's value in the graph's JSON form (bytes as { hex }) */
export type BmParam = boolean | number | string | { hex: string };

/** A node's own limits: a number raises or lowers the default, null is "no limit" */
export interface BmLimits {
  outputBudget?: { ratio?: number | null; absolute?: number | null } | null;
  maxInput?: number | null;
  time?: number | null;
}

/**
 * A piece of a patch (DOCUMENT.md, "The patch"): at `at` in the base, `delete` bytes
 * removed and `hex`'s bytes put there. Sorted by `at`, not overlapping; at most 1 MiB of bytes.
 */
export interface BmPatchPiece {
  at: number;
  delete: number;
  hex: string;
}

/**
 * An input's value: a file the host opened ({ file: id }), an entry of an open document's
 * container ({ entry }: an embedded source, unmasked as it's read), either with a `patch` over it
 * (read in place: an edit is the patch, not the value written again), or a small value inline
 */
export type BmInputValue =
  | { pending: string; valueType: 'text' }
  | { error: 'reportGrouped'; valueType: 'text' }
  // A secret without a value here: its name, for the error of what needs it
  | { missing: string; valueType: 'bytes' | 'text' }
  | { content: { id: string; hash: string }; valueType: 'text' }
  | { file: string; patch?: BmPatchPiece[]; valueType?: 'bytes' | 'text' }
  | {
      entry: { doc: string; name: string; mask?: string | null };
      patch?: BmPatchPiece[];
      valueType?: 'bytes' | 'text';
    }
  | { text: string; valueType?: 'bytes' | 'text' }
  // A Number input's value: its number value as hex, valueType number
  | { hex: string; valueType?: 'bytes' | 'text' | 'number' | 'bool' }
  | { text: string; valueType: 'number' };

export type BmListItem = 'bytes' | 'text' | 'number' | 'bool';
export type BmChainValueType = BmListItem | 'record' | 'image' | `list<${BmListItem}>`;

/**
 * Repeat (ENGINE.md, "Repeat"): the op runs again on its own output. Each field is
 * optional: until it fails, at most 64 passes, no text rule, the last pass out.
 */
export interface BmRepeat {
  until?: 'fails' | 'same' | 'count';
  max?: number;
  /** Also stop before a pass whose output isn't readable text */
  text?: boolean;
  /** The pass the node gives: "last", or a number from 1 */
  pass?: 'last' | number;
  /** The largest pass kept, in bytes; absent: 64 MiB or 4 times the input */
  maxSize?: number;
}

/** A repeating node's run, as the engine tells it (its status, and a request's completion) */
export interface BmRepeatFacts {
  /** The passes run (while it runs: the pass under way) */
  passes: number;
  /** Passes 1 to `passes` that gave a value: their size and first bytes (hex), at most 256 */
  list: { size: number; head: string }[];
  /** Once it ends: the last pass that counts, the pass given, and why it stopped */
  last?: number;
  output?: number;
  stop?: 'fails' | 'same' | 'text' | 'count' | 'max' | 'time' | 'error' | string;
  /** `pass` named a pass past the last: the last is given */
  past?: boolean;
  /** The error of the pass that failed */
  error?: BmErrorInfo;
}

/**
 * A node run per item: its list's items, how many are done (all, once it's done), those
 * found by their own key (unchanged since the run before), and those Skip left out, the first 16
 * listed with their error
 */
export interface BmLiftFacts {
  items: number;
  done: number;
  reused?: number;
  skipped?: number;
  skippedList?: { item: number; error: BmErrorInfo }[];
}

/** An engine error said of a node by its name, without the `engine.errors.` of its key */
export interface BmRefused {
  error: string;
  values: Record<string, string>;
}

export type BmNode =
  // `secret`: what is made from it is covered (ENGINE.md, "The cover")
  | { type: 'input'; value: BmInputValue; valueType?: 'bytes' | 'text'; secret?: true }
  | {
      type: 'op';
      op: string;
      opVersion?: number;
      params?: Record<string, BmParam>;
      bypass?: boolean;
      repeat?: BmRepeat;
      limits?: BmLimits;
      /** The ports a wire comes into whose source gives no value: the node fails, never guesses */
      noValue?: string[];
      /** Why it gives no value whatever comes: a wire whose types don't hold, left out of the graph */
      refused?: BmRefused;
    }
  | {
      type: 'chain';
      chain: string;
      params: Record<string, BmParam>;
      limits?: BmLimits;
      bypass?: boolean;
      repeat?: BmRepeat;
      noValue?: string[];
      refused?: BmRefused;
    };

export interface BmChain {
  id: string;
  nodes: Record<
    string,
    | BmNode
    | {
        type: 'chainInput';
        port: string;
        valueType: BmChainValueType;
        default?: BmInputValue;
        defaultFrom?: string;
      }
  >;
  wires: BmWire[];
  outputs: { port: string; from?: string; valueType: BmChainValueType }[];
  params: { id: string; targets: string[] }[];
  pair?: { from: string; to: string };
}

export interface BmWire {
  /** "node.port" */
  from: string;
  /** "node.port" or "node.param" */
  to: string;
  chip?: { id: string; op: string; params?: Record<string, BmParam> };
}

/** The graph's JSON form (the engine's session/graph_form.h) */
export interface BmGraph {
  nodes: Record<string, BmNode>;
  wires?: BmWire[];
  chains?: Record<string, BmChain>;
}

export type BmEdit =
  | { setParam: { node: string; param: string; value: BmParam } }
  | { resetParam: { node: string; param: string } }
  | { connect: { from: string; to: string } }
  | { disconnect: { to: string } }
  | { addNode: { id: string; wires?: BmWire[] } & BmNode }
  | { removeNode: string }
  | { setBypass: { node: string; bypass: boolean } }
  | { setLimits: { node: string; limits: BmLimits } }
  | { setInput: { node: string; value: BmInputValue } }
  | { setRepeat: { node: string; repeat: BmRepeat | null } }
  | { setChain: { hash: string; chain: BmChain } }
  | { dropChain: string }
  | { setNodeChain: { node: string; chain: string; wires: BmWire[] } };

/** A node's state (bitsmixer-nodes.md 4.4, 4.5), as the engine names them */
export type BmNodeState =
  | 'idle'
  | 'running'
  | 'waiting'
  | 'partial'
  | 'done'
  | 'cut'
  | 'error'
  | 'cancelled'
  | 'stale'
  | 'bypassed'
  | 'opaque';

export interface BmErrorInfo {
  key: string;
  values: Record<string, string>;
  node?: string;
}

export interface BmNodeStatus {
  state: BmNodeState;
  /** Progress: bytes of the node's input done, of the total (0: unknown) */
  done?: number;
  total?: number;
  /** The op searches: its progress is a share of the work, and it tries number `at` of `of` (0: none) */
  search?: { at: number; of: number };
  /** The op makes an animation's frames: `done` and `total` count them */
  frames?: boolean;
  waitingOn?: string;
  inner?: string;
  innerOp?: string;
  error?: BmErrorInfo;
  cut?: { limit: string; value: string };
  /** A repeating node's passes */
  repeat?: BmRepeatFacts;
  /** A node run per item */
  lift?: BmLiftFacts;
  /**
   * The covered outputs and the secrets' nodes each is made with (ENGINE.md, "The cover"). Such a
   * node's status has its state and, of its progress, the share out of 100
   */
  covered?: Record<string, string[]>;
}

export interface BmRequestOptions {
  /** Higher runs first: a visible monitor over one off screen */
  priority?: number;
  /** Keep the window's chunks in memory while it's shown */
  pin?: boolean;
  format?: boolean;
  signal?: AbortSignal;
  /**
   * A node inside a chain instance that runs per item or repeats (a path under it): the item and
   * the pass (from 1) whose run gives its value
   */
  item?: number;
  pass?: number;
  /** The secrets' nodes the user chose to show here: a value made with another one is refused */
  shown?: readonly string[];
  /**
   * A covered value is made all the same, and refused once it's there: with the node's state, and its
   * error without values. For what shows no more than that
   */
  runCovered?: boolean;
  /** The key of the value asked for, when its asker knows it: work that ended an engine is known by it */
  value?: string;
  /** The user asked for this one: it isn't kept waiting with what the views ask (`waitsAfterStops`) */
  now?: boolean;
}

/** A window of a node's output */
export interface BmWindow {
  bytes: Uint8Array;
  offset: number;
  /** The value's whole size once it's complete, else null (a prefix so far) */
  size: number | null;
  state: BmNodeState;
  cut?: { limit: string; value: string };
  /** A repeating node's passes */
  repeat?: BmRepeatFacts;
  /** A node run per item */
  lift?: BmLiftFacts;
  formats?: import('../../../format/detection/types').FormatDetection;
}

/** A stretch the engine wrote: its bytes (fewer than asked where the value ends), the value's size */
export interface BmWritten {
  written: number;
  size: number | null;
}

/** A pending request: its result, and its cancel */
export interface BmRequest {
  readonly id: number;
  readonly result: Promise<BmWindow>;
  cancel(): void;
}

export type BmEngineEvent =
  | {
      event: 'engine';
      state: 'started';
      pid: number;
      startMs: number;
      starts: number;
      limit?: string;
    }
  | {
      event: 'engine';
      state: 'gone';
      reason: BmGoneReason;
      exitCode: number;
      pid: number;
      /** After a kill by the host: when the channel closed and when the process was gone */
      channelClosedMs?: number;
      exitedMs?: number;
    }
  | { event: 'engine'; state: 'failed' | 'refused'; message?: string }
  | { event: 'status'; generation: number; nodes: Record<string, BmNodeStatus> };

/** Why the engine stopped: a crash, the host's kill, a memory limit, a protocol refusal, its exit */
export type BmGoneReason = 'crash' | 'killed' | 'limit' | 'protocol' | 'exit' | 'start';

/** What the client emits */
export type BmClientEvent =
  | { type: 'status'; generation: number; nodes: Record<string, BmNodeStatus> }
  | { type: 'engine-started'; pid: number; startMs: number; starts: number }
  | { type: 'engine-gone'; reason: BmGoneReason; exitCode: number; detail: Record<string, unknown> }
  /**
   * What ends each engine that works on it isn't asked again by itself (`waitsAfterStops`): `nodes` by
   * their engine ids, or the graph as it's sent (`graph`). Said again as they change
   */
  | { type: 'failing'; failing: boolean; reason?: string; nodes: readonly string[]; graph: boolean }
  /**
   * The engine was started again, and the graph sent to it again. A new engine counts its
   * generations anew: `generation` is the graph's now, `before` what it was in the engine that went
   */
  | {
      type: 'restart';
      restarts: number;
      replayed: number;
      before: number;
      generation: number;
    };

/**
 * What the web gives the engine for a file (WEB.md): a File the user picked (an input, a drop),
 * read in place by the worker, or a file in the origin's private file system (OPFS). The desktop
 * takes a path the user picked instead.
 */
export type BmFileSource = Blob | FileSystemFileHandle;

/** A file the host opened for the engine (only files the user picked) */
export interface BmFileRef {
  file: string;
  size: number;
  /** Opened for writing too: it can hold a document's container */
  writable?: boolean;
}

/** Opening a file: `writable` for a document's container (a working copy, the user's sheet) */
export interface BmOpenOptions {
  writable?: boolean;
  /** A file the user chose to save data into: writable, and the only kind a save writes */
  saveTarget?: boolean;
}

// ---- documents (DOCUMENT.md) -----------------------------------------------------------------

export interface BmDocEntry {
  name: string;
  size: number;
  crc: number;
  /** Stored and not encrypted: readable as data */
  plain: boolean;
}

export interface BmDocInfo {
  entries: BmDocEntry[];
  fileSize: number;
  /** Bytes no live entry or the directory uses */
  dead: number;
}

/** How far an entry's bytes were compared with what was stored, and their CRC so far */
export interface BmDocCheckAt {
  at: number;
  crc: number;
}

export interface BmDocChecked extends BmDocCheckAt {
  /** Only at the entry's end: its bytes aren't the ones that were stored */
  damaged?: boolean;
}

export interface BmDocOpened extends BmDocInfo {
  manifest: string;
  /** Bytes past the last commit (a torn save) */
  torn: number;
  /** A writable open cut them off */
  truncated: boolean;
  ms: number;
}

/** A new entry: its bytes from a file the engine has, another container's entry, or inline */
export interface BmDocAdd {
  name: string;
  /**
   * Where the bytes come from: a file the host opened, another entry (copied as stored), typed
   * bytes, or a file or an entry with a patch over it, written applied (an entry read
   * through its `mask`)
   */
  from:
    | { file: string }
    | { doc: string; entry: string }
    | { hex: string }
    | { text: string }
    | { file: string; patch: BmPatchPiece[] }
    | { doc: string; entry: string; mask?: string | null; patch: BmPatchPiece[] };
  /** The mask's seed (32 hex digits); none: stored as it is */
  mask?: string | null;
}

export interface BmDocSaveSpec {
  manifest: string;
  add?: BmDocAdd[];
  drop?: string[];
}

/** Follows a compaction: the bytes written of all, after each step */
export interface BmDocCompactWatch {
  signal?: AbortSignal;
  progress?: (done: number, total: number) => void;
}

export interface BmDocSaved {
  written: number;
  fileSize: number;
  dead: number;
  entries: { name: string; size: number; crc: number; blake3?: string }[];
  ms: number;
}

/** One window as a transport carries it: at most transport.maxPiece bytes */
export interface BmPieceRequest {
  rid: number;
  node: string;
  port?: string;
  offset: number;
  length: number;
  priority?: number;
  pin?: boolean;
  format?: boolean;
  item?: number;
  pass?: number;
  shown?: readonly string[];
  runCovered?: boolean;
}

/**
 * A stretch of a node's output, written by the engine into a file opened to save into: at `at`,
 * where the file is cut first. `last` flushes the file; its length may be 0, with nothing read
 */
export interface BmWritePiece {
  rid: number;
  node: string;
  port?: string;
  offset: number;
  length: number;
  priority?: number;
  file: string;
  at: number;
  last?: boolean;
  /** As a request's (BmRequestOptions) */
  item?: number;
  pass?: number;
  shown?: readonly string[];
}

/** The engine's reply to a window request (the host's own errors share the shape) */
export interface BmPieceReply {
  ok: boolean;
  outcome?: 'value' | 'error' | 'cancelled' | 'stale';
  state?: BmNodeState;
  length?: number;
  /** A write's: the bytes it put in the file */
  written?: number;
  size?: number;
  cut?: { limit: string; value: string };
  repeat?: BmRepeatFacts;
  lift?: BmLiftFacts;
  formats?: BmWindow['formats'];
  /** The secrets' nodes of a value that was refused for them */
  covered?: string[];
  error?: {
    code?: string;
    key?: string;
    values?: Record<string, string>;
    node?: string;
    message?: string;
    reason?: BmGoneReason | string;
  };
}

/** A transport: the route between the page and an engine. One per host and webview. */
export interface BmTransport {
  /** Its name, for logs and the self-test: "shared-buffer", "scheme", ... */
  readonly kind: string;
  /** The largest window one call carries; the client cuts larger ones */
  readonly maxPiece: number;
  /** A command (load, edit, status, stats): the engine's reply object, ok or not */
  command(cmd: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** One window: its reply and its bytes (empty unless the outcome is a value) */
  piece(req: BmPieceRequest): Promise<{ reply: BmPieceReply; bytes: Uint8Array }>;
  /** One stretch written into a save target: answered when it's in the file */
  write(req: BmWritePiece): Promise<BmPieceReply>;
  /** `secretsOpen` or `secretsSeal`: answered when it's done */
  secrets(rid: number, cmd: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Cancels a pending piece, write or secrets' command by its rid */
  cancel(rid: number): void;
  /**
   * The user stopped the work: an engine that can't take the cancels up in time is replaced. Only
   * a transport whose engine can be held up by one call has it (the web's worker)
   */
  enforceCancels?(): void;
  /** The engine's events */
  onEvent(listener: (e: BmEngineEvent) => void): () => void;
  /**
   * Opens a file the user picked: a path on the desktop (its host approved it in the open dialog),
   * a File or an OPFS file handle on the web (the web has no paths)
   */
  openFile?(source: string | BmFileSource, options?: BmOpenOptions): Promise<BmFileRef>;
  /** Forgets a file the transport opened: the engine closes it */
  closeFile?(file: string): Promise<void>;
  /**
   * The engine already running when this page connects (a desktop host keeps its engine across a
   * page's reload): its process id, how long its start took and the starts so far; null when none
   * runs. A transport whose engine starts with its first command has none
   */
  runningEngine?(): Promise<{ pid: number; startMs: number; starts: number } | null>;
  dispose(): void;
}
