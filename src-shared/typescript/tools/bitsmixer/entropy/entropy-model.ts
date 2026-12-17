/**
 * The Entropy view's model (UI.md, "The Entropy view"): what it reads from the engine's
 * Entropy and Byte frequency ops, and what it draws. Pure, so it's tested.
 *
 * - **Per block** is a list of numbers, each a 12-byte float number value (core/number.h: 01 01 40
 *   00, then the binary64), side by side: a list of one length has no index, so item k is at
 *   12k, and the page reads them as they stream, a window at a time. The list's 64-byte trailer
 *   comes at the end, once the value is whole (its size says where the items stop).
 * - **Wider than a pixel:** more blocks than the plot's pixels are drawn by each pixel column's
 *   least and greatest entropy, so a spike in one block of thousands isn't lost.
 */
import type { BmWindow } from '../client/types';
import { itemRange, LIST_TRAILER, readListTrailer } from '../list-value';
import { readNumber } from '../number-value';
import { ENTROPY_BLOCK_MAX, ENTROPY_BLOCK_MIN } from '@shared/tools/bitsmixer/projection/sheet';

/** A number item of Per block: its head and a binary64 */
export const ENTROPY_ITEM = 12;
/** Blocks one request reads */
export const BLOCKS_CHUNK = 8192;

/**
 * The entropies in a window of Per block's bytes: `bytes` from item `first`, at most `limit` items
 * (the value's items when its size is known). A truncated last item is left for the next window
 */
export function readEntropies(bytes: Uint8Array, limit = Number.POSITIVE_INFINITY): number[] {
  const out: number[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (
    let at = 0;
    at + ENTROPY_ITEM <= bytes.byteLength && out.length < limit;
    at += ENTROPY_ITEM
  ) {
    // A float number value; anything else isn't an entropy (the trailer, read too far)
    if (bytes[at] !== 1 || bytes[at + 1] !== 1 || bytes[at + 2] !== 64 || bytes[at + 3] !== 0)
      break;
    out.push(view.getFloat64(at + 4, true));
  }
  return out;
}

/** How many items Per block has, from its whole size: its items, then the trailer */
export function itemsOfSize(size: number): number {
  return Math.max(0, Math.floor((size - LIST_TRAILER) / ENTROPY_ITEM));
}

/** Each pixel column's least and greatest entropy, for `count` blocks over `width` columns */
export interface Columns {
  min: Float32Array;
  max: Float32Array;
  /** The first block of each column (its last is the next column's first, less one) */
  first: Int32Array;
}

/**
 * The blocks drawn over `width` columns, `total` blocks across (the value's when its size is known,
 * else the ones read): column x holds blocks [x total / width, (x + 1) total / width); a block
 * not read yet is NaN. With fewer blocks than columns each block is several columns wide
 */
export function columnsOf(
  values: ArrayLike<number>,
  count: number,
  total: number,
  width: number
): Columns {
  const w = Math.max(1, Math.floor(width));
  const min = new Float32Array(w).fill(NaN);
  const max = new Float32Array(w).fill(NaN);
  const first = new Int32Array(w);
  const across = Math.max(total, count, 1);
  for (let x = 0; x < w; x++) {
    const a = Math.floor((x * across) / w);
    const b = Math.max(a + 1, Math.floor(((x + 1) * across) / w));
    first[x] = a;
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = a; k < b && k < count; k++) {
      const v = values[k];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (hi >= lo) {
      min[x] = lo;
      max[x] = hi;
    }
  }
  return { min, max, first };
}

/** The block under pixel column x of `width`, `total` blocks across */
export function blockAt(x: number, width: number, total: number): number {
  const w = Math.max(1, Math.floor(width));
  const col = Math.min(w - 1, Math.max(0, Math.floor(x)));
  return Math.floor((col * Math.max(total, 1)) / w);
}

/** The blocks under pixel column x: [first, last] */
export function blocksAt(x: number, width: number, total: number): [number, number] {
  const w = Math.max(1, Math.floor(width));
  const across = Math.max(total, 1);
  const col = Math.min(w - 1, Math.max(0, Math.floor(x)));
  const a = Math.floor((col * across) / w);
  const b = Math.max(a + 1, Math.floor(((col + 1) * across) / w));
  return [a, b - 1];
}

/** Block k's bytes: offset and length (the last one shorter when the size is known) */
export function blockRange(
  k: number,
  blockSize: number,
  size: number | null
): { offset: number; length: number } {
  const offset = k * blockSize;
  const end = size === null ? offset + blockSize : Math.min(size, offset + blockSize);
  return { offset, length: Math.max(0, end - offset) };
}

/** The blocks a value of `size` bytes has */
export function blocksOfSize(size: number, blockSize: number): number {
  return Math.ceil(size / blockSize);
}

/**
 * A Block size typed: bytes in decimal or hex (0x1000), or with k, m (KiB, MiB); null when it
 * isn't one of 16 to 16 MiB
 */
export function parseBlockSize(text: string): number | null {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/[\s,_']/g, '');
  let n: number;
  const unit = /^(\d+(?:\.\d+)?)(k|kb|kib|m|mb|mib)$/.exec(t);
  if (unit) {
    n = Number(unit[1]) * (unit[2].startsWith('k') ? 1024 : 1024 * 1024);
  } else if (/^0x[0-9a-f]+$/.test(t)) {
    n = parseInt(t.slice(2), 16);
  } else if (/^\d+$/.test(t)) {
    n = Number(t);
  } else {
    return null;
  }
  if (!Number.isInteger(n) || n < ENTROPY_BLOCK_MIN || n > ENTROPY_BLOCK_MAX) return null;
  return n;
}

/** A byte value as the Frequency hover names it: 0x41 'A', 0x0A */
export function byteName(b: number): { hex: string; char: string } {
  const hex = `0x${b.toString(16).toUpperCase().padStart(2, '0')}`;
  return { hex, char: b >= 0x21 && b < 0x7f ? ` '${String.fromCharCode(b)}'` : '' };
}

/** A byte value's share of all, as the Frequency hover writes it: a very small one to 3 decimals */
export function shareText(count: number, all: number): string {
  if (!all) return '0 %';
  const share = (100 * count) / all;
  return `${share.toFixed(count && share < 0.1 ? 3 : 1)} %`;
}

/** Bits per byte as the view writes them: two decimals */
export function bitsText(v: number): string {
  return v.toFixed(2);
}

/** Byte frequency's 256 counts, from its whole list; null when it isn't one of 256 */
export function readByteCounts(w: BmWindow): number[] | null {
  const size = w.size ?? w.bytes.byteLength;
  const info = readListTrailer(w.bytes.subarray(size - LIST_TRAILER, size), size);
  if (!info || info.count !== 256) return null;
  const counts: number[] = [];
  for (let i = 0; i < 256; i++) {
    const at = info.stride ? undefined : info.indexOffset + i * 16;
    const range = itemRange(info, i, at === undefined ? undefined : w.bytes.subarray(at, at + 16));
    const n = range
      ? readNumber(w.bytes.subarray(range.offset, range.offset + range.length))
      : null;
    counts.push(n?.kind === 'integer' ? Number(n.value) : 0);
  }
  return counts;
}
