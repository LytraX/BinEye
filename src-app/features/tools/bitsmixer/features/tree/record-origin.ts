/**
 * Where a record comes from (UI.md, "A built record"). A parser's record (Parse JSON,
 * XML, YAML, TOML, HTML) indexes the text it parsed: its source is that text, its size the
 * record's. **A built record** is one an op writes about its input (Parse media, List archive,
 * Strings, Find bytes, Find all, Detect encoding's Candidates): its source is the whole input
 * followed by a block of the values the op wrote, as JSON text (`record/tree_record.h`,
 * `match_record.h`).
 *
 * **How it's known:** the trailer's `TRAILER_SCATTERED` flag. Every op that builds a record sets
 * it (the two builders above), no parser does, and a Query's or a pin's record of a built record
 * keeps it (`writeSubRecord`). So no op's output changed.
 *
 * **What the page says of one:**
 * - its size is its JSON's (the number its port shows), not the input's;
 * - its source in words, "from 2.5 MiB of JPEG": the op's input and the format the op names;
 * - a value whose range is past the input is one the op wrote (a warning, a computed field):
 *   not in the input, so selecting it marks nothing.
 */
import { TRAILER_SCATTERED, type RecordTrailer } from '@shared/tools/bitsmixer/record/record';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { opText } from '@shared/tools/bitsmixer/ops';
import { QUERY_OP } from '@shared/tools/bitsmixer/record/record-facts';
import { MONITOR_IN, type BmSheet } from '@shared/tools/bitsmixer/projection/sheet';

/** A record an op built about its input, not a parser's index of a text */
export function isBuiltRecord(trailer: RecordTrailer | null | undefined): boolean {
  return !!trailer && (trailer.flags & TRAILER_SCATTERED) !== 0;
}

export const MEDIA_OP = 'parse.media.parse';
export const ARCHIVE_LIST_OP = 'compress.archive.list';
export const PQ_KEY_OP = 'pq.key.read';

/** Read PQ key's Kind as the op's texts name it ("ML-KEM encapsulation key"); its default's too */
export function pqKindName(kind: string | undefined): string {
  return opText(PQ_KEY_OP, `params.kind.values.${kind ?? 'mlkemEk'}`);
}

/** The op that built a record, and what's wired into its input */
export interface RecordOrigin {
  /** The builder's node and op */
  node: string;
  op: string;
  /** Its input's engine end (null: nothing wired) */
  input: { node: string; port: string } | null;
  /** Its input's type on the sheet (`text` or `bytes`) */
  inputText: boolean;
}

/**
 * The op whose record a Tree view shows, through the Queries and the pins that took a part of it
 * (they keep its offsets): null when the walk finds no op
 */
export function recordOrigin(
  sheet: BmSheet,
  from: { node: string; port: string } | null,
  typeOf: (from: { node: string; port: string }) => string
): RecordOrigin | null {
  let at = from;
  for (let guard = 0; at && guard < 64; guard++) {
    const here = at;
    const n = sheet.nodes.find(x => x.id === here.node);
    if (!n) return null;
    // A pin on another Tree view's row, or a Query's matches: the record they read
    const into =
      n.kind === 'monitor.tree' ? MONITOR_IN : n.kind === 'op' && n.op === QUERY_OP ? 'in' : null;
    if (into) {
      at = sheet.edges.find(e => e.to.node === n.id && e.to.port === into)?.from ?? null;
      continue;
    }
    if (n.kind !== 'op') return null;
    const e = sheet.edges.find(x => x.to.node === n.id && x.to.port === 'in');
    return {
      node: n.id,
      op: n.op,
      input: e ? engineEndOf(sheet, e.from) : null,
      inputText: e ? typeOf(e.from) === 'text' : false,
    };
  }
  return null;
}

/**
 * Parse media's `formatName` words, as the views name them (the op's Format values, HEIF's, and
 * the words no value has: 3gp and 3g2, which the 3GP value reads, its id `threegp`)
 */
export function mediaFormatName(word: string): string | null {
  const own: Record<string, string> = {
    heic: 'HEIC',
    avif: 'AVIF',
    heif: 'HEIF',
    mp4: 'MP4',
    '3gp': '3GP',
    '3g2': '3G2',
  };
  if (own[word]) return own[word];
  if (!/^[a-z0-9]+$/.test(word)) return null;
  const label = opText(MEDIA_OP, `params.format.values.${word}`);
  return label.startsWith('tools.') ? null : label;
}

/** List archive's chosen format, by its Format value's label; null for Detect */
export function archiveFormatName(param: string | undefined): string | null {
  if (!param || param === 'detect') return null;
  const label = opText(ARCHIVE_LIST_OP, `params.format.values.${param}`);
  return label.startsWith('tools.') ? null : label;
}

/**
 * A value of a built record the op wrote itself: its range is past the input's end (in the
 * record's own block). Unknown until the input's size is; a key's range doesn't count. An item
 * written without a range in the input (an object of facts, a warning) has two bytes of the block
 */
export function madeByOp(item: { offset: number; length: number }, inputSize: number | null) {
  if (inputSize === null) return false;
  return item.offset + item.length > inputSize;
}
