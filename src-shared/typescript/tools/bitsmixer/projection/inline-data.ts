import { encodingOf, loadEncoding } from '../encodings/encodings';
import type { InlineDataDoc, SourceDoc } from '../../../format/bitsmixer/schema';
import { hexToBytes } from '../../../utils/hex';

/**
 * An inline value's bytes; null for a text whose encoding this build doesn't have, or whose tables
 * aren't here yet (`loadChainTexts`, `loadEncoding`). A missing value is never an empty one
 */
export function inlineBytes(ref: InlineDataDoc): Uint8Array | null {
  if (ref.form === 'hex') return hexToBytes(ref.value);
  const e = encodingOf(ref.encoding);
  if (!e || !e.ready) return null;
  const r = e.encode(ref.value);
  return r.ok ? r.bytes : null;
}

/** The encoding whose tables a source's text waits for; null when it waits for none */
export function encodingAwaited(ref: SourceDoc): string | null {
  const { form, encoding } = ref as { form?: unknown; encoding?: unknown };
  if (ref.kind !== 'data' || form !== 'text' || typeof encoding !== 'string') return null;
  return encodingOf(encoding)?.ready === false ? encoding : null;
}

/**
 * A text in the engine's graph that this build can't read (now): an op no engine has. What reads it
 * fails, and `errorText` says why; without a node it would be an input that nothing gives
 */
const UNREAD_TEXT = 'unread-text:';

export interface UnreadText {
  type: 'op';
  op: string;
  params: Record<string, never>;
}

export function unreadText(ref: SourceDoc): UnreadText {
  const { encoding = '' } = ref as { encoding?: string };
  return { type: 'op', op: `${UNREAD_TEXT}${encoding}`, params: {} };
}

/** The encoding of the text that an engine's error names as an op it doesn't have; null for an op */
export function unreadTextEncoding(op: string | undefined): string | null {
  return op?.startsWith(UNREAD_TEXT) ? op.slice(UNREAD_TEXT.length) : null;
}

/** What has sources of its own: a chain's definition */
interface WithSources {
  sources: readonly SourceDoc[];
}

/**
 * Loads the tables that the texts in these chains need, so that their first run has their values;
 * null when they need none, so that nobody waits for nothing. Never rejects: a text whose tables
 * don't load is one that can't be read
 */
export function loadChainTexts(chains: Iterable<WithSources>): Promise<void> | null {
  const awaited = new Set<string>();
  for (const { sources } of chains)
    for (const source of sources) {
      const encoding = encodingAwaited(source);
      if (encoding) awaited.add(encoding);
    }
  if (!awaited.size) return null;
  return Promise.allSettled([...awaited].map(loadEncoding)).then(() => undefined);
}
