/**
 * Numbers and bools shown as values: each kind and width, negatives, a binary64
 * with a long expansion, NaN, the infinities and -0, a kind this BinEye doesn't know, bytes that
 * aren't a value
 */
import {
  boolShown,
  floatValueText,
  numberShown,
  numberValueShown,
} from '@shared/tools/bitsmixer/value-text';

/** An integer value: kind 0, its sign, its width, then its two's complement, little-endian */
function int(value: bigint, width: number, signed: boolean, chosen = true): Uint8Array {
  const b = new Uint8Array(4 + width / 8);
  b[1] = Number(signed) | (chosen ? 2 : 0);
  b[2] = width & 0xff;
  b[3] = width >> 8;
  let v = value < 0n ? (1n << BigInt(width)) + value : value;
  for (let i = 4; i < b.length; i++) {
    b[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return b;
}

function float(value: number): Uint8Array {
  const b = new Uint8Array(12);
  b.set([1, 1, 64, 0]);
  new DataView(b.buffer).setFloat64(4, value, true);
  return b;
}

describe('numbers as values', () => {
  it('writes an integer’s digits, with its width and sign as its kind', () => {
    expect(numberShown(int(12n, 8, false))).toEqual({ text: '12', kind: 'uint8' });
    expect(numberShown(int(-3n, 8, true))).toEqual({ text: '-3', kind: 'int8' });
    expect(numberShown(int(-32768n, 16, true))).toEqual({ text: '-32768', kind: 'int16' });
    expect(numberShown(int(4294967295n, 32, false))).toEqual({
      text: '4294967295',
      kind: 'uint32',
    });
    const big = (1n << 1023n) - 1n;
    expect(numberShown(int(big, 1024, false))).toEqual({ text: big.toString(), kind: 'uint1024' });
    expect(numberShown(int(-(1n << 1023n), 1024, true))).toEqual({
      text: (-(1n << 1023n)).toString(),
      kind: 'int1024',
    });
  });

  it('writes a binary64 as Words does: the shortest text that reads back', () => {
    expect(numberShown(float(19.99))).toEqual({ text: '19.99', kind: 'binary64' });
    expect(numberValueShown(float(0.1 + 0.2))).toBe('0.30000000000000004');
    expect(numberValueShown(float(1 / 3))).toBe('0.3333333333333333');
    expect(numberValueShown(float(20))).toBe('20.0');
    expect(numberValueShown(float(-6.95))).toBe('-6.95');
    expect(numberValueShown(float(5e-324))).toBe('5e-324');
    expect(numberValueShown(float(1.7976931348623157e308))).toBe('1.7976931348623157e+308');
    expect(floatValueText(1e21)).toBe('1e+21');
  });

  it('shows only digits for an adapted integer and refuses every unknown flag', () => {
    expect(numberShown(int(-3n, 8, true, false))).toEqual({ text: '-3', kind: null });
    for (let bit = 2; bit < 8; bit++) {
      const bytes = int(-3n, 8, true);
      bytes[1] |= 1 << bit;
      expect(numberShown(bytes)).toBeNull();
    }
  });

  it('writes NaN, the infinities and the zeros', () => {
    expect(numberValueShown(float(NaN))).toBe('NaN');
    expect(numberValueShown(float(Infinity))).toBe('Infinity');
    expect(numberValueShown(float(-Infinity))).toBe('-Infinity');
    expect(numberValueShown(float(-0))).toBe('-0.0');
    expect(numberValueShown(float(0))).toBe('0.0');
  });

  it('says a kind it doesn’t know (2, the reserved decimal), and refuses bytes that aren’t one', () => {
    const decimal = new Uint8Array([2, 0, 64, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(numberShown(decimal)).toEqual({ unknown: 2 });
    expect(numberValueShown(decimal)).toBeNull();
    expect(numberShown(new Uint8Array([0, 0, 8]))).toBeNull();
    // An int16 cut short: not read as an int8
    expect(numberShown(new Uint8Array([0, 0, 16, 0, 1]))).toBeNull();
  });
});

describe('bools as values', () => {
  it('reads true and false, and nothing else', () => {
    expect(boolShown(new Uint8Array([1]))).toBe('true');
    expect(boolShown(new Uint8Array([0]))).toBe('false');
    expect(boolShown(new Uint8Array([2]))).toBeNull();
    expect(boolShown(new Uint8Array(0))).toBeNull();
  });
});
