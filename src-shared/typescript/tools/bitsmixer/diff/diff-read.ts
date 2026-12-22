/**
 * The Diff monitor's reads from the engine: which diff answered, its summary and hunks (or
 * ranges), each side's detected encoding, and a side's lines by number. A line is found by its
 * side's line index (`<id>~a~lines`, the newlines in each 64 KiB block, in the side's code unit):
 * the block holding the newline before it is read and scanned, so a line costs a block's read,
 * never the value's. The blocks read are kept (the last few), so the rows on screen and the lines
 * of a copy read each block once.
 *
 * Not React: the view, its copy and its save read through the same reader, one per monitor and
 * per value (`diffReader`).
 */
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BLOCK } from '../line-index';
import { INDEX_CHUNK } from '../line-index';
import {
  diffBytesId,
  diffDetectId,
  diffLinesId,
  diffNodeId,
  type DiffSide,
} from '@shared/tools/bitsmixer/projection/diff';
import {
  BYTE_UNIT,
  unitAt,
  type LineUnit,
  parseBytesSummary,
  parseHunks,
  parseLinesSummary,
  parseRanges,
  RANGES_SHOWN,
  type ByteRange,
  type BytesSummary,
  type Hunk,
  type LinesSummary,
} from './diff-answer';

const PRIORITY = 4;
/** Blocks of a side kept */
const KEPT_BLOCKS = 32;
/** The longest line read whole (a copy's); the view reads at most `VIEW_LINE` of one */
export const VIEW_LINE = 16 * 1024;
/** Blocks read for a side's first line ending: a longer first line shows none */
const ENDING_BLOCKS = 16;

export type ReadWindow = (
  node: string,
  port: string | undefined,
  offset: number,
  length: number
) => Promise<{ bytes: Uint8Array; size: number | null }>;

/** Reads through the engine; `signal` cancels the ones still waiting (the diff's own run among them) */
export function clientReads(client: BmClient, signal?: AbortSignal): ReadWindow {
  return (node, port, offset, length) =>
    client.request(node, port, offset, length, { priority: PRIORITY, signal }).result;
}

const PIECE = 1024 * 1024;

/** A value of a hidden op from its start to its end, a piece at a time */
export async function* valuePieces(
  read: ReadWindow,
  node: string,
  port: string
): AsyncGenerator<Uint8Array> {
  for (let at = 0; ; at += PIECE) {
    const { bytes } = await read(node, port, at, PIECE);
    if (bytes.length) yield bytes;
    if (bytes.length < PIECE) return;
  }
}

/** A side's value as the diff read it: its line index and its blocks, its lines in `unit` */
export class SideLines {
  private prefix: number[] | null = null;
  private loading: Promise<number[]> | null = null;
  private blocks = new Map<number, Promise<Uint8Array>>();

  constructor(
    private read: ReadWindow,
    private value: { node: string; port: string | undefined },
    private index: string,
    readonly unit: LineUnit = BYTE_UNIT
  ) {}

  /** The byte after the first newline in `bytes` at or after `from` (a unit's start), or -1 */
  private afterNewline(bytes: Uint8Array, from: number): number {
    const w = this.unit.width;
    if (w === 1) {
      const i = bytes.indexOf(0x0a, from);
      return i < 0 ? -1 : i + 1;
    }
    for (let at = from; at + w <= bytes.length; at += w)
      if (unitAt(bytes, at, this.unit) === 0x0a) return at + w;
    return -1;
  }

  /** Newlines before each block: prefix[b] */
  private counts(): Promise<number[]> {
    if (this.prefix) return Promise.resolve(this.prefix);
    this.loading ??= (async () => {
      const prefix = [0];
      for (;;) {
        const have = prefix.length - 1;
        const w = await this.read(this.index, undefined, have * 4, INDEX_CHUNK * 4);
        const v = new DataView(w.bytes.buffer, w.bytes.byteOffset, w.bytes.byteLength);
        for (let i = 0; i + 4 <= w.bytes.byteLength; i += 4)
          prefix.push(prefix[prefix.length - 1] + v.getUint32(i, true));
        if (w.bytes.byteLength < INDEX_CHUNK * 4) break;
      }
      this.prefix = prefix;
      return prefix;
    })();
    return this.loading;
  }

  private block(b: number): Promise<Uint8Array> {
    let p = this.blocks.get(b);
    if (p) {
      // Kept as the most recent
      this.blocks.delete(b);
      this.blocks.set(b, p);
      return p;
    }
    p = this.read(this.value.node, this.value.port, b * BLOCK, BLOCK).then(w => w.bytes);
    p.catch(() => this.blocks.delete(b));
    this.blocks.set(b, p);
    while (this.blocks.size > KEPT_BLOCKS) {
      const oldest = this.blocks.keys().next().value as number;
      this.blocks.delete(oldest);
    }
    return p;
  }

  /**
   * Line `n`'s bytes (from 0), its ending included; at most `max` of them, and `cut` when the line
   * goes on past them
   */
  async line(
    n: number,
    max = Number.POSITIVE_INFINITY
  ): Promise<{ bytes: Uint8Array; cut: boolean }> {
    const prefix = await this.counts();
    // The block holding the n-th newline (the one before the line), or block 0 for line 0
    let b = 0;
    let skip = 0;
    if (n > 0) {
      let lo = 0;
      let hi = prefix.length - 2;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (prefix[mid + 1] >= n) hi = mid;
        else lo = mid + 1;
      }
      b = lo;
      skip = n - prefix[b];
    }
    // A block's size is a multiple of every unit: units start at a block's start
    let bytes = await this.block(b);
    let at = 0;
    for (let k = 0; k < skip; k++) {
      const i = this.afterNewline(bytes, at);
      if (i < 0) return { bytes: new Uint8Array(0), cut: false };
      at = i;
    }
    const parts: Uint8Array[] = [];
    let length = 0;
    // Its newline found, or the value's end: the line is whole
    let whole = false;
    while (length < max) {
      if (at >= bytes.length) {
        if (bytes.length < BLOCK) {
          whole = true;
          break;
        }
        bytes = await this.block(++b);
        at = 0;
        continue;
      }
      const i = this.afterNewline(bytes, at);
      const end = i < 0 ? bytes.length : i;
      parts.push(bytes.subarray(at, end));
      length += end - at;
      at = end;
      if (i >= 0) {
        whole = true;
        break;
      }
    }
    const line = joinBytes(parts, length);
    // Cut at a unit's start, so the bytes shown decode whole
    const room = max - (max % this.unit.width);
    if (line.length > room) return { bytes: line.subarray(0, room), cut: true };
    return { bytes: line, cut: !whole };
  }

  /**
   * The ending of the side's first line (CR LF, or LF), from its first `ENDING_BLOCKS` blocks;
   * null when none of them holds a newline
   */
  async firstEnding(): Promise<'\r\n' | '\n' | null> {
    const w = this.unit.width;
    let previous = 0;
    for (let b = 0; b < ENDING_BLOCKS; b++) {
      const bytes = await this.block(b);
      const i = this.afterNewline(bytes, 0);
      if (i >= 0) {
        const before = i - w > 0 ? unitAt(bytes, i - 2 * w, this.unit) : previous;
        return before === 0x0d ? '\r\n' : '\n';
      }
      if (bytes.length < BLOCK) return null;
      previous = unitAt(bytes, bytes.length - w, this.unit);
    }
    return null;
  }

  /**
   * A reader of lines in increasing order, each found from where the last one ended: a pass over
   * the side reads and scans each block once, where `line` scans its block from its start
   */
  cursor(): (n: number) => Promise<Uint8Array> {
    // Line `next` starts at byte `at` of block `b`
    let b = 0;
    let at = 0;
    let next = 0;
    return async n => {
      if (n < next) return (await this.line(n)).bytes;
      let bytes = await this.block(b);
      const step = async (): Promise<boolean> => {
        if (bytes.length < BLOCK) return false;
        bytes = await this.block(++b);
        at = 0;
        return true;
      };
      while (next < n) {
        const i = this.afterNewline(bytes, at);
        if (i >= 0) {
          at = i;
          next++;
        } else if (!(await step())) return new Uint8Array(0);
      }
      const parts: Uint8Array[] = [];
      let length = 0;
      for (;;) {
        if (at >= bytes.length && !(await step())) break;
        const i = this.afterNewline(bytes, at);
        const end = i < 0 ? bytes.length : i;
        parts.push(bytes.subarray(at, end));
        length += end - at;
        at = end;
        if (i >= 0) break;
      }
      next++;
      return joinBytes(parts, length);
    };
  }

  /** The size of the side's value in bytes; null: the engine doesn't know it yet */
  async size(): Promise<number | null> {
    return (await this.read(this.value.node, this.value.port, 0, 1)).size;
  }

  /** Bytes [start, end) of the side's value, a block at a time */
  async bytes(start: number, end: number): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    let length = 0;
    for (let b = Math.floor(start / BLOCK); b * BLOCK < end; b++) {
      const w = await this.block(b);
      const from = Math.max(0, start - b * BLOCK);
      const to = Math.min(w.length, end - b * BLOCK);
      if (to > from) {
        parts.push(w.subarray(from, to));
        length += to - from;
      }
      if (w.length < BLOCK) break;
    }
    return joinBytes(parts, length);
  }
}

function joinBytes(parts: Uint8Array[], length: number): Uint8Array {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export type DiffAnswer =
  | { mode: 'lines'; summary: LinesSummary; hunks: Hunk[] }
  | { mode: 'bytes'; summary: BytesSummary; ranges: ByteRange[]; cut: boolean };

/**
 * The answer of the diff that ran (`mode`): its summary, then its hunks or ranges (as many as are
 * shown)
 */
export async function readAnswer(
  read: ReadWindow,
  monitor: string,
  mode: 'lines' | 'bytes'
): Promise<DiffAnswer> {
  const id = mode === 'lines' ? diffNodeId(monitor) : diffBytesId(monitor);
  if (mode === 'lines') {
    const s = parseLinesSummary((await read(id, 'summary', 0, 64)).bytes);
    if (!s) throw new Error('No summary');
    const hunks = s.hunks ? parseHunks((await read(id, 'out', 0, s.hunks * 32)).bytes) : [];
    return { mode, summary: s, hunks };
  }
  const s = parseBytesSummary((await read(id, 'summary', 0, 32)).bytes);
  if (!s) throw new Error('No summary');
  const shown = Math.min(s.ranges, RANGES_SHOWN);
  const ranges = shown ? parseRanges((await read(id, 'out', 0, shown * 16)).bytes) : [];
  return { mode, summary: s, ranges, cut: s.ranges > shown };
}

/** What a side's hidden Detect encoding found: whether it reads as text, and in what */
export interface SideText {
  found: boolean;
  /** The encoding's id; empty: none named */
  encoding: string;
}

const decoder = new TextDecoder();

/** A side's detection (`<id>~a~detect`): its `found` and its `encoding` */
export async function readDetection(
  read: ReadWindow,
  monitor: string,
  side: DiffSide
): Promise<SideText> {
  const id = diffDetectId(monitor, side);
  const [found, encoding] = await Promise.all([
    read(id, 'found', 0, 1),
    read(id, 'encoding', 0, 256),
  ]);
  return { found: found.bytes[0] === 1, encoding: decoder.decode(encoding.bytes) };
}

/** Each side's reader: the value the diff read, as it is, in its unit, and its line index */
export function sideReaders(
  read: ReadWindow,
  monitor: string,
  ends: Record<DiffSide, string | null>,
  units: Record<DiffSide, LineUnit> = { a: BYTE_UNIT, b: BYTE_UNIT }
): Record<DiffSide, SideLines> | null {
  const of = (side: DiffSide) => {
    const end = ends[side];
    if (!end) return null;
    const dot = end.lastIndexOf('.');
    const value = { node: end.slice(0, dot), port: end.slice(dot + 1) || undefined };
    return new SideLines(read, value, diffLinesId(monitor, side), units[side]);
  };
  const a = of('a');
  const b = of('b');
  return a && b ? { a, b } : null;
}
