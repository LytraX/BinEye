/**
 * The Input node's bytes as the editor changes them (UI.md, "The Input node's editor"): a piece
 * table over a base the editor doesn't own. The base is the value as it was when editing began:
 * the typed bytes in memory, or (a loaded file of several MiB) the engine's windows of its entry,
 * read as the view needs them. Edits never copy the base: they are pieces of an append-only buffer
 * of new bytes, between pieces of the base. So a 16 MiB value edited in one place holds the base
 * in the engine's windows and a few bytes here, and `segments()` names what to write.
 *
 * Pure: no React, no engine. `byteAt` answers undefined for a base byte whose window isn't here.
 */

/** Reads one byte of the base; undefined while its window isn't here */
export type BaseReader = (offset: number) => number | undefined;

interface Piece {
  /** From the base, or from the buffer of added bytes */
  from: 'base' | 'add';
  start: number;
  length: number;
}

/** A stretch of the value: a range of the base, or bytes added by edits */
export type Segment =
  | { from: 'base'; start: number; length: number }
  | { from: 'add'; bytes: Uint8Array };

export class PatchedBytes {
  private pieces: Piece[];
  private add = new Uint8Array(64);
  private addLength = 0;
  private total: number;
  /** Bumped by every edit: views redraw, and the editor commits, on a change of it */
  version = 0;

  constructor(
    readonly baseSize: number,
    private readonly readBase: BaseReader
  ) {
    this.total = baseSize;
    this.pieces = baseSize > 0 ? [{ from: 'base', start: 0, length: baseSize }] : [];
  }

  /** A value held in memory (a typed one): its bytes are the base */
  static of(bytes: Uint8Array): PatchedBytes {
    return new PatchedBytes(bytes.length, i => bytes[i]);
  }

  get length(): number {
    return this.total;
  }

  /** True once an edit changed the value (the base is all there is otherwise) */
  get modified(): boolean {
    return !(
      this.pieces.length === (this.baseSize > 0 ? 1 : 0) &&
      (this.baseSize === 0 ||
        (this.pieces[0].from === 'base' &&
          this.pieces[0].start === 0 &&
          this.pieces[0].length === this.baseSize))
    );
  }

  /** The piece holding `offset`, and where in it */
  private locate(offset: number): { index: number; within: number } {
    let at = 0;
    for (let i = 0; i < this.pieces.length; i++) {
      const p = this.pieces[i];
      if (offset < at + p.length) return { index: i, within: offset - at };
      at += p.length;
    }
    return { index: this.pieces.length, within: 0 };
  }

  byteAt(offset: number): number | undefined {
    if (offset < 0 || offset >= this.total) return undefined;
    const { index, within } = this.locate(offset);
    const p = this.pieces[index];
    return p.from === 'add' ? this.add[p.start + within] : this.readBase(p.start + within);
  }

  /**
   * The bytes of [start, end) into `out` (undefined bytes, a window not here, are left as they
   * were), and a mask of which ones were read. For a view's rows: a few hundred bytes at a time
   */
  read(start: number, end: number): { bytes: Uint8Array; known: Uint8Array } {
    const s = Math.max(0, start);
    const e = Math.min(this.total, end);
    const n = Math.max(0, e - s);
    const bytes = new Uint8Array(n);
    const known = new Uint8Array(n);
    if (!n) return { bytes, known };
    let { index, within } = this.locate(s);
    let k = 0;
    while (k < n && index < this.pieces.length) {
      const p = this.pieces[index];
      const take = Math.min(p.length - within, n - k);
      for (let j = 0; j < take; j++) {
        const v =
          p.from === 'add' ? this.add[p.start + within + j] : this.readBase(p.start + within + j);
        if (v !== undefined) {
          bytes[k + j] = v;
          known[k + j] = 1;
        }
      }
      k += take;
      index++;
      within = 0;
    }
    return { bytes, known };
  }

  /** Whether every byte of [start, end) is here (a copy or a commit can be made from it) */
  isKnown(start: number, end: number): boolean {
    const { known } = this.read(start, end);
    return known.every(b => b === 1);
  }

  private append(bytes: Uint8Array): number {
    const at = this.addLength;
    if (at + bytes.length > this.add.length) {
      const grown = new Uint8Array(Math.max(this.add.length * 2, at + bytes.length));
      grown.set(this.add.subarray(0, at));
      this.add = grown;
    }
    this.add.set(bytes, at);
    this.addLength += bytes.length;
    return at;
  }

  /** Splits the pieces so one starts at `offset`; returns that piece's index */
  private splitAt(offset: number): number {
    if (offset >= this.total) return this.pieces.length;
    const { index, within } = this.locate(offset);
    if (within === 0) return index;
    const p = this.pieces[index];
    const head: Piece = { from: p.from, start: p.start, length: within };
    const tail: Piece = { from: p.from, start: p.start + within, length: p.length - within };
    this.pieces.splice(index, 1, head, tail);
    return index + 1;
  }

  /**
   * Replaces `count` bytes at `offset` with `bytes`: overwrite (count = bytes.length), insert
   * (count 0) and delete (no bytes) are all this. `offset` may be the length (an append).
   */
  replace(offset: number, count: number, bytes: Uint8Array = new Uint8Array(0)): void {
    const at = Math.min(Math.max(0, offset), this.total);
    const n = Math.min(Math.max(0, count), this.total - at);
    if (n === 0 && bytes.length === 0) return;
    // One byte typed over a byte that's already an edit: changed where it is
    if (n === bytes.length && n > 0) {
      const { index, within } = this.locate(at);
      const p = this.pieces[index];
      if (p && p.from === 'add' && within + n <= p.length) {
        this.add.set(bytes, p.start + within);
        this.version++;
        return;
      }
    }
    const first = this.splitAt(at);
    const last = this.splitAt(at + n);
    const added: Piece[] = [];
    if (bytes.length) {
      // Bytes added right after the previous add piece's end continue it
      const start = this.append(bytes);
      const prev = this.pieces[first - 1];
      if (prev && prev.from === 'add' && prev.start + prev.length === start && last === first) {
        prev.length += bytes.length;
      } else {
        added.push({ from: 'add', start, length: bytes.length });
      }
    }
    this.pieces.splice(first, last - first, ...added);
    this.total += bytes.length - n;
    this.merge();
    this.version++;
  }

  /** Neighbouring pieces that continue each other become one */
  private merge(): void {
    const out: Piece[] = [];
    for (const p of this.pieces) {
      if (p.length === 0) continue;
      const prev = out[out.length - 1];
      if (prev && prev.from === p.from && prev.start + prev.length === p.start) {
        prev.length += p.length;
      } else {
        out.push({ ...p });
      }
    }
    this.pieces = out;
  }

  /** The value as stretches of the base and added bytes, in order (what a commit writes) */
  segments(): Segment[] {
    return this.pieces.map(p =>
      p.from === 'base'
        ? { from: 'base' as const, start: p.start, length: p.length }
        : { from: 'add' as const, bytes: this.add.slice(p.start, p.start + p.length) }
    );
  }

  /** The whole value; null when a base byte isn't here (a large value: see `segments`) */
  toBytes(): Uint8Array | null {
    const { bytes, known } = this.read(0, this.total);
    return known.every(b => b === 1) ? bytes : null;
  }
}
