import { PatchedBytes } from './patched-bytes';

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
});
