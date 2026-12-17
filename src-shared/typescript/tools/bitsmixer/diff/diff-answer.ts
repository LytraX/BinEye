/**
 * The Diff monitor's answer (UI.md, "The Diff monitor"), as the engine's line diff and byte diff
 * give it: their summaries, the line diff's hunks and the byte diff's ranges, each a row of 64-bit
 * numbers; and the code unit a side's lines end in.
 */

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
