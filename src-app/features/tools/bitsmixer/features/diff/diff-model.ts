/**
 * The Diff monitor's rows (UI.md, "The Diff monitor"): what its view draws, from the engine's
 * answer. Pure, so Jest tests it whole; the view reads the lines and bytes the rows name.
 *
 * - **Lines:** the hunks (A's first line and count, B's first line and count) become rows: each
 *   hunk's removed lines, then its added lines; between hunks the unchanged lines, 3 of context
 *   on each side of a change and the rest folded into one row ("⋯ 214 unchanged lines") that a
 *   click unfolds. Within a hunk, a removed line is paired with the added line most like it, in
 *   order (`alignPairs`); the view marks the characters that differ in a pair that's mostly
 *   alike, and gives other lines their colour only.
 * - **Bytes:** the value's rows of 16 (or 8, or 4) bytes; a row holding a differing byte is shown
 *   twice, A's bytes over B's, and the rows between them folded the same way, with no context.
 *   A size difference is a note after the last row.
 *
 * The rows are kept as runs (`RowList`), so a fold of a million lines unfolds into one run, not a
 * million objects.
 */
import type { DecodedSegment } from '@shared/tools/bitsmixer/encodings/encodings';
import { isWide, TAB } from '@/bitsmixer/features/text/text-layout';

/** A change in the line diff: A's lines [a, a + an) became B's lines [b, b + bn) (from 0) */
export interface Hunk {
  a: number;
  an: number;
  b: number;
  bn: number;
}

export interface LinesSummary {
  linesA: number;
  linesB: number;
  hunks: number;
  removed: number;
  added: number;
  /** The budget stopped it: lines from `stopA` of A and `stopB` of B aren't compared */
  stopped: boolean;
  stopA: number;
  stopB: number;
}

/** A differing range of bytes, [start, end) */
export interface ByteRange {
  start: number;
  end: number;
}

export interface BytesSummary {
  sizeA: number;
  sizeB: number;
  ranges: number;
  /** Bytes that differ in the common length */
  differing: number;
}

/** Lines of context around a change */
export const CONTEXT = 3;
/** Differing ranges the view reads and shows: past them it says so (`changes` counts them all) */
export const RANGES_SHOWN = 65536;
/** A pair's characters compared for the marks, from the line's start */
export const MARK_CHARS = 1000;
/** The largest pair (its differing middles' lengths multiplied) compared character by character */
const MARK_CELLS = 40000;

function u64s(bytes: Uint8Array, count: number): number[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[] = [];
  for (let i = 0; i < count && (i + 1) * 8 <= bytes.byteLength; i++) {
    out.push(Number(v.getBigUint64(i * 8, true)));
  }
  return out;
}

export function parseHunks(bytes: Uint8Array): Hunk[] {
  const n = Math.floor(bytes.byteLength / 32);
  const all = u64s(bytes, n * 4);
  const out: Hunk[] = [];
  for (let i = 0; i < n; i++) {
    out.push({ a: all[i * 4], an: all[i * 4 + 1], b: all[i * 4 + 2], bn: all[i * 4 + 3] });
  }
  return out;
}

export function parseLinesSummary(bytes: Uint8Array): LinesSummary | null {
  if (bytes.byteLength < 64) return null;
  const [linesA, linesB, hunks, removed, added, stopped, stopA, stopB] = u64s(bytes, 8);
  return { linesA, linesB, hunks, removed, added, stopped: stopped !== 0, stopA, stopB };
}

export function parseRanges(bytes: Uint8Array): ByteRange[] {
  const n = Math.floor(bytes.byteLength / 16);
  const all = u64s(bytes, n * 2);
  const out: ByteRange[] = [];
  for (let i = 0; i < n; i++) out.push({ start: all[i * 2], end: all[i * 2 + 1] });
  return out;
}

export function parseBytesSummary(bytes: Uint8Array): BytesSummary | null {
  if (bytes.byteLength < 32) return null;
  const [sizeA, sizeB, ranges, differing] = u64s(bytes, 4);
  return { sizeA, sizeB, ranges, differing };
}

// ---- runs of rows --------------------------------------------------------------------------------

interface Run<T> {
  first: number;
  n: number;
  row: (k: number) => T;
}

/** Rows kept as runs: `at(i)` finds a row's run by a binary search */
export class RowList<T> {
  private runs: Run<T>[] = [];
  count = 0;

  push(n: number, row: (k: number) => T): void {
    if (n <= 0) return;
    this.runs.push({ first: this.count, n, row });
    this.count += n;
  }

  at(i: number): T | undefined {
    if (i < 0 || i >= this.count) return undefined;
    let lo = 0;
    let hi = this.runs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.runs[mid].first <= i) lo = mid;
      else hi = mid - 1;
    }
    const r = this.runs[lo];
    return r.row(i - r.first);
  }
}

// ---- lines ---------------------------------------------------------------------------------------

export type LineRow =
  | { kind: 'same'; a: number; b: number }
  /**
   * A removed line, the `k`-th of hunk `hunk`; `pair`: the added line it's paired with (null until
   * the view has paired the hunk's lines, or none)
   */
  | { kind: 'del'; a: number; hunk: number; k: number; pair: number | null }
  | { kind: 'add'; b: number; hunk: number; k: number; pair: number | null }
  /** Unchanged lines folded: A's [a, a + lines), B's [b, b + lines) */
  | { kind: 'fold'; a: number; b: number; lines: number }
  /** The budget stopped the diff here */
  | { kind: 'stop'; a: number; b: number };

export interface Rows<T> {
  rows: RowList<T>;
  /** The row each change starts at, in order: previous and next go there */
  changes: number[];
}

/**
 * The unified rows of a line diff. `unfolded`: the folds opened, by their first line of A.
 * Unchanged runs keep `context` lines on each side of a change; the rest is one fold row (a single
 * line is shown, not folded: its row would be the fold's)
 */
export function lineRows(
  hunks: readonly Hunk[],
  summary: LinesSummary,
  unfolded: ReadonlySet<number>,
  context = CONTEXT
): Rows<LineRow> {
  const rows = new RowList<LineRow>();
  const changes: number[] = [];
  const endA = summary.stopped ? summary.stopA : summary.linesA;
  const endB = summary.stopped ? summary.stopB : summary.linesB;
  const same = (a: number, b: number, n: number) =>
    rows.push(n, k => ({ kind: 'same', a: a + k, b: b + k }));
  let pa = 0;
  let pb = 0;
  const gap = (toA: number, before: boolean, after: boolean) => {
    const n = toA - pa;
    if (n <= 0) return;
    const lead = before ? Math.min(context, n) : 0;
    const trail = after ? Math.min(context, n - lead) : 0;
    const hidden = n - lead - trail;
    const at = pa + lead;
    if (hidden <= 1 || unfolded.has(at)) {
      same(pa, pb, n);
      return;
    }
    same(pa, pb, lead);
    const fold: LineRow = { kind: 'fold', a: at, b: pb + lead, lines: hidden };
    rows.push(1, () => fold);
    same(at + hidden, pb + lead + hidden, trail);
  };
  hunks.forEach((h, i) => {
    gap(h.a, i > 0, true);
    pa = h.a;
    pb = h.b;
    changes.push(rows.count);
    rows.push(h.an, k => ({ kind: 'del', a: h.a + k, hunk: i, k, pair: null }));
    rows.push(h.bn, k => ({ kind: 'add', b: h.b + k, hunk: i, k, pair: null }));
    pa = h.a + h.an;
    pb = h.b + h.bn;
  });
  gap(endA, hunks.length > 0, false);
  if (summary.stopped) {
    const stop: LineRow = { kind: 'stop', a: endA, b: endB };
    rows.push(1, () => stop);
  }
  return { rows, changes };
}

// ---- bytes ---------------------------------------------------------------------------------------

export type ByteRow =
  /** A row of the value where A and B differ: `side`'s bytes */
  | { kind: 'a' | 'b'; row: number }
  /** A row the same in both */
  | { kind: 'same'; row: number }
  /** Identical rows folded: [row, row + rows) */
  | { kind: 'fold'; row: number; rows: number }
  /** After the last row: the sizes differ, or more ranges than are shown */
  | { kind: 'note'; note: 'longer' | 'cut' };

/**
 * The rows of a byte diff, `rowBytes` a row. `unfolded`: the folds opened, by their first row.
 * `cut`: more ranges than were read
 */
export function byteRows(
  ranges: readonly ByteRange[],
  summary: BytesSummary,
  rowBytes: number,
  unfolded: ReadonlySet<number>,
  cut = false
): Rows<ByteRow> {
  const rows = new RowList<ByteRow>();
  const changes: number[] = [];
  const common = Math.min(summary.sizeA, summary.sizeB);
  const total = Math.ceil(common / rowBytes);
  let next = 0;
  const gap = (to: number) => {
    const n = to - next;
    if (n <= 0) return;
    if (n === 1 || unfolded.has(next)) {
      const from = next;
      rows.push(n, k => ({ kind: 'same', row: from + k }));
      return;
    }
    const fold: ByteRow = { kind: 'fold', row: next, rows: n };
    rows.push(1, () => fold);
  };
  let i = 0;
  while (i < ranges.length) {
    // The rows the next ranges cover, joined while they touch
    const first = Math.floor(ranges[i].start / rowBytes);
    let last = Math.floor((ranges[i].end - 1) / rowBytes);
    i++;
    while (i < ranges.length && Math.floor(ranges[i].start / rowBytes) <= last + 1) {
      last = Math.max(last, Math.floor((ranges[i].end - 1) / rowBytes));
      i++;
    }
    gap(first);
    changes.push(rows.count);
    rows.push((last - first + 1) * 2, k => ({
      kind: k % 2 === 0 ? 'a' : 'b',
      row: first + (k >> 1),
    }));
    next = last + 1;
  }
  if (!cut) gap(total);
  if (cut) {
    const note: ByteRow = { kind: 'note', note: 'cut' };
    rows.push(1, () => note);
  }
  if (summary.sizeA !== summary.sizeB) {
    const note: ByteRow = { kind: 'note', note: 'longer' };
    changes.push(rows.count);
    rows.push(1, () => note);
  }
  return { rows, changes };
}

/** Which side is longer, and by how much; null for the same size */
export function lengthDifference(s: BytesSummary): { side: 'a' | 'b'; by: number } | null {
  if (s.sizeA === s.sizeB) return null;
  return s.sizeA > s.sizeB
    ? { side: 'a', by: s.sizeA - s.sizeB }
    : { side: 'b', by: s.sizeB - s.sizeA };
}

// ---- moving between changes ----------------------------------------------------------------------

/** Rows over a change when previous or next brings it into view: its context shows */
export const LEAD_ROWS = 3;

/** The top row that shows a change at `row` */
export function topFor(row: number): number {
  return Math.max(0, row - LEAD_ROWS);
}

/**
 * The change after the one the view shows at `top`, or null; null too when the view can't move
 * down to it (its top at most `maxTop`: the changes left are on screen already)
 */
export function nextChange(
  changes: readonly number[],
  top: number,
  maxTop = Number.POSITIVE_INFINITY
): number | null {
  for (const c of changes) if (Math.min(topFor(c), maxTop) > top) return c;
  return null;
}

/** The change before the one the view shows at `top`, or null */
export function previousChange(changes: readonly number[], top: number): number | null {
  for (let i = changes.length - 1; i >= 0; i--) if (topFor(changes[i]) < top) return changes[i];
  return null;
}

// ---- pairing a hunk's lines ---------------------------------------------------------------------

/** A hunk's lines paired by likeness when it has at most this many lines in all */
export const PAIR_LINES = 400;
/** ... and at most this many removed × added */
const PAIR_CELLS = 40000;
/** The likeness (`likeness`) of lines that may pair */
const PAIR_LIKENESS = 0.5;

/** A hunk's pairs: for its k-th removed line, the added line's place in the hunk, or -1 */
export interface HunkPairs {
  del: Int32Array;
  add: Int32Array;
}

/** Whether a hunk's lines are paired by likeness (`alignPairs`), else by place (`placePairs`) */
export function pairsByLikeness(h: Hunk): boolean {
  return h.an + h.bn <= PAIR_LINES && h.an * h.bn <= PAIR_CELLS;
}

/** Characters of a line its likeness reads: the pairing of a hunk at the limits stays quick */
const LIKENESS_CHARS = 128;

/** A line's character pairs, as ids (each once, sorted) and their counts; ids shared by the hunk */
interface Bigrams {
  ids: Int32Array;
  counts: Int32Array;
  /** The characters read */
  n: number;
}

/** The hunk's numbering: each character, then each pair of character numbers, an id */
interface Numbering {
  chars: Map<string, number>;
  pairs: Map<number, number>;
}

function bigramsOf(line: readonly string[], ids: Numbering): Bigrams {
  const n = Math.min(line.length, LIKENESS_CHARS);
  const all = new Int32Array(Math.max(0, n - 1));
  let previous = -1;
  for (let i = 0; i < n; i++) {
    let c = ids.chars.get(line[i]);
    if (c === undefined) {
      c = ids.chars.size;
      ids.chars.set(line[i], c);
    }
    if (i > 0) {
      // A hunk's lines hold at most 400 × LIKENESS_CHARS characters: a pair's key is exact
      const key = previous * 65536 + c;
      let id = ids.pairs.get(key);
      if (id === undefined) {
        id = ids.pairs.size;
        ids.pairs.set(key, id);
      }
      all[i - 1] = id;
    }
    previous = c;
  }
  all.sort();
  let distinct = 0;
  for (let k = 0; k < all.length; k++) if (k === 0 || all[k] !== all[k - 1]) distinct++;
  const out = { ids: new Int32Array(distinct), counts: new Int32Array(distinct), n };
  let d = -1;
  for (let k = 0; k < all.length; k++) {
    if (k === 0 || all[k] !== all[k - 1]) out.ids[++d] = all[k];
    out.counts[d]++;
  }
  return out;
}

/** Two lines under two characters each: alike (1) only when equal */
function shortLikeness(x: readonly string[], y: readonly string[], na: number, nb: number): number {
  if (na !== nb) return 0;
  for (let i = 0; i < na; i++) if (x[i] !== y[i]) return 0;
  return 1;
}

/**
 * A hunk's removed lines (`a`) paired with its added lines (`b`), as their characters: each pair
 * the most alike, in order (no pairs cross), the total likeness the largest. Likeness is the share
 * of character pairs two lines have in common (Dice's coefficient), over their first
 * `LIKENESS_CHARS` characters. Lines less alike than `PAIR_LIKENESS` stay unpaired; a pair whose
 * lengths alone keep it under that isn't compared
 */
export function alignPairs(a: readonly (readonly string[])[], b: readonly (readonly string[])[]) {
  const n = a.length;
  const m = b.length;
  const numbering: Numbering = { chars: new Map(), pairs: new Map() };
  const ga = a.map(l => bigramsOf(l, numbering));
  const gb = b.map(l => bigramsOf(l, numbering));
  const like = new Float64Array(n * m);
  // A removed line's pair counts by id, spread out once for all the added lines
  const counts = new Int32Array(numbering.pairs.size);
  for (let i = 0; i < n; i++) {
    const x = ga[i];
    const na = x.n;
    for (let k = 0; k < x.ids.length; k++) counts[x.ids[k]] = x.counts[k];
    for (let j = 0; j < m; j++) {
      const y = gb[j];
      const nb = y.n;
      let alike: number;
      if (na < 2 || nb < 2) alike = shortLikeness(a[i], b[j], na, nb);
      else {
        // At most the shorter line's pairs are common
        const most = (2 * (Math.min(na, nb) - 1)) / (na - 1 + nb - 1);
        if (most < PAIR_LIKENESS) continue;
        let common = 0;
        for (let k = 0; k < y.ids.length; k++) {
          const c = counts[y.ids[k]];
          if (c) common += c < y.counts[k] ? c : y.counts[k];
        }
        alike = (2 * common) / (na - 1 + nb - 1);
      }
      like[i * m + j] = alike >= PAIR_LIKENESS ? alike : 0;
    }
    for (const id of x.ids) counts[id] = 0;
  }
  // best[i][j]: the most likeness pairing a[i..] with b[j..]
  const w = m + 1;
  const best = new Float64Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) {
      const x = like[i * m + j];
      best[i * w + j] = Math.max(
        best[(i + 1) * w + j],
        best[i * w + j + 1],
        x > 0 ? x + best[(i + 1) * w + j + 1] : 0
      );
    }
  const pairs: HunkPairs = { del: new Int32Array(n).fill(-1), add: new Int32Array(m).fill(-1) };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const x = like[i * m + j];
    if (x > 0 && best[i * w + j] === x + best[(i + 1) * w + j + 1]) {
      pairs.del[i] = j;
      pairs.add[j] = i;
      i++;
      j++;
    } else if (best[i * w + j] === best[(i + 1) * w + j]) i++;
    else j++;
  }
  return pairs;
}

/** A hunk too large to pair by likeness: by place, the marks then only where a pair is alike */
export function placePairs(h: Hunk): HunkPairs {
  const n = Math.min(h.an, h.bn);
  const del = new Int32Array(h.an).fill(-1);
  const add = new Int32Array(h.bn).fill(-1);
  for (let k = 0; k < n; k++) {
    del[k] = k;
    add[k] = k;
  }
  return { del, add };
}

// ---- the changed characters in a pair ------------------------------------------------------------

/** Ranges of a line's characters (its cells) [start, end) */
export type Marks = [number, number][];

/**
 * The characters of a removed line (`a`) and its added line (`b`) that differ, by the longest
 * common subsequence of their characters (after their common start and end). Only the first
 * `MARK_CHARS` are compared; a middle too large to compare is marked whole. Only a pair mostly
 * alike is marked: at least half the longer line's characters in common; other pairs get their
 * rows' colours only
 */
export function charMarks(a: readonly string[], b: readonly string[]): { a: Marks; b: Marks } {
  const A = a.slice(0, MARK_CHARS);
  const B = b.slice(0, MARK_CHARS);
  let p = 0;
  while (p < A.length && p < B.length && A[p] === B[p]) p++;
  let s = 0;
  while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
  const ma = A.slice(p, A.length - s);
  const mb = B.slice(p, B.length - s);
  if (!ma.length && !mb.length) return { a: [], b: [] };
  const alike = (common: number) => 2 * common >= Math.max(A.length, B.length);
  const whole = () => ({
    a: ma.length ? ([[p, p + ma.length]] as Marks) : [],
    b: mb.length ? ([[p, p + mb.length]] as Marks) : [],
  });
  if (!ma.length || !mb.length || ma.length * mb.length > MARK_CELLS) {
    return alike(p + s) ? whole() : { a: [], b: [] };
  }
  // The LCS table, from the end, so the walk below goes forward
  const w = mb.length + 1;
  const t = new Uint16Array((ma.length + 1) * w);
  for (let i = ma.length - 1; i >= 0; i--) {
    for (let j = mb.length - 1; j >= 0; j--) {
      t[i * w + j] =
        ma[i] === mb[j]
          ? t[(i + 1) * w + j + 1] + 1
          : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    }
  }
  if (!alike(p + s + t[0])) return { a: [], b: [] };
  const marksA: Marks = [];
  const marksB: Marks = [];
  const mark = (m: Marks, at: number) => {
    const last = m[m.length - 1];
    if (last && last[1] === at) last[1] = at + 1;
    else m.push([at, at + 1]);
  };
  let i = 0;
  let j = 0;
  while (i < ma.length || j < mb.length) {
    if (i < ma.length && j < mb.length && ma[i] === mb[j]) {
      i++;
      j++;
    } else if (j >= mb.length || (i < ma.length && t[(i + 1) * w + j] >= t[i * w + j + 1])) {
      mark(marksA, p + i++);
    } else {
      mark(marksB, p + j++);
    }
  }
  return { a: marksA, b: marksB };
}

// ---- a line's text -------------------------------------------------------------------------------

/** A character of a line as drawn: the Text view's cells, on one row (no wrapping) */
export interface LineCell {
  /** What is drawn: the character, its picture, or `\xNN` */
  text: string;
  col: number;
  width: number;
  /** What the marks compare: the character, or the invalid byte */
  key: string;
  control?: boolean;
  bad?: boolean;
}

const hex2 = (b: number) => b.toString(16).padStart(2, '0');

/**
 * A line's cells, as the Text view lays a row out: a tab to the next multiple of `TAB` columns, a
 * control as its picture, a wide character in two columns, each invalid byte as `\xNN`.
 * `segments`: the line's bytes decoded (in its side's encoding), its ending left out
 */
export function lineCells(segments: readonly DecodedSegment[], data: Uint8Array): LineCell[] {
  const cells: LineCell[] = [];
  let col = 0;
  for (const s of segments) {
    if (s.kind === 'bad') {
      for (let i = s.start; i < s.end; i++) {
        const text = `\\x${hex2(data[i])}`;
        cells.push({ text, col, width: 4, key: text, bad: true });
        col += 4;
      }
      continue;
    }
    for (const ch of s.text) {
      const cp = ch.codePointAt(0) ?? 0;
      if (cp === 0x09) {
        cells.push({ text: '', col, width: TAB - (col % TAB), key: ch });
      } else if (cp < 0x20 || cp === 0x7f) {
        const text = String.fromCodePoint(cp === 0x7f ? 0x2421 : 0x2400 + cp);
        cells.push({ text, col, width: 1, key: ch, control: true });
      } else {
        cells.push({ text: ch, col, width: isWide(cp) ? 2 : 1, key: ch });
      }
      col += cells[cells.length - 1].width;
    }
  }
  return cells;
}

/** An ending's cells after a line's (endings compared): its pictures */
export function endingCells(cells: readonly LineCell[], ending: '' | '\n' | '\r\n'): LineCell[] {
  const last = cells[cells.length - 1];
  let col = last ? last.col + last.width : 0;
  return Array.from(endingPictures(ending), text => ({
    text,
    col: col++,
    width: 1,
    key: text,
    control: true,
  }));
}

/** The code unit a side's lines end in: a byte, or UTF-16's or UTF-32's unit in its order */
export interface LineUnit {
  width: 1 | 2 | 4;
  littleEndian: boolean;
}

export const BYTE_UNIT: LineUnit = { width: 1, littleEndian: true };

/** An encoding's line unit, from its kind */
export function lineUnitOf(kind: string): LineUnit {
  if (kind === 'utf-16le' || kind === 'utf-16be')
    return { width: 2, littleEndian: kind === 'utf-16le' };
  if (kind === 'utf-32le' || kind === 'utf-32be')
    return { width: 4, littleEndian: kind === 'utf-32le' };
  return BYTE_UNIT;
}

/** The code unit at byte `at` of `bytes` (whole: `at + width` is in it) */
export function unitAt(bytes: Uint8Array, at: number, u: LineUnit): number {
  if (u.width === 1) return bytes[at];
  let v = 0;
  for (let k = 0; k < u.width; k++)
    v |= bytes[at + (u.littleEndian ? k : u.width - 1 - k)] << (8 * k);
  return v >>> 0;
}

/** A line's bytes without its ending (LF, or CR and LF, in the side's unit), and its ending */
export function splitEnding(
  line: Uint8Array,
  u: LineUnit = BYTE_UNIT
): { body: Uint8Array; ending: '' | '\n' | '\r\n' } {
  const w = u.width;
  const n = line.length - (line.length % w);
  if (n >= w && unitAt(line, n - w, u) === 0x0a) {
    if (n >= 2 * w && unitAt(line, n - 2 * w, u) === 0x0d)
      return { body: line.subarray(0, n - 2 * w), ending: '\r\n' };
    return { body: line.subarray(0, n - w), ending: '\n' };
  }
  return { body: line, ending: '' };
}

/**
 * The marks of a pair's endings, on `cells` (the line's cells, its ending's pictures last): the
 * pictures of `mine`'s ending that the other's doesn't end with
 */
export function endingMarks(
  cells: readonly LineCell[],
  mine: '' | '\n' | '\r\n',
  other: '' | '\n' | '\r\n'
): Marks {
  const x = endingPictures(mine);
  const y = endingPictures(other);
  let common = 0;
  while (
    common < x.length &&
    common < y.length &&
    x[x.length - 1 - common] === y[y.length - 1 - common]
  )
    common++;
  const marked = x.length - common;
  return marked ? [[cells.length - x.length, cells.length - x.length + marked]] : [];
}

/** An ending drawn as its control pictures: ␍␊, ␊, or nothing */
export function endingPictures(ending: '' | '\n' | '\r\n'): string {
  return ending === '\r\n' ? '␍␊' : ending === '\n' ? '␊' : '';
}

/** A line's pair as `lineDrawing` compares it: its characters' keys and its ending */
export interface PairLine {
  keys: readonly string[];
  ending: '' | '\n' | '\r\n';
}

/**
 * A line's cells and marks as drawn: with endings compared, its ending's pictures after its
 * characters, so every row shows its ending. Beside a pair (`other`), the characters that differ
 * are marked (`charMarks`), and the ending when the pair's ending differs
 */
export function lineDrawing(
  body: LineCell[],
  ending: '' | '\n' | '\r\n',
  other: PairLine | null,
  compareEndings: boolean,
  cut = false
): { cells: LineCell[]; marks: Marks } {
  const cells = compareEndings ? [...body, ...endingCells(body, ending)] : body;
  if (!other) return { cells, marks: [] };
  const marks = charMarks(
    body.map(c => c.key),
    other.keys
  ).a;
  // A line cut for the view (either of the pair) has no ending read: the endings aren't compared
  if (compareEndings && !cut && ending !== other.ending)
    marks.push(...endingMarks(cells, ending, other.ending));
  return { cells, marks };
}
