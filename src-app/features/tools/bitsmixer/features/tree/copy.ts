/**
 * Copying from the Tree monitor (UI.md, "Copying"): a row's or a pin's value, its
 * JSON, its key, its path. Every copy reads the item's bytes from the engine when it's asked,
 * never more than it copies, and at most COPY_MAX (the text monitor's limit).
 *
 * - **Copy value:** a string unescaped, as the text pin gives it (a lone surrogate as U+FFFD); a
 *   number as written; true, false, null; an object or an array as its JSON.
 * - **Copy as JSON:** the item's exact source bytes; in a built record (Parse media's, Parse
 *   P-list's), whose ranges are input bytes, JSON written from its items (`builtJson`).
 * - **Copy key:** the member's name, unescaped.
 * - **Copy path:** the footer's normalized path, or the pin's own.
 *
 * A pin's item is found by the engine: a hidden `record.path.bytes` op with the pin's path
 * (`<tree>~copy`, projection/hidden-ids.ts) gives the item's own bytes, and is taken away after.
 * On a built record the hidden op is a Query with the pin's path: its matches keep their items, so
 * Copy as JSON, and Copy value of a container, write JSON from them as a row's copy does
 * (`pinBuiltCopy`).
 */
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmWindow } from '@shared/tools/bitsmixer/client/types';
import {
  recordItemOf,
  decodeTrailer,
  FORMAT,
  isMarkup,
  ITEM_SIZE,
  numberJsonOf,
  sourceText,
  textOf,
  TRAILER_SIZE,
  unescapeJson,
  type RecordItem,
  type RecordTrailer,
} from '@shared/tools/bitsmixer/record/record';
import { runtime } from '@/bitsmixer/engine/runtime';
import type { ViewClient } from '@/bitsmixer/features/secrets/view-shows';
import { copyNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { pageStateKey } from '@/bitsmixer/stores/open-chain';

/** The most a copy reads from the engine (the text monitor's) */
export const COPY_MAX = 16 * 1024 * 1024;

export type CopyWhat = 'value' | 'json' | 'key' | 'path' | 'css';

const utf8 = new TextDecoder();

/** What Copy value gives for an item's source bytes: by their first byte, the item's kind */
export function valueText(json: Uint8Array): string {
  if (json.length > 0 && json[0] === 0x22) return unescapeJson(json, true);
  return utf8.decode(json);
}

/**
 * What Copy value gives for a row's item (by its format): a string's text, read by its
 * format and style; anything else as written (a YAML or TOML container: its own text)
 */
export function itemValueText(item: RecordItem, bytes: Uint8Array): string {
  if (item.format === FORMAT.json) return valueText(bytes);
  // A Fields record's leaf: its value read by its type (a number's text, text, bytes in hex)
  if (item.format === FORMAT.fields) return textOf(item, bytes, true);
  // XML: a node's text (an attribute's value, a text's characters, a comment's), an
  // element as written; HTML's the same
  if (isMarkup(item.format)) {
    return ['attribute', 'text', 'cdata', 'comment', 'pi', 'string', 'number'].includes(item.kind)
      ? textOf(item, bytes, true)
      : sourceText(item, bytes);
  }
  return item.kind === 'string' ? textOf(item, bytes, true) : utf8.decode(bytes);
}

/** A Fields record's scalar as JSON: its number, its text (bytes in hex) as a JSON string */
export function fieldJson(item: RecordItem, bytes: Uint8Array): string {
  if (item.kind === 'number') return numberJsonOf(item, bytes) ?? 'null';
  return item.kind === 'string' ? JSON.stringify(textOf(item, bytes, true)) : item.kind;
}

/** The source bytes as text (Copy as JSON) */
export function jsonText(json: Uint8Array): string {
  return utf8.decode(json);
}

/** Reads `n` bytes of a record at `offset`: its source, its block or its items */
export type ReadRecord = (offset: number, n: number) => Promise<Uint8Array>;

/** Read once for a container's names and scalars, when they lie this close in the block */
const SPAN_READ = 4 * 1024 * 1024;

/**
 * Copy as JSON of a built record's item (Parse media's, Parse P-list's, a match record's): JSON
 * written from its items, as Format JSON writes it by default (pretty, two spaces), since a
 * container's range there is input bytes (a binary P-list's, an image's), not its JSON. Its names
 * and scalars are JSON text in the record's block. `tooLarge` past `max` characters; `nonFinite`
 * for NaN or an infinity (a P-list's real), which JSON has no text for.
 */
export async function builtJson(
  read: ReadRecord,
  trailer: RecordTrailer,
  item: RecordItem,
  max = COPY_MAX
): Promise<string | 'tooLarge' | 'nonFinite'> {
  let size = 0;
  const parts: string[] = [];
  class Stop extends Error {
    constructor(readonly why: 'tooLarge' | 'nonFinite') {
      super(why);
    }
  }
  const put = (s: string) => {
    size += s.length;
    if (size > max) throw new Stop('tooLarge');
    parts.push(s);
  };
  // A scalar's JSON from its bytes in the block (a Fields record's: from its input bytes, by
  // its type)
  const scalar = (it: RecordItem, bytes: Uint8Array) => {
    if (it.kind === 'number') {
      const n = numberJsonOf(it, bytes);
      if (n === null) throw new Stop('nonFinite');
      return n;
    }
    if (it.format === FORMAT.fields) return fieldJson(it, bytes);
    return utf8.decode(bytes);
  };
  const walk = async (it: RecordItem, indent: string): Promise<void> => {
    if (it.kind !== 'array' && it.kind !== 'object') {
      if (it.length > max) throw new Stop('tooLarge');
      put(scalar(it, await read(it.offset, it.length)));
      return;
    }
    const open = it.kind === 'array' ? '[' : '{';
    const close = it.kind === 'array' ? ']' : '}';
    if (it.count === 0) {
      put(open + close);
      return;
    }
    // Each item writes at least two characters (a value and its comma or line break): a
    // container too large to copy is refused before its items are read
    if (size + it.count * 2 > max) throw new Stop('tooLarge');
    const raw = await read(trailer.itemsOffset + it.first * ITEM_SIZE, it.count * ITEM_SIZE);
    const children: RecordItem[] = [];
    for (let k = 0; k < it.count; k++) {
      children.push(recordItemOf(raw, k * ITEM_SIZE, trailer));
    }
    // The names and the scalars, in one read where they lie close together
    const ranges: { offset: number; length: number }[] = [];
    for (const c of children) {
      if (it.kind === 'object' && c.keyLength > 0) {
        ranges.push({ offset: c.keyOffset, length: c.keyLength });
      }
      if (c.kind !== 'array' && c.kind !== 'object') ranges.push(c);
    }
    let from = Infinity;
    let to = 0;
    for (const r of ranges) {
      from = Math.min(from, r.offset);
      to = Math.max(to, r.offset + r.length);
    }
    const span = ranges.length && to - from <= SPAN_READ ? await read(from, to - from) : null;
    const bytesOf = (r: { offset: number; length: number }) =>
      span
        ? Promise.resolve(span.subarray(r.offset - from, r.offset - from + r.length))
        : read(r.offset, r.length);
    const inner = indent + '  ';
    put(open + '\n');
    for (let k = 0; k < children.length; k++) {
      const c = children[k];
      put(inner);
      if (it.kind === 'object') {
        put(utf8.decode(await bytesOf({ offset: c.keyOffset, length: c.keyLength })) + ': ');
      }
      if (c.kind === 'array' || c.kind === 'object') {
        await walk(c, inner);
      } else {
        if (c.length > max) throw new Stop('tooLarge');
        put(scalar(c, await bytesOf(c)));
      }
      put(k + 1 < children.length ? ',\n' : '\n');
    }
    put(indent + close);
  };
  try {
    await walk(item, '');
  } catch (e) {
    if (e instanceof Stop) return e.why;
    throw e;
  }
  return parts.join('');
}

/**
 * The name a path's last step selects, or null when it ends in anything else (an index, a
 * wildcard, a filter): `$.a.name`, `$['a b']`, `$["x\"y"]`
 */
export function lastName(path: string): string | null {
  const s = path.trim();
  const dot = /\.([A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)$/.exec(s);
  if (dot) return dot[1];
  const quoted = /\[\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\s*\]$/.exec(s);
  if (!quoted) return null;
  const body = quoted[1].slice(1, -1);
  // RFC 9535's escapes are JSON's, plus \' in a single-quoted name
  const asJson = '"' + body.replace(/\\'/g, "'").replace(/(^|[^\\])"/g, '$1\\"') + '"';
  return unescapeJson(new TextEncoder().encode(asJson), true);
}

/**
 * A pin's output, its own bytes (its port's value), at most COPY_MAX; null when it has none
 */
export async function pinOutputBytes(
  pinNode: string,
  ensureClient: ViewClient = anyClient
): Promise<Uint8Array | null | 'tooLarge'> {
  try {
    const client = await ensureClient({ now: true });
    const w = await client.request(pinNode, undefined, 0, COPY_MAX + 1, { priority: 10 }).result;
    if (w.bytes.length > COPY_MAX || (w.size !== null && w.size > COPY_MAX)) return 'tooLarge';
    return w.bytes;
  } catch {
    return null;
  }
}

/**
 * A text pin's own value (its port's text, the string read by its format), at most COPY_MAX; null
 * when it has none
 */
export async function pinOutputText(
  pinNode: string,
  ensureClient?: ViewClient
): Promise<string | null | 'tooLarge'> {
  const got = await pinOutputBytes(pinNode, ensureClient);
  return got === null || got === 'tooLarge' ? got : utf8.decode(got);
}

/** The probe's answer: the item's bytes, or why there are none */
export type PinBytes = { bytes: Uint8Array } | { tooLarge: true } | { error: string };

/** A copy from a pin on a built record: its text, or why there is none */
export type PinCopy =
  | { text: string }
  | { tooLarge: true }
  | { nonFinite: true }
  | { error: string };

const anyClient: ViewClient = options => runtime.ensureClient(options);

interface PinRead {
  timeoutMs?: number;
  /** The view's own (`useViewClient`) */
  ensureClient?: ViewClient;
}

let probeSeq = 0;

/**
 * Runs `ask` on the hidden probe op with the pin's path, then takes the probe away. Waits for the
 * sync that adds it (a request before it finds no such node), up to `timeoutMs`; the op's own
 * refusal (not found, several matches) is the answer's `error`.
 */
async function withProbe<T>(
  tree: string,
  path: string,
  first: boolean,
  query: boolean,
  { timeoutMs = 10000, ensureClient = anyClient }: PinRead,
  ask: (read: (offset: number, n: number) => Promise<BmWindow>) => Promise<T>
): Promise<T | { error: string }> {
  const seq = ++probeSeq;
  // Inside a definition, the probe is its version's (the engine's node under the instance's path)
  const key = pageStateKey(tree);
  usePinDrafts.getState().setProbe(key, { path, first, seq, ...(query ? { query: true } : {}) });
  const until = Date.now() + timeoutMs;
  try {
    const client = await ensureClient({ now: true });
    const node = copyNodeId(tree);
    // The sync that adds the probe with this path first (a Query's is its expression)
    while (runtime.engineParams(node)?.[query ? 'expression' : 'path'] !== path) {
      if (Date.now() > until) return { error: 'timeout' };
      await new Promise(r => setTimeout(r, 30));
    }
    const read = (offset: number, n: number) =>
      client.request(node, undefined, offset, n, { priority: 10 }).result;
    for (;;) {
      try {
        return await ask(read);
      } catch (e) {
        if (e instanceof BmError && e.code === 'op-error' && e.key) return { error: e.key };
        if (Date.now() > until) return { error: 'timeout' };
        await new Promise(r => setTimeout(r, 40));
      }
    }
  } finally {
    if (usePinDrafts.getState().probes[key]?.seq === seq) {
      usePinDrafts.getState().setProbe(key, null);
    }
  }
}

/** A pin's item's own bytes (its JSON), through the hidden probe op; at most COPY_MAX */
export async function pinItemBytes(
  tree: string,
  path: string,
  first: boolean,
  how: PinRead = {}
): Promise<PinBytes> {
  return withProbe(tree, path, first, false, how, async read => {
    const w = await read(0, COPY_MAX + 1);
    if (w.bytes.length > COPY_MAX || (w.size !== null && w.size > COPY_MAX)) {
      return { tooLarge: true as const };
    }
    return { bytes: w.bytes };
  });
}

/**
 * Copy as JSON, or Copy value, of a pin on a built record (Parse P-list's, Parse media's): the
 * hidden probe is a Query with the pin's path, whose matches keep their items. JSON is written
 * from the match's items (`builtJson`), as a row's copy writes it; Copy value of a scalar is its
 * value, as a row's.
 */
export async function pinBuiltCopy(
  tree: string,
  path: string,
  first: boolean,
  what: 'json' | 'value',
  how: PinRead = {}
): Promise<PinCopy> {
  return withProbe(tree, path, first, true, how, async read => {
    const bytes = async (offset: number, n: number) => (await read(offset, n)).bytes;
    const size = (await read(0, 1)).size;
    if (size === null || size < TRAILER_SIZE) return { error: 'notRecord' };
    const trailer = decodeTrailer(await bytes(size - TRAILER_SIZE, TRAILER_SIZE));
    if (!trailer) return { error: 'notRecord' };
    const itemAt = async (i: number) =>
      recordItemOf(await bytes(trailer.itemsOffset + i * ITEM_SIZE, ITEM_SIZE), 0, trailer);
    // The root is the matches; a pin finds one, or takes the first when it says so
    const root = await itemAt(trailer.root);
    if (root.count === 0) return { error: 'notFound' };
    if (root.count > 1 && !first) return { error: 'several' };
    const item = await itemAt(root.first);
    if (what === 'value' && item.kind !== 'array' && item.kind !== 'object') {
      if (item.length > COPY_MAX) return { tooLarge: true as const };
      return { text: itemValueText(item, await bytes(item.offset, item.length)) };
    }
    const got = await builtJson(bytes, trailer, item);
    if (got === 'tooLarge') return { tooLarge: true as const };
    if (got === 'nonFinite') return { nonFinite: true as const };
    return { text: got };
  });
}
