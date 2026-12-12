/**
 * The Input node's bytes as the editor changes them (UI.md, "The value the editor holds"): a piece
 * table over a base the editor doesn't own. The base is the value's entry (or, up to 1 MiB, the
 * bytes in memory); a large one is read from the engine's windows as the view needs them. Edits
 * never copy the base: they are pieces of an append-only buffer of new bytes, between pieces of
 * the base. So a 16 MiB value edited in one place holds the base in the engine's windows and a few
 * bytes here.
 *
 * A large value's edits go to the engine as a **patch** over its entry: `toPatch()`
 * gives it, and a piece table starts from one. The patch's rules are DOCUMENT.md's "The patch",
 * the engine's too (`engine/patch.h`): `patchProblem` follows the same text with the same words, and
 * both run the engine's `tests/patch-vectors.json`.
 *
 * Pure: no React, no engine. `byteAt` answers undefined for a base byte whose window isn't here.
 */

/** A piece of a patch, as the engine and the manifest take it */
export interface PatchPiece {
  /** An offset in the base */
  at: number;
  /** Base bytes removed there (0: an insert) */
  delete: number;
  /** The bytes put there, as hex (may be empty: a delete) */
  hex: string;
}

/** The bytes of all of a patch's pieces may not pass this (the engine's kPatchMaxBytes) */
export const PATCH_MAX_BYTES = 1024 * 1024;

const HEX = /^[0-9a-fA-F]*$/;

function wholeNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/**
 * Null when `patch` follows the rules over a base of `baseSize` bytes; else why not, in the
 * engine's words ("patch: piece 3: ..."). Its form is checked first, piece by piece (the engine
 * reads the JSON first), then the rules.
 */
export function patchProblem(patch: unknown, baseSize: number): string | null {
  if (!Array.isArray(patch)) return 'patch: an array of { at, delete, hex }';
  let bytes = 0;
  for (let i = 0; i < patch.length; i++) {
    const c = patch[i] as Record<string, unknown> | null;
    const name = `patch: piece ${i}`;
    if (typeof c !== 'object' || c === null || Array.isArray(c) || !('at' in c)) {
      return `${name}: not { at, delete, hex }`;
    }
    if (!('delete' in c) || !('hex' in c)) return `${name}: not { at, delete, hex }`;
    if (!wholeNumber(c.at)) return `${name}: at is a whole number`;
    if (!wholeNumber(c.delete)) return `${name}: delete is a whole number`;
    if (typeof c.hex !== 'string') return `${name}: hex is a string`;
    bytes += Math.floor(c.hex.length / 2);
    if (bytes > PATCH_MAX_BYTES) return `${name}: the patch's bytes pass 1 MiB`;
    if (c.hex.length % 2) return `${name}: hex needs an even number of digits`;
    if (!HEX.test(c.hex)) return `${name}: not a hex digit`;
  }
  const pieces = patch as PatchPiece[];
  for (let i = 0; i < pieces.length; i++) {
    const c = pieces[i];
    const name = `patch: piece ${i}`;
    if (c.at > baseSize) return `${name}: at is past the base's end`;
    if (c.delete > baseSize - c.at) return `${name}: delete goes past the base's end`;
    if (c.delete === 0 && c.hex.length === 0) return `${name}: changes nothing`;
    if (i > 0) {
      const prev = pieces[i - 1];
      if (c.at === prev.at) return `${name}: at the same offset as the one before`;
      if (c.at < prev.at) return `${name}: before the one before (unsorted)`;
      if (c.at < prev.at + prev.delete) return `${name}: overlaps the one before`;
    }
  }
  return null;
}

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function bytesHex(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

/** The bytes a patch puts in (the sum of its pieces') */
export function patchByteCount(patch: readonly PatchPiece[]): number {
  let n = 0;
  for (const c of patch) n += c.hex.length / 2;
  return n;
}

/** The patched value's size over a base of `baseSize` */
export function patchedSize(baseSize: number, patch: readonly PatchPiece[]): number {
  let n = baseSize;
  for (const c of patch) n += c.hex.length / 2 - c.delete;
  return n;
}

/** The base's size, from the patched value's (what the manifest's `size` is) */
export function baseSizeOf(valueSize: number, patch: readonly PatchPiece[]): number {
  let n = valueSize;
  for (const c of patch) n -= c.hex.length / 2 - c.delete;
  return n;
}

/** The patch applied to a copy of the base (the tests', and small values') */
export function applyPatch(base: Uint8Array, patch: readonly PatchPiece[]): Uint8Array {
  const out = new Uint8Array(patchedSize(base.length, patch));
  let from = 0;
  let to = 0;
  for (const c of patch) {
    out.set(base.subarray(from, c.at), to);
    to += c.at - from;
    const b = hexBytes(c.hex);
    out.set(b, to);
    to += b.length;
    from = c.at + c.delete;
  }
  out.set(base.subarray(from), to);
  return out;
}

/**
 * A patch in two, for a fold that may write at most `maxBytes` of its bytes at once: `first` is
 * applied to the base, `rest` to what that gives (its offsets are the new base's). Applying both in
 * turn is applying the patch.
 */
export function splitPatch(
  patch: readonly PatchPiece[],
  maxBytes: number
): { first: PatchPiece[]; rest: PatchPiece[] } {
  const first: PatchPiece[] = [];
  let budget = maxBytes;
  let i = 0;
  for (; i < patch.length; i++) {
    const n = patch[i].hex.length / 2;
    if (n > budget) break;
    first.push(patch[i]);
    budget -= n;
  }
  if (i === patch.length) return { first, rest: [] };
  // The piece that passes the budget: its first bytes now, the others inserted after them later
  const c = patch[i];
  const head = c.hex.slice(0, 2 * budget);
  let shift = 0; // how much the first part moved the base's offsets past it
  for (const p of first) shift += p.hex.length / 2 - p.delete;
  if (head.length > 0 || c.delete > 0) {
    first.push({ at: c.at, delete: c.delete, hex: head });
  }
  shift += head.length / 2 - c.delete;
  const rest: PatchPiece[] = [];
  // The tail goes right where the head ended; a piece of the rest at the same offset joins it
  const tailAt = c.at + c.delete + shift;
  let tail: PatchPiece | null = { at: tailAt, delete: 0, hex: c.hex.slice(2 * budget) };
  for (let k = i + 1; k < patch.length; k++) {
    const p = { ...patch[k], at: patch[k].at + shift };
    if (tail && p.at === tail.at) {
      rest.push({ at: tail.at, delete: p.delete, hex: tail.hex + p.hex });
      tail = null;
      continue;
    }
    if (tail) {
      rest.push(tail);
      tail = null;
    }
    rest.push(p);
  }
  if (tail) rest.push(tail);
  return { first, rest };
}

/** A stretch of the base in a patched value: where it sits in the value */
export interface BaseStretch {
  base: number;
  length: number;
  value: number;
}

/** The base's stretches a patch keeps, in order (for mapping a base offset into the value) */
export function baseStretches(baseSize: number, patch: readonly PatchPiece[]): BaseStretch[] {
  const out: BaseStretch[] = [];
  let base = 0;
  let value = 0;
  for (const c of patch) {
    if (c.at > base) {
      out.push({ base, length: c.at - base, value });
      value += c.at - base;
    }
    value += c.hex.length / 2;
    base = c.at + c.delete;
  }
  if (baseSize > base) out.push({ base, length: baseSize - base, value });
  return out;
}

/** Where a base byte is in the patched value, or undefined when the patch removed it */
export function valueOffsetOf(stretches: readonly BaseStretch[], baseOffset: number) {
  let lo = 0;
  let hi = stretches.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = stretches[mid];
    if (baseOffset < s.base) hi = mid - 1;
    else if (baseOffset >= s.base + s.length) lo = mid + 1;
    else return s.value + (baseOffset - s.base);
  }
  return undefined;
}

/**
 * Reads one byte of the base; undefined while its window isn't here. `strict`: only a byte known to
 * be the base's (a window that may be of another value gives undefined)
 */
export type BaseReader = (offset: number, strict?: boolean) => number | undefined;

interface Piece {
  /** From the base, or from the buffer of added bytes */
  from: 'base' | 'add';
  start: number;
  length: number;
}

/** One edit of a value: `count` bytes at `at` replaced by `bytes` */
export interface ByteEdit {
  at: number;
  count: number;
  bytes: Uint8Array;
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
  /**
   * When set, every edit is kept here as `replace` took it, so the same edits can be made again
   * over another base holding the same value
   */
  journal: ByteEdit[] | null = null;

  /** `patch` (checked by the caller, as the engine checked it): the edits it starts with */
  constructor(
    readonly baseSize: number,
    private readonly readBase: BaseReader,
    patch: readonly PatchPiece[] = []
  ) {
    this.total = baseSize;
    this.pieces = [];
    let at = 0;
    for (const c of patch) {
      if (c.at > at) this.pieces.push({ from: 'base', start: at, length: c.at - at });
      const b = hexBytes(c.hex);
      if (b.length) this.pieces.push({ from: 'add', start: this.append(b), length: b.length });
      this.total += b.length - c.delete;
      at = c.at + c.delete;
    }
    if (baseSize > at) this.pieces.push({ from: 'base', start: at, length: baseSize - at });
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
   * were), and a mask of which ones were read. For a view's rows: a few hundred bytes at a time.
   * `strict`: base bytes only as the reader knows them to be the base's
   */
  read(start: number, end: number, strict = false): { bytes: Uint8Array; known: Uint8Array } {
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
          p.from === 'add'
            ? this.add[p.start + within + j]
            : this.readBase(p.start + within + j, strict);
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
    this.journal?.push({ at, count: n, bytes: bytes.slice() });
    // Bytes typed over themselves change nothing: no edit, no new version of the value. Only
    // bytes known to be there count: a window of another value isn't the base's
    if (n === bytes.length) {
      const current = this.read(at, at + n, true);
      if (current.known.every(Boolean) && current.bytes.every((b, i) => b === bytes[i])) return;
    }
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

  /**
   * The value becomes `next` by one edit of the stretch between their common start and end, so a
   * whole text given after each keystroke adds only the bytes that changed. When a base byte isn't
   * here (a large value), the whole value is replaced
   */
  setBytes(next: Uint8Array): void {
    const now = this.toBytes();
    if (!now) {
      this.replace(0, this.total, next);
      return;
    }
    const most = Math.min(now.length, next.length);
    let start = 0;
    while (start < most && now[start] === next[start]) start++;
    let end = 0;
    while (end < most - start && now[now.length - 1 - end] === next[next.length - 1 - end]) end++;
    this.replace(start, now.length - start - end, next.subarray(start, next.length - end));
  }

  /** The same base, with the edits of `patch` in place of these (a value's other version) */
  withPatch(patch: readonly PatchPiece[]): PatchedBytes {
    return new PatchedBytes(this.baseSize, this.readBase, patch);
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

  /**
   * The edits as a patch over the base (DOCUMENT.md, "The patch"): every stretch of the base the
   * pieces skip is a delete, every added piece the bytes put there; one piece per place, sorted
   */
  toPatch(): PatchPiece[] {
    const out: PatchPiece[] = [];
    let cursor = 0;
    let open: { at: number; delete: number; bytes: Uint8Array[] } | null = null;
    const close = () => {
      if (!open) return;
      let n = 0;
      for (const b of open.bytes) n += b.length;
      const all = new Uint8Array(n);
      let k = 0;
      for (const b of open.bytes) {
        all.set(b, k);
        k += b.length;
      }
      out.push({ at: open.at, delete: open.delete, hex: bytesHex(all) });
      open = null;
    };
    for (const p of this.pieces) {
      if (p.from === 'base') {
        if (p.start > cursor) {
          open ??= { at: cursor, delete: 0, bytes: [] };
          open.delete += p.start - cursor;
        }
        close();
        cursor = p.start + p.length;
      } else {
        open ??= { at: cursor, delete: 0, bytes: [] };
        open.bytes.push(this.add.subarray(p.start, p.start + p.length));
      }
    }
    if (cursor < this.baseSize) {
      open ??= { at: cursor, delete: 0, bytes: [] };
      open.delete += this.baseSize - cursor;
    }
    close();
    return out;
  }

  /** The whole value; null when a base byte isn't here (a large value: see `segments`) */
  toBytes(): Uint8Array | null {
    const { bytes, known } = this.read(0, this.total);
    return known.every(b => b === 1) ? bytes : null;
  }
}
