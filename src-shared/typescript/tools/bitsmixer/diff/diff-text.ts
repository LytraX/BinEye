/**
 * The Diff monitor's text in Bytes, for its Copy and its Save: each differing range's offset and its
 * bytes, A's (`-`) over B's (`+`), 16 to a line. A note ends it when more ranges differ than were
 * read, and when the sizes differ. Written as UTF-8 bytes, a piece at a time: a Save streams them
 * into its file, a Copy joins them (up to its limit). In Lines the text is the engine's patch
 * (text.diff.patch).
 */
import { hexOffset, hexPairs } from '../../../utils/hex';
import type { ByteRange, BytesSummary } from './diff-answer';

/** A side's bytes (diff-read.ts's `SideLines`, or a test's) */
export interface SideSource {
  bytes(start: number, end: number): Promise<Uint8Array>;
}

/** The words the text's notes use, in the page's language */
export interface DiffTextWords {
  /** More ranges differ than were read */
  cut: (shown: number, all: number) => string;
  /** `side` is `by` bytes longer */
  longer: (side: 'a' | 'b', by: number) => string;
  /** A range's bytes past those written */
  more: (bytes: number) => string;
}

const encoder = new TextEncoder();
/** A range's bytes written: the rest is counted */
export const RANGE_BYTES = 256;

/** An offset as the Hex view writes it */
export function offsetText(n: number, digits = 8): string {
  return `0x${hexOffset(n, digits)}`;
}

export async function* rangesText(
  ranges: readonly ByteRange[],
  summary: BytesSummary,
  cut: boolean,
  sides: { a: SideSource; b: SideSource },
  names: { a: string; b: string },
  words: DiffTextWords
): AsyncGenerator<Uint8Array> {
  yield encoder.encode(`--- ${names.a}\n+++ ${names.b}\n`);
  const digits = Math.max(8, Math.max(summary.sizeA, summary.sizeB).toString(16).length);
  for (const r of ranges) {
    const n = r.end - r.start;
    yield encoder.encode(
      `@@ ${offsetText(r.start, digits)}-${offsetText(r.end - 1, digits)} (${n}) @@\n`
    );
    const shown = Math.min(n, RANGE_BYTES);
    const a = await sides.a.bytes(r.start, r.start + shown);
    const b = await sides.b.bytes(r.start, r.start + shown);
    let out = '';
    for (let at = 0; at < shown; at += 16) {
      const row = (x: Uint8Array) => hexPairs(x.subarray(at, at + 16));
      out += `-${offsetText(r.start + at, digits)}  ${row(a)}\n`;
      out += `+${offsetText(r.start + at, digits)}  ${row(b)}\n`;
    }
    if (n > shown) out += `${words.more(n - shown)}\n`;
    yield encoder.encode(out);
  }
  if (cut) yield encoder.encode(`${words.cut(ranges.length, summary.ranges)}\n`);
  if (summary.sizeA !== summary.sizeB) {
    const longer = summary.sizeA > summary.sizeB ? 'a' : 'b';
    yield encoder.encode(`${words.longer(longer, Math.abs(summary.sizeA - summary.sizeB))}\n`);
  }
}

/** The pieces joined, up to `max` bytes: past them, `tooLarge` */
export async function joinPieces(
  pieces: AsyncIterable<Uint8Array>,
  max = Number.POSITIVE_INFINITY,
  tooLarge = () => new Error('Too large')
): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let length = 0;
  for await (const p of pieces) {
    length += p.length;
    if (length > max) throw tooLarge();
    parts.push(p);
  }
  const all = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}
