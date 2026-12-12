import {
  csvFieldText,
  decodeItem,
  decodeTrailer,
  FORMAT,
  ITEM_SIZE,
  keyTextOf,
  STYLE,
  textOf,
  TRAILER_SIZE,
} from './record';

const enc = new TextEncoder();
const dec = new TextDecoder();

// A CSV with a header, as Parse CSV writes it (record.h, "CSV"): the row's fields first, each
// named by a header field (a distance back to it), then the row, then the root. The header's
// second name and the row's second field are quoted
const SOURCE = 'a,"b""c"\r\n1,"x,y"';
const QUOTED = STYLE.double | (STYLE.double << STYLE.keyShift);

function record(): Uint8Array {
  const src = enc.encode(SOURCE);
  const items = [
    { kind: 4, style: 0, offset: 10, length: 1, count: 0, first: 0, kd: 10, kl: 1 },
    { kind: 4, style: QUOTED, offset: 12, length: 5, count: 0, first: 0, kd: 10, kl: 6 },
    { kind: 6, style: 0, offset: 10, length: 7, count: 2, first: 0, kd: 0, kl: 0 },
    { kind: 5, style: 0, offset: 10, length: 7, count: 1, first: 2, kd: 0, kl: 0 },
  ];
  const out = new Uint8Array(src.length + items.length * ITEM_SIZE + TRAILER_SIZE);
  out.set(src);
  const v = new DataView(out.buffer);
  items.forEach((it, i) => {
    const at = src.length + i * ITEM_SIZE;
    out[at] = it.kind;
    v.setUint32(at + 2, it.offset, true);
    v.setUint32(at + 8, it.length, true);
    v.setUint16(at + 14, it.style, true);
    v.setUint32(at + 16, it.count, true);
    v.setUint32(at + 20, it.first, true);
    v.setUint32(at + 24, it.kd, true);
    v.setUint32(at + 28, it.kl, true);
  });
  const t = src.length + items.length * ITEM_SIZE;
  out.set(enc.encode('BMR1'), t);
  v.setUint16(t + 4, 2, true);
  v.setUint16(t + 6, FORMAT.csv, true);
  v.setUint32(t + 8, items.length, true);
  v.setUint32(t + 16, items.length - 1, true);
  v.setUint32(t + 24, src.length, true);
  v.setUint32(t + 32, 2, true);
  return out;
}

describe('a CSV record', () => {
  it('reads its trailer: format 6, layout 2', () => {
    const r = record();
    const t = decodeTrailer(r.subarray(r.length - TRAILER_SIZE));
    expect(t).toMatchObject({ format: FORMAT.csv, version: 2, itemCount: 4, root: 3 });
    // Another layout version isn't a CSV record's
    const other = r.slice();
    new DataView(other.buffer).setUint16(other.length - TRAILER_SIZE + 4, 1, true);
    expect(decodeTrailer(other.subarray(other.length - TRAILER_SIZE))).toBeNull();
  });

  it('reads a field and its name: as written, or a quoted one without its quotes', () => {
    const r = record();
    const base = SOURCE.length;
    const plain = decodeItem(r, base, FORMAT.csv);
    const quoted = decodeItem(r, base + ITEM_SIZE, FORMAT.csv);
    const bytes = (o: number, n: number) => r.subarray(o, o + n);
    expect(textOf(plain, bytes(plain.offset, plain.length))).toBe('1');
    expect(keyTextOf(plain, bytes(plain.keyOffset, plain.keyLength))).toBe('a');
    expect(dec.decode(bytes(quoted.offset, quoted.length))).toBe('"x,y"');
    expect(textOf(quoted, bytes(quoted.offset, quoted.length))).toBe('x,y');
    expect(keyTextOf(quoted, bytes(quoted.keyOffset, quoted.keyLength))).toBe('b"c');
    expect(decodeItem(r, base + 3 * ITEM_SIZE, FORMAT.csv)).toMatchObject({
      kind: 'array',
      count: 1,
      first: 2,
    });
  });

  it('reads a field cut short (a preview) as far as it goes', () => {
    expect(csvFieldText('"two ""quoted', STYLE.double, false)).toBe('two "quoted');
    expect(csvFieldText('""""', STYLE.double)).toBe('"');
    expect(csvFieldText('""', STYLE.double)).toBe('');
    // Unquoted: as written, a quote in it too (Parse CSV refuses one, but a reader never guesses)
    expect(csvFieldText('a"b', STYLE.plain)).toBe('a"b');
  });
});
