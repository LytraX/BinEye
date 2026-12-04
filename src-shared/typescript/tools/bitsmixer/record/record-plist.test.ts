import {
  DATA_KIND,
  dateKind,
  decodeItem,
  decodeTrailer,
  FORMAT,
  ITEM_SIZE,
  jsonItems,
  numberJsonOf,
  STYLE,
  TRAILER_SIZE,
} from './record';

// One item of a P-list record (format 7): its kind and its style, nothing else set
function item(kind: number, style: number): Uint8Array {
  const b = new Uint8Array(ITEM_SIZE);
  b[0] = kind;
  b[14] = style & 0xff;
  b[15] = style >> 8;
  return b;
}

const STRING = 4;
const NUMBER = 3;
const ARRAY = 5;

describe('a P-list record', () => {
  it('reads its trailer: format 7, layout 2', () => {
    const t = new Uint8Array(TRAILER_SIZE);
    t.set(new TextEncoder().encode('BMR1'));
    t[4] = 2;
    t[6] = FORMAT.plist;
    const v = new DataView(t.buffer);
    v.setUint32(8, 1, true);
    expect(decodeTrailer(t)).toMatchObject({ format: 7, version: 2 });
    t[6] = 8;
    expect(decodeTrailer(t)).toBeNull();
  });

  it('keeps a date’s and data’s kind on strings and a non-finite number’s flag, nothing else', () => {
    const date = decodeItem(item(STRING, (1 << STYLE.dateShift) | 1), 0, FORMAT.plist);
    expect(dateKind(date)).toBe(1);
    expect(date.style).toBe(1 << STYLE.dateShift);
    const data = decodeItem(item(STRING, DATA_KIND << STYLE.dateShift), 0, FORMAT.plist);
    expect(dateKind(data)).toBe(DATA_KIND);
    const nan = decodeItem(item(NUMBER, STYLE.nonFinite | (1 << STYLE.dateShift)), 0, FORMAT.plist);
    expect(nan.style).toBe(STYLE.nonFinite);
    expect(decodeItem(item(ARRAY, 0xffff), 0, FORMAT.plist).style).toBe(0);
  });

  it('gives a number’s JSON, none for NaN and the infinities', () => {
    const enc = new TextEncoder();
    const finite = decodeItem(item(NUMBER, 0), 0, FORMAT.plist);
    expect(numberJsonOf(finite, enc.encode('340282366920938463463374607431768211455'))).toBe(
      '340282366920938463463374607431768211455'
    );
    const inf = decodeItem(item(NUMBER, STYLE.nonFinite), 0, FORMAT.plist);
    expect(numberJsonOf(inf, enc.encode('-.inf'))).toBeNull();
  });

  it('holds its items as JSON text', () => {
    expect(jsonItems(FORMAT.plist)).toBe(true);
    expect(jsonItems(FORMAT.json)).toBe(true);
    expect(jsonItems(FORMAT.yaml)).toBe(false);
  });
});
