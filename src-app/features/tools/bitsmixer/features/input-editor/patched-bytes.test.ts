import vectors from '@root/src-shared/cpp/bitsmixer/tests/patch-vectors.json';
import {
  applyPatch,
  baseSizeOf,
  baseStretches,
  PATCH_MAX_BYTES,
  PatchedBytes,
  patchedSize,
  patchProblem,
  splitPatch,
  valueOffsetOf,
  type PatchPiece,
} from './patched-bytes';

const hex = (b: PatchedBytes) =>
  Array.from(b.toBytes() ?? [], x => x.toString(16).padStart(2, '0')).join('');
const of = (h: string) => PatchedBytes.of(Uint8Array.from(Buffer.from(h, 'hex')));

describe('PatchedBytes', () => {
  it('reads the base unchanged', () => {
    const b = of('00112233');
    expect(b.length).toBe(4);
    expect(b.byteAt(2)).toBe(0x22);
    expect(b.byteAt(4)).toBeUndefined();
    expect(b.modified).toBe(false);
    expect(hex(b)).toBe('00112233');
  });

  it('overwrites, inserts, deletes and appends', () => {
    const b = of('00112233');
    b.replace(1, 1, Uint8Array.of(0xaa));
    expect(hex(b)).toBe('00aa2233');
    b.replace(0, 0, Uint8Array.of(0xff, 0xfe));
    expect(hex(b)).toBe('fffe00aa2233');
    b.replace(2, 2);
    expect(hex(b)).toBe('fffe2233');
    b.replace(b.length, 0, Uint8Array.of(0x44));
    expect(hex(b)).toBe('fffe223344');
    expect(b.length).toBe(5);
    expect(b.modified).toBe(true);
  });

  it('types over an edit in place, and keeps a run of inserts in one piece', () => {
    const b = of('0011');
    b.replace(2, 0, Uint8Array.of(1));
    b.replace(3, 0, Uint8Array.of(2));
    b.replace(4, 0, Uint8Array.of(3));
    b.replace(3, 1, Uint8Array.of(9));
    expect(hex(b)).toBe('0011010903');
    expect(b.segments()).toEqual([
      { from: 'base', start: 0, length: 2 },
      { from: 'add', bytes: Uint8Array.of(1, 9, 3) },
    ]);
  });

  it('names the base and the edits as segments, never copying the base', () => {
    const base = new Uint8Array(1000).map((_, i) => i & 0xff);
    const b = PatchedBytes.of(base);
    b.replace(500, 1, Uint8Array.of(0xee));
    expect(b.segments()).toEqual([
      { from: 'base', start: 0, length: 500 },
      { from: 'add', bytes: Uint8Array.of(0xee) },
      { from: 'base', start: 501, length: 499 },
    ]);
  });

  it('says which bytes of a windowed base are not here', () => {
    // Only the first 4 bytes of an 8-byte base have arrived
    const b = new PatchedBytes(8, i => (i < 4 ? i : undefined));
    expect(b.byteAt(5)).toBeUndefined();
    expect(b.isKnown(0, 4)).toBe(true);
    expect(b.isKnown(0, 5)).toBe(false);
    expect(b.toBytes()).toBeNull();
    const { bytes, known } = b.read(2, 6);
    expect(Array.from(bytes.subarray(0, 2))).toEqual([2, 3]);
    expect(Array.from(known)).toEqual([1, 1, 0, 0]);
    // An edit past the known part needs no base byte
    b.replace(6, 1, Uint8Array.of(0x66));
    expect(b.byteAt(6)).toBe(0x66);
  });

  it('starts empty and grows', () => {
    const b = PatchedBytes.of(new Uint8Array(0));
    expect(b.length).toBe(0);
    expect(b.modified).toBe(false);
    b.replace(0, 0, Uint8Array.of(1, 2, 3));
    expect(hex(b)).toBe('010203');
    b.replace(0, 3);
    expect(b.length).toBe(0);
    expect(b.segments()).toEqual([]);
  });

  it('bumps its version on every edit, not on reads', () => {
    const b = of('00');
    const v = b.version;
    b.byteAt(0);
    expect(b.version).toBe(v);
    b.replace(0, 1, Uint8Array.of(1));
    expect(b.version).toBe(v + 1);
    b.replace(0, 0);
    expect(b.version).toBe(v + 1);
  });

  it('takes a whole new value as an edit of the bytes that changed (a text area’s keystroke)', () => {
    const base = new Uint8Array(64 * 1024).fill(0x61);
    const b = PatchedBytes.of(base);
    const text = Array.from(base);
    // 100 keystrokes, each giving the whole value: a character typed, one deleted, one typed over
    for (let k = 0; k < 100; k++) {
      const at = (k * 7919) % text.length;
      if (k % 3 === 0) text.splice(at, 0, 0x30 + (k % 10));
      else if (k % 3 === 1) text.splice(at, 1);
      else text[at] = 0x41 + (k % 26);
      b.setBytes(Uint8Array.from(text));
      expect(b.length).toBe(text.length);
    }
    expect(Array.from(b.toBytes() ?? [])).toEqual(text);
    // The edits hold what was typed, not the value again per keystroke
    expect(b.toPatch().reduce((n, c) => n + c.hex.length / 2, 0)).toBeLessThanOrEqual(100);
    const added = b.segments().filter(s => s.from === 'add');
    expect(added.reduce((n, s) => n + (s.from === 'add' ? s.bytes.length : 0), 0)).toBeLessThan(
      100
    );
    // The same value again is no edit
    const v = b.version;
    b.setBytes(Uint8Array.from(text));
    expect(b.version).toBe(v);
  });

  it('gives another version of the value over the same base', () => {
    const b = of('00112233');
    b.replace(1, 1, bytesOf('aa'));
    const other = b.withPatch([{ at: 3, delete: 1, hex: 'ffee' }]);
    expect(hex(other)).toBe('001122ffee');
    expect(hex(b)).toBe('00aa2233');
    expect(hex(b.withPatch([]))).toBe('00112233');
  });
});

/** A small deterministic random source, so a failure can be run again */
function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return (n: number) => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x % n;
  };
}

const bytesOf = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const hexOf = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe("the patch (DOCUMENT.md, 'The patch'): the engine's vectors", () => {
  interface Case {
    name: string;
    base: string;
    patch: unknown;
    result?: string;
    error?: string;
  }
  const cases = (vectors as { cases: Case[] }).cases;

  it('has the cases the engine runs', () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
  });

  it.each(cases.map(c => [c.name, c] as const))('%s', (_name, c) => {
    const base = bytesOf(c.base);
    const problem = patchProblem(c.patch, base.length);
    if (c.error !== undefined) {
      // The engine's words, exactly
      expect(problem).toBe(c.error);
      return;
    }
    expect(problem).toBeNull();
    const patch = c.patch as PatchPiece[];
    expect(hexOf(applyPatch(base, patch))).toBe(c.result);
    expect(patchedSize(base.length, patch)).toBe((c.result as string).length / 2);
    expect(baseSizeOf(patchedSize(base.length, patch), patch)).toBe(base.length);
    // A piece table that starts from the patch reads the result, and gives back a patch that the
    // rules take and that makes the same bytes
    const b = new PatchedBytes(base.length, i => base[i], patch);
    expect(b.length).toBe((c.result as string).length / 2);
    expect(hexOf(b.toBytes() as Uint8Array)).toBe(c.result);
    const again = b.toPatch();
    expect(patchProblem(again, base.length)).toBeNull();
    expect(hexOf(applyPatch(base, again))).toBe(c.result);
  });

  it('refuses a patch past 1 MiB of bytes, and takes one of exactly 1 MiB', () => {
    const big = 'a'.repeat(2 * PATCH_MAX_BYTES);
    expect(patchProblem([{ at: 0, delete: 0, hex: big }], 16)).toBeNull();
    expect(patchProblem([{ at: 0, delete: 0, hex: big + 'aa' }], 16)).toBe(
      "patch: piece 0: the patch's bytes pass 1 MiB"
    );
  });
});

describe('the patch from edits', () => {
  it('is empty for the base, and one piece per place, sorted', () => {
    const base = new Uint8Array(32).map((_, i) => i);
    const b = new PatchedBytes(base.length, i => base[i]);
    expect(b.toPatch()).toEqual([]);
    b.replace(4, 1, Uint8Array.of(0xaa)); // overwrite
    b.replace(10, 0, Uint8Array.of(0xbb, 0xcc)); // insert
    b.replace(20, 3); // delete
    b.replace(0, 0, Uint8Array.of(0xdd)); // insert at 0
    b.replace(b.length, 0, Uint8Array.of(0xee)); // append
    expect(b.toPatch()).toEqual([
      { at: 0, delete: 0, hex: 'dd' },
      { at: 4, delete: 1, hex: 'aa' },
      { at: 10, delete: 0, hex: 'bbcc' },
      { at: 18, delete: 3, hex: '' },
      { at: 32, delete: 0, hex: 'ee' },
    ]);
  });

  it('gives what the edits made, for random edits over a windowed base', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed);
      const base = new Uint8Array(300 + r(200)).map(() => r(256));
      // The base read through its windows: an initial patch, then more edits
      const b = new PatchedBytes(base.length, i => base[i]);
      const copy = Array.from(base);
      for (let k = 0; k < 30; k++) {
        const at = r(b.length + 1);
        const count = r(4) === 0 ? 0 : Math.min(r(6), b.length - at);
        const add = new Uint8Array(r(3) === 0 ? 0 : 1 + r(5)).map(() => r(256));
        b.replace(at, count, add);
        copy.splice(at, count, ...add);
      }
      const patch = b.toPatch();
      expect(patchProblem(patch, base.length)).toBeNull();
      expect(Array.from(applyPatch(base, patch))).toEqual(copy);
      // A piece table started from that patch is the same value, with the same patch
      const again = new PatchedBytes(base.length, i => base[i], patch);
      expect(Array.from(again.toBytes() as Uint8Array)).toEqual(copy);
      expect(again.toPatch()).toEqual(patch);
    }
  });
});

describe('the fold in steps (splitPatch)', () => {
  it('applies the first part, then the rest over it, as the whole patch', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed * 7);
      const base = new Uint8Array(200 + r(100)).map(() => r(256));
      const b = new PatchedBytes(base.length, i => base[i]);
      for (let k = 0; k < 12; k++) {
        const at = r(b.length + 1);
        const add = new Uint8Array(1 + r(20)).map(() => r(256));
        b.replace(at, Math.min(r(5), b.length - at), add);
      }
      const patch = b.toPatch();
      const whole = applyPatch(base, patch);
      for (const max of [0, 1, 7, 20, 50, 1000]) {
        const { first, rest } = splitPatch(patch, max);
        expect(patchProblem(first, base.length)).toBeNull();
        expect(first.reduce((n, c) => n + c.hex.length / 2, 0)).toBeLessThanOrEqual(max);
        const mid = applyPatch(base, first);
        expect(patchProblem(rest, mid.length)).toBeNull();
        expect(hexOf(applyPatch(mid, rest))).toBe(hexOf(whole));
      }
    }
  });
});

describe("the base's place in the value", () => {
  it('maps a base offset into the patched value, and a removed one to nothing', () => {
    const patch: PatchPiece[] = [
      { at: 0, delete: 0, hex: 'aabb' },
      { at: 4, delete: 2, hex: '' },
      { at: 8, delete: 1, hex: 'cc' },
    ];
    const s = baseStretches(12, patch);
    expect(s).toEqual([
      { base: 0, length: 4, value: 2 },
      { base: 6, length: 2, value: 6 },
      { base: 9, length: 3, value: 9 },
    ]);
    const base = new Uint8Array(12).map((_, i) => 0x10 + i);
    const value = applyPatch(base, patch);
    for (let i = 0; i < 12; i++) {
      const v = valueOffsetOf(s, i);
      if (i === 4 || i === 5 || i === 8) expect(v).toBeUndefined();
      else expect(value[v as number]).toBe(base[i]);
    }
    expect(baseStretches(5, [])).toEqual([{ base: 0, length: 5, value: 0 }]);
  });
});

describe('bytes typed over themselves', () => {
  it('change nothing and leave the version alone', () => {
    const bytes = PatchedBytes.of(Uint8Array.from([1, 2, 3, 4]));
    bytes.replace(1, 2, Uint8Array.from([2, 3]));
    expect(bytes.version).toBe(0);
    expect(bytes.modified).toBe(false);
    bytes.replace(1, 1, Uint8Array.from([9]));
    expect(bytes.version).toBe(1);
    bytes.replace(1, 1, Uint8Array.from([9]));
    expect(bytes.version).toBe(1);
    expect(bytes.toPatch()).toEqual([{ at: 1, delete: 1, hex: '09' }]);
  });
});

describe('a byte typed over one that may be another value’s', () => {
  it('is an edit: only bytes known to be the base’s count as typed over themselves', () => {
    // The reader gives a window's byte that may be another value's (not strict), and nothing when
    // asked for one known to be the base's
    const bytes = new PatchedBytes(16, (_i, strict) => (strict ? undefined : 7));
    bytes.replace(3, 1, Uint8Array.from([7]));
    expect(bytes.version).toBe(1);
    expect(bytes.toPatch()).toEqual([{ at: 3, delete: 1, hex: '07' }]);
    // Known bytes typed over themselves stay no edit
    const known = new PatchedBytes(16, () => 7);
    known.replace(3, 1, Uint8Array.from([7]));
    expect(known.version).toBe(0);
  });
});
