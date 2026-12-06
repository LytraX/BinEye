/**
 * The Diff monitor's reads from the engine: its diff's summary and hunks (or ranges), and a side's
 * lines by number. A line is found by its side's line index (`<id>~a~lines`, the newlines in each
 * 64 KiB block): the block holding the newline before it is read and scanned, so a line costs a
 * block's read, never the value's. The blocks read are kept (the last few), so the rows on screen
 * and the lines of a copy read each block once.
 *
 * Not React: the view, its copy and its save read through the same reader, one per monitor and
 * per value (`diffReader`).
 */
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BLOCK } from '@/bitsmixer/features/text/text-layout';
import { INDEX_CHUNK } from '@/bitsmixer/features/text/use-line-index';
import { diffLinesId, diffNodeId, type DiffSide } from '@shared/tools/bitsmixer/projection/diff';
import {
  parseBytesSummary,
  parseHunks,
  parseLinesSummary,
  parseRanges,
  RANGES_SHOWN,
  type ByteRange,
  type BytesSummary,
  type Hunk,
  type LinesSummary,
} from './diff-model';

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

/** A side's value as the diff read it: its line index and its blocks */
export class SideLines {
  private prefix: number[] | null = null;
  private loading: Promise<number[]> | null = null;
  private blocks = new Map<number, Promise<Uint8Array>>();

  constructor(
    private read: ReadWindow,
    private value: { node: string; port: string | undefined },
    private index: string
  ) {}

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
    let bytes = await this.block(b);
    let at = 0;
    for (let k = 0; k < skip; k++) {
      const i = bytes.indexOf(0x0a, at);
      if (i < 0) return { bytes: new Uint8Array(0), cut: false };
      at = i + 1;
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
      const i = bytes.indexOf(0x0a, at);
      const end = i < 0 ? bytes.length : i + 1;
      parts.push(bytes.subarray(at, end));
      length += end - at;
      at = end;
      if (i >= 0) {
        whole = true;
        break;
      }
    }
    const line = joinBytes(parts, length);
    if (line.length > max) return { bytes: line.subarray(0, max), cut: true };
    return { bytes: line, cut: !whole };
  }

  /**
   * The ending of the side's first line (CR LF, or LF), from its first `ENDING_BLOCKS` blocks;
   * null when none of them holds a newline
   */
  async firstEnding(): Promise<'\r\n' | '\n' | null> {
    let previous = 0;
    for (let b = 0; b < ENDING_BLOCKS; b++) {
      const bytes = await this.block(b);
      const i = bytes.indexOf(0x0a);
      if (i >= 0) return (i > 0 ? bytes[i - 1] : previous) === 0x0d ? '\r\n' : '\n';
      if (bytes.length < BLOCK) return null;
      previous = bytes[bytes.length - 1];
    }
    return null;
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

/** The diff's answer: its summary, then its hunks or ranges (as many as are shown) */
export async function readAnswer(
  read: ReadWindow,
  monitor: string,
  mode: 'lines' | 'bytes'
): Promise<DiffAnswer> {
  const id = diffNodeId(monitor);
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

/** Each side's reader: the value the diff read (its Decode text in Lines), and its index */
export function sideReaders(
  read: ReadWindow,
  monitor: string,
  ends: Record<DiffSide, string | null>
): Record<DiffSide, SideLines> | null {
  const of = (side: DiffSide) => {
    const end = ends[side];
    if (!end) return null;
    const dot = end.lastIndexOf('.');
    const value = { node: end.slice(0, dot), port: end.slice(dot + 1) || undefined };
    return new SideLines(read, value, diffLinesId(monitor, side));
  };
  const a = of('a');
  const b = of('b');
  return a && b ? { a, b } : null;
}
