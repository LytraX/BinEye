/**
 * The document's sources (bitsmixer-sources.md 1, 2; DOCUMENT.md "Sources"): each source's saved
 * reference, as the manifest holds it and as it's written back, and what this session knows about
 * it: its state (1.3), the value the engine reads it as, its size, the popover's detail.
 *
 * - `ref` changes only when the user accepted new data (a pick, a Reload, a Locate, an embed, an
 *   edit of an Input), never because a link broke (3.3): saving writes every reference back as
 *   it was read.
 * - `value` is the engine's input value: `{ file }` for a linked file the host opened,
 *   `{ entry }` for an embedded one (read in place from the document's container), `{ hex }` or
 *   `{ text }` for typed bytes. null while there's no data (missing, awaiting approval, ...): the
 *   nodes after it say "no input", quietly.
 */
import { create } from 'zustand';
import { chainSource, type HeldSource } from '@shared/tools/bitsmixer/edit/collapse-env';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { hexToBytes } from '@shared/utils/hex';
import { isEmbedded, type InlineDataDoc, type SourceDoc } from '@shared/format/bitsmixer/schema';

/** A source's state (bitsmixer-sources.md 1.3) */
export type SourceState =
  | 'resolving'
  | 'ready'
  | 'changed'
  | 'missing'
  | 'needs-permission'
  | 'awaiting-approval'
  | 'unsupported-here'
  | 'blocked'
  | 'error';

export interface SourceRuntime {
  /** The saved reference (the manifest's), written back as it is */
  ref: SourceDoc;
  state: SourceState;
  /** What the engine reads; null when there's no data */
  value: BmInputValue | null;
  /** The bytes' size, when known */
  size: number | null;
  /** The engine's file id of a linked file or a file just picked */
  file?: string;
  /** Identifies this open snapshot for read errors shared through the engine cache. */
  fileStamp?: string;
  /** The extension's token for the original file behind this local snapshot */
  vscodeFile?: string;
  /** Why (an error, the path that's missing, the real path a link points to) */
  detail?: string;
  /** For a linked file: the path the host resolved it to, and whether it's a network path */
  resolvedPath?: string;
  network?: boolean;
  /** For `changed`: what the file is now */
  now?: { size: number; mtime?: string | null };
}

const captured = new WeakMap<SourceDoc, Uint8Array>();

export function isRuntimeSource(source: SourceRuntime | InlineDataDoc): source is SourceRuntime {
  return (
    'ref' in source && 'state' in source && typeof source.ref === 'object' && source.ref !== null
  );
}

/** Reads a bounded source once: its bytes stay with it, and Collapse takes them into a chain */
export async function captureSource(
  client: BmClient,
  source: SourceRuntime,
  size: number,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  const bytes = await readSource(client, source, size, signal);
  if (bytes) captured.set(source.ref, bytes);
  return bytes;
}

/** Read a bounded source without creating an engine node for its bytes. */
export async function readSource(
  client: BmClient,
  source: SourceRuntime,
  size: number,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  const cached = captured.get(source.ref);
  if (cached?.length === size) return cached;
  const { value } = source;
  if (!value) return null;
  if ('hex' in value) {
    const bytes = hexToBytes(value.hex);
    return bytes.length === size ? bytes : null;
  }
  if (!('file' in value || 'entry' in value)) return null;
  const bytes = new Uint8Array(size);
  for (let at = 0; at < size; ) {
    signal?.throwIfAborted();
    const part = await client.readInputBytes(value, at, Math.min(64 * 1024, size - at));
    if (!part.length || part.length > size - at) return null;
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/** A captured image already in memory can travel as a chain's own inline source. */
export function sourceForChain(
  source: Pick<SourceRuntime, 'ref'> & Partial<Pick<SourceRuntime, 'value'>>
): SourceDoc {
  return chainSource(heldSource(source));
}

/** A source of the store as Collapse reads it: its bytes where the page has them */
export function heldSource(
  source: Pick<SourceRuntime, 'ref'> & Partial<Pick<SourceRuntime, 'value'>>
): HeldSource {
  const { ref, value } = source;
  const bytes = captured.get(ref);
  return {
    ref,
    ...(value && 'hex' in value ? { hex: value.hex } : {}),
    ...(bytes ? { captured: bytes } : {}),
  };
}

/** Whether a chain can take the value only once it's read from the document */
export function isUnread(source: SourceRuntime): boolean {
  const { hex, captured } = heldSource(source);
  const { ref, value } = source;
  return ref.kind === 'data' && isEmbedded(ref) && !!value && hex === undefined && !captured;
}

export interface SourceStoreState {
  sources: Record<string, SourceRuntime>;
  nextId: number;
  /** A new source id ("src-<n>"), unique in the document; `own`: one of an open definition's */
  newId(own?: boolean): string;
  put(id: string, s: SourceRuntime): void;
  patch(id: string, p: Partial<SourceRuntime>): void;
  remove(id: string): void;
  replaceAll(sources: Record<string, SourceRuntime>): void;
  reset(): void;
}

/** Whether a node of any sheet names a source id (sheets-store.ts tells) */
let named: (id: string) => boolean = () => false;

/**
 * A new source id never takes one a node names: a node whose source the document
 * doesn't hold keeps its id, and a file loaded elsewhere must not become its value
 */
export function setSourceIdNamed(fn: (id: string) => boolean): void {
  named = fn;
}

/**
 * The ids of a definition's own sources while it is open. Never the document's form: the document
 * gets sources from outside the page meanwhile (an agent's edit), whose ids can't know of these
 */
const OWN = /^own-(?=\d+$)/;

/** The id an open definition's source has in the definition itself, where it has none yet */
export const idInDefinition = (id: string): string => id.replace(OWN, 'src-');

/** Whether a chain's definition is shown: what is added there is its own (open-chain.ts tells) */
let inDefinition: () => boolean = () => false;

export function setInDefinition(fn: () => boolean): void {
  inDefinition = fn;
}

export const useSourceStore = create<SourceStoreState>()((set, get) => ({
  sources: {},
  nextId: 1,
  newId(own = inDefinition()) {
    const form = own ? 'own-' : 'src-';
    let n = get().nextId;
    while (get().sources[`${form}${n}`] || named(`${form}${n}`)) n++;
    set({ nextId: n + 1 });
    return `${form}${n}`;
  },
  put(id, s) {
    set(st => ({ sources: { ...st.sources, [id]: s } }));
  },
  patch(id, p) {
    const cur = get().sources[id];
    if (!cur) return;
    set(st => ({ sources: { ...st.sources, [id]: { ...cur, ...p } } }));
  },
  remove(id) {
    const { [id]: _gone, ...rest } = get().sources;
    void _gone;
    set({ sources: rest });
  },
  replaceAll(sources) {
    let n = 1;
    for (const id of Object.keys(sources)) {
      const m = /^src-(\d+)$/.exec(id);
      if (m) n = Math.max(n, Number(m[1]) + 1);
    }
    set({ sources, nextId: n });
  },
  reset() {
    set({ sources: {}, nextId: 1 });
  },
}));

/**
 * A node's new, empty inline source: what an Input or a List input gets when its
 * source isn't in the document and the user types into it. Nothing is guessed or recovered: the
 * old id stays unread. Its id
 */
export function emptyInlineSource(form: 'hex' | 'text'): string {
  const store = useSourceStore.getState();
  const id = store.newId();
  store.put(id, {
    ref: { id, kind: 'data', kindVersion: 1, mode: 'inline', form, value: '' },
    state: 'ready',
    value: { hex: '' },
    size: 0,
  });
  return id;
}

/** The sources that have a value, as one key: it changes when one gets its value or loses it */
export function sourcesWithValue(s: Pick<SourceStoreState, 'sources'>): string {
  return Object.keys(s.sources)
    .filter(id => s.sources[id].value)
    .join('\n');
}

/** The engine value of a source, or null (no source, or no data) */
export function sourceValue(id: string | null | undefined): BmInputValue | null {
  if (!id) return null;
  return useSourceStore.getState().sources[id]?.value ?? null;
}
