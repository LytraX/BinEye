/**
 * The Diff monitor's text, for its Copy and its Save: in Lines, the unified diff (`--- A`, `+++ B`,
 * each `@@ -a,n +b,n @@` group with 3 lines of context, as `diff -u` writes it); in Bytes, each
 * differing range's offset and its bytes, A's (`-`) over B's (`+`), 16 to a line. A note ends it
 * when the budget stopped the diff, when more ranges differ than were read, and when the sizes
 * differ. Written as UTF-8 bytes, a piece at a time: a Save streams them into its file, a Copy
 * joins them (up to its limit).
 */
import { hexOffset, hexPairs } from '../../../utils/hex';
import {
  CONTEXT,
  type ByteRange,
  type BytesSummary,
  type Hunk,
  type LinesSummary,
} from './diff-answer';

/** A side's lines and bytes (diff-read.ts's `SideLines`, or a test's) */
export interface SideSource {
  line(n: number): Promise<{ bytes: Uint8Array; cut: boolean }>;
  bytes(start: number, end: number): Promise<Uint8Array>;
}

/** The words the text's notes use, in the page's language */
export interface DiffTextWords {
  /**
   * The budget stopped the diff: lines from `a` of A and `b` of B (from 1) aren't compared. None:
   * it's said elsewhere, and the text is a patch alone
   */
  stopped?: (a: number, b: number) => string;
  /** More ranges differ than were read */
  cut: (shown: number, all: number) => string;
  /** `side` is `by` bytes longer */
  longer: (side: 'a' | 'b', by: number) => string;
  /** A range's bytes past those written */
  more: (bytes: number) => string;
}

const encoder = new TextEncoder();
const NO_NEWLINE = '\n\\ No newline at end of file\n';
/** A range's bytes written: the rest is counted */
export const RANGE_BYTES = 256;

/** The hunks grouped as `diff -u` groups them: changes closer than twice the context share one */
export function hunkGroups(hunks: readonly Hunk[], context = CONTEXT): Hunk[][] {
  const groups: Hunk[][] = [];
  for (const h of hunks) {
    const g = groups[groups.length - 1];
    const last = g?.[g.length - 1];
    if (last && h.a - (last.a + last.an) <= context * 2) g.push(h);
    else groups.push([h]);
  }
  return groups;
}

/**
 * The hunks with the first pair of lines the diff kept equal taken into the first hunk, for two
 * sides that each have that line (`patchLines`)
 */
export function withFirstLines(hunks: readonly Hunk[]): Hunk[] {
  const [first, ...rest] = hunks;
  const atStart = first !== undefined && first.a === 0 && first.b === 0;
  // A side's lines before the first pair the diff kept equal, and that pair's
  const lead = atStart ? { a: 0, an: first.an, b: 0, bn: first.bn } : { a: 0, an: 0, b: 0, bn: 0 };
  if (!lead.an || !lead.bn) {
    lead.an++;
    lead.bn++;
  }
  const out: Hunk[] = [lead];
  // Hunks the widened one reaches join it
  for (const h of atStart ? rest : hunks) {
    const last = out[out.length - 1];
    if (h.a < last.a + last.an || h.b < last.b + last.bn) {
      last.an = Math.max(last.a + last.an, h.a + h.an) - last.a;
      last.bn = Math.max(last.b + last.bn, h.b + h.bn) - last.b;
    } else out.push({ ...h });
  }
  return out;
}

/** The line of `side`'s other side that the diff kept equal with line `n`; null: `n` is in a hunk */
export function partnerOf(hunks: readonly Hunk[], side: 'a' | 'b', n: number): number | null {
  let shift = 0;
  for (const h of hunks) {
    const [start, count, other] = side === 'a' ? [h.a, h.an, h.bn] : [h.b, h.bn, h.an];
    if (n < start) break;
    if (n < start + count) return null;
    shift += other - count;
  }
  return n + shift;
}

/** The hunks with the pair of lines `a` and `b`, which the diff kept equal, taken into them */
export function withPair(hunks: readonly Hunk[], a: number, b: number): Hunk[] {
  const all = [...hunks, { a, an: 1, b, bn: 1 }].sort((x, y) => x.a - y.a || x.b - y.b);
  const out: Hunk[] = [];
  for (const h of all) {
    const last = out[out.length - 1];
    // Joined when no line is kept equal between them, on either side
    if (last && h.a <= last.a + last.an && h.b <= last.b + last.bn) {
      last.an = Math.max(last.a + last.an, h.a + h.an) - last.a;
      last.bn = Math.max(last.b + last.bn, h.b + h.bn) - last.b;
    } else out.push({ ...h });
  }
  return out;
}

/**
 * The hunks with each pair the diff kept equal whose lines end differently taken into them: a
 * line without a line break, a side's last, is context only beside another without one, so `\ No
 * newline at end of file` only ever follows a side's last line. `unbroken`: the side's last line
 * has no line break
 */
export function withEndsMatched(
  hunks: readonly Hunk[],
  lines: { a: number; b: number },
  unbroken: { a: boolean; b: boolean }
): readonly Hunk[] {
  let out = hunks;
  const last = { a: lines.a - 1, b: lines.b - 1 };
  for (const side of ['a', 'b'] as const) {
    if (!unbroken[side] || last[side] < 0) continue;
    const other = side === 'a' ? 'b' : 'a';
    const partner = partnerOf(out, side, last[side]);
    if (partner === null || (partner === last[other] && unbroken[other])) continue;
    out = side === 'a' ? withPair(out, last.a, partner) : withPair(out, partner, last.b);
  }
  return out;
}

/** What the line diff left out of a side: nothing, its BOM, or the whole side, a BOM alone */
export type SkippedBom = 'none' | 'bom' | 'alone';

/**
 * A patch's hunks and line counts, from a line diff that skipped BOMs. A BOM is part of its side's
 * first line, so that line is context only beside a first line with a BOM too; and a side that is
 * a BOM alone has one line, the BOM, which the line diff never saw.
 */
export function patchLines(
  hunks: readonly Hunk[],
  lines: { a: number; b: number },
  skipped: { a: SkippedBom; b: SkippedBom }
): { hunks: readonly Hunk[]; lines: { a: number; b: number } } {
  const alone = { a: skipped.a === 'alone', b: skipped.b === 'alone' };
  if (alone.a || alone.b) {
    const counted = { a: alone.a ? 1 : lines.a, b: alone.b ? 1 : lines.b };
    if (alone.a && alone.b) return { hunks: [], lines: counted };
    return { hunks: [{ a: 0, an: counted.a, b: 0, bn: counted.b }], lines: counted };
  }
  // The first pair the diff kept equal: past the first hunk, when that one opens both sides
  const [first] = hunks;
  const atStart = first !== undefined && first.a === 0 && first.b === 0;
  const pair = atStart ? { a: first.an, b: first.bn } : { a: 0, b: 0 };
  const hasBom = (side: 'a' | 'b') => pair[side] === 0 && skipped[side] === 'bom';
  const paired = pair.a < lines.a && pair.b < lines.b;
  if (paired && hasBom('a') !== hasBom('b')) return { hunks: withFirstLines(hunks), lines };
  return { hunks, lines };
}

/**
 * A range's numbers as `diff -u` writes them: from 1, the count left out when it's 1; an empty
 * range names the line before it
 */
function range(start: number, count: number): string {
  if (count === 1) return `${start + 1}`;
  return `${count === 0 ? start : start + 1},${count}`;
}

export async function* unifiedText(
  hunks: readonly Hunk[],
  summary: LinesSummary,
  sides: { a: SideSource; b: SideSource },
  names: { a: string; b: string },
  words: DiffTextWords,
  context = CONTEXT
): AsyncGenerator<Uint8Array> {
  yield encoder.encode(`--- ${names.a}\n+++ ${names.b}\n`);
  const endA = summary.stopped ? summary.stopA : summary.linesA;
  const line = async (prefix: string, side: SideSource, n: number) => {
    const { bytes } = await side.line(n);
    const ended = bytes.length > 0 && bytes[bytes.length - 1] === 0x0a;
    const parts = [encoder.encode(prefix), bytes];
    if (!ended) parts.push(encoder.encode(NO_NEWLINE));
    return parts;
  };
  for (const group of hunkGroups(hunks, context)) {
    const first = group[0];
    const last = group[group.length - 1];
    const fromA = Math.max(0, first.a - context);
    const lead = first.a - fromA;
    const toA = Math.min(endA, last.a + last.an + context);
    const trail = toA - (last.a + last.an);
    const fromB = first.b - lead;
    const countA = toA - fromA;
    const countB = last.b + last.bn + trail - fromB;
    yield encoder.encode(`@@ -${range(fromA, countA)} +${range(fromB, countB)} @@\n`);
    let a = fromA;
    for (const h of group) {
      for (; a < h.a; a++) yield* await line(' ', sides.a, a);
      for (let k = 0; k < h.an; k++) yield* await line('-', sides.a, h.a + k);
      for (let k = 0; k < h.bn; k++) yield* await line('+', sides.b, h.b + k);
      a = h.a + h.an;
    }
    for (; a < toA; a++) yield* await line(' ', sides.a, a);
  }
  if (summary.stopped && words.stopped)
    yield encoder.encode(`${words.stopped(summary.stopA + 1, summary.stopB + 1)}\n`);
}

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
export async function joinText(
  pieces: AsyncGenerator<Uint8Array>,
  max: number,
  tooLarge: () => Error
): Promise<string> {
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
  return new TextDecoder().decode(all);
}
