/**
 * BitsMixer's client: the types the UI sees (docs/en/architecture/bitsmixer/HOST.md, "The client
 * API"). Nothing here depends on a webview: the transports (desktop.ts, and the web worker's and
 * VS Code's in task 109) sit behind BmTransport.
 */

/** A parameter's value in the graph's JSON form (bytes as { hex }) */
export type BmParam = boolean | number | string | { hex: string };

/** A node's own limits: a number raises or lowers the default, null is "no limit" */
export interface BmLimits {
  outputBudget?: { ratio?: number | null; absolute?: number | null } | null;
  maxInput?: number | null;
  time?: number | null;
}

/** An input's value: a file the host opened ({ file: id }), or a small value inline */
export type BmInputValue =
  | { file: string; valueType?: 'bytes' | 'text' }
  | { text: string; valueType?: 'bytes' | 'text' }
  | { hex: string; valueType?: 'bytes' | 'text' };

export type BmNode =
  | { type: 'input'; value: BmInputValue; valueType?: 'bytes' | 'text' }
  | {
      type: 'op';
      op: string;
      opVersion?: number;
      params?: Record<string, BmParam>;
      bypass?: boolean;
      limits?: BmLimits;
    };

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
  | { setInput: { node: string; value: BmInputValue } };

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
  waitingOn?: string;
  error?: BmErrorInfo;
  cut?: { limit: string; value: string };
}

export interface BmRequestOptions {
  /** Higher runs first: a visible monitor over one off screen */
  priority?: number;
  /** Keep the window's chunks in memory while it's shown */
  pin?: boolean;
  signal?: AbortSignal;
}

/** A window of a node's output */
export interface BmWindow {
  bytes: Uint8Array;
  offset: number;
  /** The value's whole size once it's complete, else null (a prefix so far) */
  size: number | null;
  state: BmNodeState;
  cut?: { limit: string; value: string };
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
  /** The engine was started again, and the graph sent to it again */
  | { type: 'restart'; restarts: number; replayed: number };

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
}

/** The engine's reply to a window request (the host's own errors share the shape) */
export interface BmPieceReply {
  ok: boolean;
  outcome?: 'value' | 'error' | 'cancelled' | 'stale';
  state?: BmNodeState;
  length?: number;
  size?: number;
  cut?: { limit: string; value: string };
  error?: {
    code?: string;
    key?: string;
    values?: Record<string, string>;
    node?: string;
    message?: string;
    reason?: BmGoneReason;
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
  /** Cancels a pending piece by its rid */
  cancel(rid: number): void;
  /** The engine's events */
  onEvent(listener: (e: BmEngineEvent) => void): () => void;
  /**
   * Opens a file the user picked: a path on the desktop (its host approved it in the open dialog),
   * a File or an OPFS file handle on the web (task 109: the web has no paths)
   */
  openFile?(source: string | BmFileSource): Promise<BmFileRef>;
  dispose(): void;
}
