/**
 * BitsMixer's client errors: one class, a code the UI switches on, and the engine's i18n key and
 * values when the engine said why (docs/en/architecture/bitsmixer/HOST.md, "Errors").
 */
import type { BmErrorInfo, BmGoneReason, BmNodeState, BmPieceReply } from './types';

export type BmErrorCode =
  /** The engine stopped (a crash, a kill, a limit): the next request starts it again */
  | 'engine-gone'
  /** The request was cancelled (by the page, or by an edit that made it stale) */
  | 'cancelled'
  | 'stale'
  /** The node's own error: errorKey and values say what */
  | 'op-error'
  /** The engine refused a command (a graph it can't load, an edit it refuses) */
  | 'refused'
  /** A command the engine or the host couldn't read */
  | 'bad-command'
  /** The route doesn't work here (no SharedBuffer API, no host) */
  | 'unavailable'
  /** The route failed on its own (a fetch that failed, a reply that isn't one) */
  | 'transport'
  /** A document's container refused (DOCUMENT.md, "Errors"): `reason` is its code */
  | 'document';

export class BmError extends Error {
  readonly code: BmErrorCode;
  /** The engine's i18n key (engine.errors.*, <op id>.errors.*), when it gave one */
  readonly key?: string;
  readonly values?: Record<string, string>;
  /** The node the error came from */
  readonly node?: string;
  /** For engine-gone: why; for a document: the container's code (notBitsMixer, badName, ...) */
  readonly reason?: BmGoneReason | string;
  /** The secrets' nodes a covered value is made with (BmRequestOptions.shown) */
  readonly covered?: readonly string[];
  /** A covered value's node, when the refusal says how far it is (BmRequestOptions.runCovered) */
  readonly state?: BmNodeState;

  constructor(
    code: BmErrorCode,
    message: string,
    extra: {
      key?: string;
      values?: Record<string, string>;
      node?: string;
      reason?: BmGoneReason | string;
      covered?: readonly string[];
      state?: BmNodeState;
    } = {}
  ) {
    super(message);
    this.name = 'BmError';
    this.code = code;
    this.key = extra.key;
    this.values = extra.values;
    this.node = extra.node;
    this.reason = extra.reason;
    this.covered = extra.covered;
    this.state = extra.state;
  }
}

const HOST_CODES: Record<string, BmErrorCode> = {
  'engine-gone': 'engine-gone',
  refused: 'refused',
  'bad-command': 'bad-command',
  'bad-json': 'bad-command',
  'bad-frame': 'bad-command',
  'bad-request': 'bad-command',
  'too-large': 'bad-command',
  'not-approved': 'refused',
  'open-failed': 'refused',
  'not-found': 'refused',
  'being-read': 'refused',
  'being-written': 'refused',
  'save-choice': 'refused',
  'save-destination': 'refused',
  'save-destinations-unreadable': 'refused',
  'save-file-open': 'refused',
  'save-folder': 'refused',
  'save-folder-gone': 'refused',
  'file-read-only': 'refused',
  'file-changed': 'refused',
  'folder-read-only': 'refused',
  'disk-full': 'refused',
  'save-left': 'refused',
  'save-stage-kept': 'refused',
  failed: 'refused',
  unavailable: 'unavailable',
  protocol: 'engine-gone',
  document: 'document',
};

/** The error a reply stands for, or null when it's a value */
export function errorOfReply(reply: BmPieceReply | Record<string, unknown>): BmError | null {
  const r = reply as BmPieceReply;
  if (r.ok && (r.outcome === undefined || r.outcome === 'value')) return null;
  const e = r.error ?? {};
  if (!r.ok) {
    const code = HOST_CODES[e.code ?? ''] ?? 'transport';
    return new BmError(
      code,
      e.message ?? e.key ?? `the engine refused it (${e.code ?? 'no code'})`,
      {
        key: e.key,
        values: e.values,
        node: e.node,
        // A host's refusal keeps its own code (not-approved, not-found, ...) as the reason
        reason: e.reason ?? (code === 'engine-gone' ? undefined : e.code),
      }
    );
  }
  if (r.outcome === 'cancelled') return new BmError('cancelled', 'the request was cancelled');
  if (r.outcome === 'stale') return new BmError('stale', 'an edit made the request stale');
  return new BmError('op-error', e.key ?? 'the node failed', {
    key: e.key,
    values: e.values,
    node: e.node,
    covered: r.covered,
    ...(r.covered ? { state: r.state } : {}),
  });
}

/** What the engine said went wrong, when it gave a key */
export function errorInfoOf(e: unknown): BmErrorInfo | null {
  if (e instanceof BmError && e.key) return { key: e.key, values: e.values ?? {}, node: e.node };
  return null;
}

/** A read worth asking again: the engine restarted, or an edit made the request stale */
export function isRetryable(e: unknown): e is BmError {
  return e instanceof BmError && (e.code === 'engine-gone' || e.code === 'stale');
}

/** The client's own refusal of what ends each engine: no engine was asked for it (stop-suspects.ts) */
export const heldBackError = () =>
  new BmError('engine-gone', 'it ends each engine that is asked for it', { reason: 'held' });

export const isHeldBack = (e: unknown): boolean =>
  e instanceof BmError && e.code === 'engine-gone' && e.reason === 'held';
