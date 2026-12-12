import type { StripResult } from '@/bitsmixer/stores/engine-store';
import {
  keyFilter,
  keyRank,
  lastArrayStep,
  numberText,
  numberWidth,
  pinName,
  pinPaths,
  pinPreview,
  pinStatus,
  typeOfKind,
} from './pin-model';

const ok = (bytes: number[]): StripResult =>
  ({
    head: new Uint8Array(bytes),
    size: bytes.length,
    known: bytes.length,
    state: 'done',
  }) as StripResult;
const err = (key: string, node = 'n4~pin~p1'): StripResult =>
  ({
    head: new Uint8Array(0),
    size: null,
    known: 0,
    state: 'error',
    error: { key, values: {}, node },
  }) as StripResult;

describe('the pins', () => {
  it('read their state from the hidden op', () => {
    const n = 'n4~pin~p1';
    expect(pinStatus(undefined, false, n).state).toBe('noData');
    expect(pinStatus(undefined, true, n).state).toBe('pending');
    expect(pinStatus(ok([1]), true, n).state).toBe('value');
    expect(pinStatus(err('record.path.text.errors.notFound'), true, n).state).toBe('notFound');
    expect(pinStatus(err('record.path.text.errors.severalMatches'), true, n).state).toBe('several');
    expect(pinStatus(err('record.path.text.errors.wrongKind'), true, n).state).toBe('wrongKind');
    expect(pinStatus(err('record.path.number.errors.integerTooWide'), true, n).state).toBe(
      'wrongKind'
    );
    // A made object or array as raw bytes, an object or array as text: the ⚠ says why
    expect(pinStatus(err('record.path.bytes.errors.notInInput'), true, n).state).toBe('wrongKind');
    expect(pinStatus(err('record.path.text.errors.treeAsText'), true, n).state).toBe('wrongKind');
    expect(pinStatus(err('record.path.text.errors.notRecord'), true, n).state).toBe('noData');
    expect(pinStatus(err('record.path.text.errors.pathExpected'), true, n).state).toBe('syntax');
    // The parse failed upstream: no data
    expect(pinStatus(err('parse.json.parse.errors.expectedValue', 'n3'), true, n).state).toBe(
      'noData'
    );
  });

  it('read number values exactly', () => {
    expect(numberText(new Uint8Array([0, 0, 8, 0, 3]))).toBe('3');
    expect(numberText(new Uint8Array([0, 1, 8, 0, 0x80]))).toBe('-128');
    expect(numberText(new Uint8Array([0, 1, 16, 0, 0x7f, 0xff]))).toBe('-129');
    const big = [0, 0, 128, 0, ...Array.from({ length: 16 }, (_, i) => (i < 13 ? 0xff : 0))];
    expect(numberText(new Uint8Array(big))).toBe(String((1n << 104n) - 1n));
    const f = new Uint8Array(12);
    f.set([1, 1, 64, 0]);
    new DataView(f.buffer).setFloat64(4, 12.75, true);
    expect(numberText(f)).toBe('12.75');
    expect(numberWidth(f)).toBe('binary64');
    // The kind as the strips name it (`int16`, not `i16`)
    expect(numberWidth(new Uint8Array([0, 3, 16, 0, 0, 0]))).toBe('int16');
    expect(numberWidth(new Uint8Array([0, 2, 8, 0, 12]))).toBe('uint8');
    expect(numberWidth(new Uint8Array([0, 0, 8, 0, 12]))).toBeNull();
  });

  it('show their value by type', () => {
    expect(pinPreview('text', ok([...new TextEncoder().encode('a\nb')]))).toBe('"a⏎b"');
    expect(pinPreview('bool', ok([1]))).toBe('true');
    expect(pinPreview('number', ok([0, 0, 8, 0, 42]))).toBe('42');
    expect(pinPreview('text', err('x.errors.notFound'))).toBe('');
    // Bytes as text when they read as text (JSON's raw bytes), else in hex (a key's part)
    expect(pinPreview('bytes', ok([...new TextEncoder().encode('{"a": 1}')]))).toBe('{"a": 1}');
    expect(pinPreview('bytes', ok([0x3d, 0x3d, 0xb5, 0xc2, 0x00]))).toBe('3d3db5c200');
    expect(pinPreview('bytes', ok([0x41, 0x01, 0x42]))).toBe('410142');
    // A record starts with its input: JSON's text as text, a binary format's bytes in hex
    expect(pinPreview('record', ok([...new TextEncoder().encode('{"a":\n 1}')]))).toBe('{"a": 1}');
    expect(pinPreview('record', ok([0xa4, 0x96, 0xf9]))).toBe('a496f9');
  });

  it('take their type from the item', () => {
    expect(typeOfKind('string')).toBe('text');
    expect(typeOfKind('number')).toBe('number');
    expect(typeOfKind('false')).toBe('bool');
    expect(typeOfKind('array')).toBe('record');
    expect(typeOfKind('null')).toBe('bytes');
  });

  it('write paths by position and by key', () => {
    const steps = [{ name: 'users' }, { index: 3 }, { name: 'name' }];
    expect(lastArrayStep(steps)).toBe(1);
    expect(pinPaths(steps, { at: 1, name: 'id', raw: '42' })).toEqual({
      position: '$.users[3].name',
      byKey: '$.users[?@.id==42].name',
    });
    expect(pinPaths(steps, { at: 1, name: 'user id', raw: '"x"' }).byKey).toBe(
      '$.users[?@["user id"]=="x"].name'
    );
    expect(keyFilter('id', '42')).toBe('[?@.id==42]');
    expect(pinName(steps)).toBe('name');
    expect(pinName([{ name: 'users' }, { index: 3 }])).toBe('users[3]');
    expect(keyRank('id')).toBe(0);
    expect(keyRank('userId')).toBeGreaterThan(keyRank('email'));
    expect(keyRank('colour')).toBe(-1);
  });
});
