/**
 * Copying from the Tree monitor (UI.md, "Copying"): a row's or a pin's value, its
 * JSON, its key, its path. Every copy reads the item's bytes from the engine when it's asked,
 * never more than it copies, and at most COPY_MAX (the text monitor's limit).
 *
 * - **Copy value:** a string unescaped, as the text pin gives it (a lone surrogate as U+FFFD); a
 *   number as written; true, false, null; an object or an array as its JSON.
 * - **Copy as JSON:** the item's exact source bytes.
 * - **Copy key:** the member's name, unescaped.
 * - **Copy path:** the footer's normalized path, or the pin's own.
 *
 * A pin's item is found by the engine: a hidden `record.path.bytes` op with the pin's path
 * (`<tree>~copy`, projection/hidden-ids.ts) gives the item's own bytes, and is taken away after.
 */
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import {
  FORMAT,
  isMarkup,
  sourceText,
  textOf,
  unescapeJson,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { runtime } from '@/bitsmixer/engine/runtime';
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
  // XML: a node's text (an attribute's value, a text's characters, a comment's), an
  // element as written; HTML's the same
  if (isMarkup(item.format)) {
    return ['attribute', 'text', 'cdata', 'comment', 'pi', 'string', 'number'].includes(item.kind)
      ? textOf(item, bytes, true)
      : sourceText(item, bytes);
  }
  return item.kind === 'string' ? textOf(item, bytes, true) : utf8.decode(bytes);
}

/** The source bytes as text (Copy as JSON) */
export function jsonText(json: Uint8Array): string {
  return utf8.decode(json);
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

export async function writeClipboard(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

/**
 * A pin's output, its own bytes (its port's value), at most COPY_MAX; null when it has none
 */
export async function pinOutputBytes(pinNode: string): Promise<Uint8Array | null | 'tooLarge'> {
  try {
    const client = await runtime.ensureClient();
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
export async function pinOutputText(pinNode: string): Promise<string | null | 'tooLarge'> {
  const got = await pinOutputBytes(pinNode);
  return got === null || got === 'tooLarge' ? got : utf8.decode(got);
}

/** The probe's answer: the item's bytes, or why there are none */
export type PinBytes = { bytes: Uint8Array } | { tooLarge: true } | { error: string };

let probeSeq = 0;

/**
 * A pin's item's own bytes (its JSON), through the hidden probe op; at most COPY_MAX. Waits for
 * the sync that adds the probe (a request before it finds no such node), up to `timeoutMs`.
 */
export async function pinItemBytes(
  tree: string,
  path: string,
  first: boolean,
  timeoutMs = 10000
): Promise<PinBytes> {
  const seq = ++probeSeq;
  // Inside a definition, the probe is its version's (the engine's node under the instance's path)
  const key = pageStateKey(tree);
  usePinDrafts.getState().setProbe(key, { path, first, seq });
  const until = Date.now() + timeoutMs;
  try {
    const client = await runtime.ensureClient();
    // The sync that adds the probe with this path first
    while (runtime.engineParams(copyNodeId(tree))?.path !== path) {
      if (Date.now() > until) return { error: 'timeout' };
      await new Promise(r => setTimeout(r, 30));
    }
    for (;;) {
      try {
        const w = await client.request(copyNodeId(tree), undefined, 0, COPY_MAX + 1, {
          priority: 10,
        }).result;
        if (w.bytes.length > COPY_MAX || (w.size !== null && w.size > COPY_MAX)) {
          return { tooLarge: true };
        }
        return { bytes: w.bytes };
      } catch (e) {
        // The op's own answer (not found, several matches): the copy has nothing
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
