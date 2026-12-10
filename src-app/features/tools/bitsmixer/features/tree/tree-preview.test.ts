import {
  DATA_KIND,
  decodeItem,
  FORMAT,
  ITEM_SIZE,
  STYLE,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import {
  FIELD_STYLE,
  FIELD_TYPE,
  withFieldBits,
} from '@shared/tools/bitsmixer/record/fields-text';
import { fieldRangeText, previewOf } from './tree-view';

const STRING = 4;
// The bytes a row reads of a value
const READ = 120;

// A P-list string of `length` bytes (its quotes included), flagged with a date's or data's kind
function plistString(kind: number, length: number): RecordItem {
  const b = new Uint8Array(ITEM_SIZE);
  b[0] = STRING;
  b[14] = (kind << STYLE.dateShift) & 0xff;
  b[15] = (kind << STYLE.dateShift) >> 8;
  return { ...decodeItem(b, 0, FORMAT.plist), offset: 0, length };
}

describe('a P-list row’s preview', () => {
  const enc = new TextEncoder();

  it('ends a cut data value with an ellipsis, as a cut string', () => {
    const base64 = 'iVBORw0KGgo'.repeat(40);
    const raw = enc.encode(`"${base64}"`);
    const cut = previewOf(plistString(DATA_KIND, raw.length), raw.subarray(0, READ));
    expect(cut).toBe(base64.slice(0, READ - 1) + '…');
    const string = previewOf(plistString(0, raw.length), raw.subarray(0, READ));
    expect(string).toBe(`"${base64.slice(0, READ - 1)}…`);
  });

  it('shows a whole data value and a date without one', () => {
    const data = enc.encode('"iVBORw0KGgo="');
    expect(previewOf(plistString(DATA_KIND, data.length), data)).toBe('iVBORw0KGgo=');
    const date = enc.encode('"2026-12-04T09:30:00Z"');
    expect(previewOf(plistString(1, date.length), date)).toBe('2026-12-04T09:30:00Z');
  });
});

describe('a Fields row’s range', () => {
  const field = (style: number, offset: number, length: number): RecordItem => ({
    ...decodeItem(new Uint8Array(ITEM_SIZE), 0, FORMAT.fields),
    kind: 'number',
    style,
    offset,
    length,
  });

  it('gives a bit field’s bits after its bytes', () => {
    expect(fieldRangeText(field(FIELD_TYPE.u32le, 0x30, 4))).toBe('0x30 · 4 B');
    const bits = withFieldBits(FIELD_TYPE.u16le | FIELD_STYLE.bits, 4, 12);
    expect(fieldRangeText(field(bits, 0x1a4, 2))).toBe('0x1a4 · 2 B · bits 4–15');
    const bit = withFieldBits(FIELD_TYPE.u8 | FIELD_STYLE.bits, 3, 1);
    expect(fieldRangeText(field(bit, 0x40, 1))).toBe('0x40 · 1 B · bit 3');
  });
});
