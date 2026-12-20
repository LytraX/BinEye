import { decodeFloat } from '@shared/utils/float/decode';
import { FLOAT_FORMATS } from '@shared/utils/float/formats';
import { expandConverterOptions } from '@shared/utils/integer/convert';
import { floatBitsLabels, floatLines } from './float-view';
import { floatClassTag } from '@ui/controls/compact-number/shared/float-text';

const { binary32, binary64, binary256, e4m3, e5m2, bfloat16 } = FLOAT_FORMATS;

describe('floatLines', () => {
  const converters = expandConverterOptions(['FLOAT', 'BF16', 'E5M2', 'A16']);

  it('gives each float format that applies to the word, in the converters’ order', () => {
    const lines = (bits: number) => floatLines(converters, bits).map(l => [l.label, l.format.name]);
    expect(lines(8)).toEqual([
      ['F', 'e4m3'],
      ['E5M2', 'e5m2'],
    ]);
    expect(lines(16)).toEqual([
      ['F', 'binary16'],
      ['BF16', 'bfloat16'],
    ]);
    expect(lines(32)).toEqual([['F', 'binary32']]);
    expect(lines(256)).toEqual([['F', 'binary256']]);
    expect(lines(512)).toEqual([]);
  });

  it('has no lines without a float converter', () => {
    expect(floatLines(expandConverterOptions(['A2', 'A16']), 32)).toEqual([]);
  });

  it('follows the stored order: the label strip uses the first line', () => {
    const lines = floatLines(expandConverterOptions(['BF16', 'FLOAT']), 16);
    expect(lines[0].format).toBe(bfloat16);
  });
});

describe('floatClassTag', () => {
  const tag = (pattern: number) => floatClassTag(decodeFloat(BigInt(pattern), binary32));

  it('marks subnormals and quiet or signaling NaNs only: what the value text doesn’t say', () => {
    expect(tag(1)).toBe('subnormal');
    expect(tag(0x7fc00000)).toBe('qNaN');
    expect(tag(0x7f800001)).toBe('sNaN');
    // Normal numbers, ±0 and ±infinity: the text says it (1.0, -0.0, Infinity)
    for (const p of [0x3f800000, 0, 0x80000000, 0x7f800000, 0xff800000]) {
      expect(tag(p)).toBe('');
    }
  });

  it('has none for the 8-bit formats’ NaN (one kind, and the text says NaN)', () => {
    expect(floatClassTag(decodeFloat(0x7fn, e4m3))).toBe('');
    expect(floatClassTag(decodeFloat(0x7dn, e5m2))).toBe('');
  });
});

describe('floatBitsLabels', () => {
  it('decodes 0.1f: S +, exponent −4, mantissa 1.6, over the same fields as before', () => {
    const [s, e, m] = floatBitsLabels(binary32, 0x3dcccccdn);
    expect([s.from, s.bits, e.from, e.bits, m.from, m.bits]).toEqual([31, 1, 23, 8, 0, 23]);
    expect(s.texts).toEqual(['S +']);
    expect(e.texts).toEqual(['Exponent −4', 'Exp −4']);
    expect(m.texts).toEqual(['Mantissa 1.6']);
    // Where no text fits: the names they had
    expect([s.label, e.label, m.label]).toEqual(['S', 'Exponent (8)', 'Mantissa (23)']);
  });

  it('gives a subnormal its 0.f significand and the smallest exponent', () => {
    const [, e, m] = floatBitsLabels(binary32, 0x00400000n); // 0.5 × 2^-126
    expect(e.texts?.[0]).toBe('Exponent −126');
    expect(m.texts).toEqual(['Mantissa 0.5']);
  });

  it('keeps the names for zeros, infinities and NaNs (the class tag says what they are)', () => {
    for (const p of [0n, 0x7f800000n, 0x7fc00000n]) {
      const [s, e, m] = floatBitsLabels(binary32, p);
      expect(s.texts).toEqual(['S +']);
      expect(e.texts).toBeUndefined();
      expect(m.texts).toBeUndefined();
    }
  });

  it('names 8-bit fields without their widths, as before', () => {
    const [, e, m] = floatBitsLabels(e4m3, 0x7en); // 448 = 1.75 × 2^8
    expect([e.label, m.label]).toEqual(['Exponent', 'Mantissa']);
    expect(e.texts?.[0]).toBe('Exponent 8');
    // 1.75 has 3 significant digits, within E4M3's 4: exact, not the shortest 1.8
    expect(m.texts).toEqual(['Mantissa 1.75']);
  });

  describe('caps a value at 8 significant digits', () => {
    const rounded = (value: string) => [
      [{ text: 'Mantissa ' }, { text: '≈', muted: true }, { text: value }],
    ];

    it('rounds a binary64 mantissa, with a muted ≈', () => {
      // π = 1.5707963267948966 × 2^1: the exact significand is 1.57079632679489655799…
      const [, e, m] = floatBitsLabels(binary64, 0x400921fb54442d18n);
      expect(e.texts?.[0]).toBe('Exponent 1');
      expect(m.texts).toEqual(rounded('1.5707963'));
      // 0.1's significand reads back as 1.6: short
      expect(floatBitsLabels(binary64, 0x3fb999999999999an)[2].texts).toEqual(['Mantissa 1.6']);
    });

    it('rounds a binary256 mantissa (about 70 digits), carrying where it rounds up', () => {
      const bias = BigInt(binary256.bias);
      const ones = (1n << 236n) - 1n;
      // 1.0101… = 4/3 less a tiny bit
      expect(floatBitsLabels(binary256, (bias << 236n) | (ones / 3n))[2].texts).toEqual(
        rounded('1.3333333')
      );
      // 1.111…1 = 2 − 2^-236: 1.99999999… rounds to 2
      expect(floatBitsLabels(binary256, (bias << 236n) | ones)[2].texts).toEqual(rounded('2.0'));
    });

    it('keeps short values and integers of 8 digits or fewer', () => {
      // binary32's 1 + 2^-23 reads back as 1.0000001: 8 digits
      expect(floatBitsLabels(binary32, 0x3f800001n)[2].texts).toEqual(['Mantissa 1.0000001']);
      expect(floatBitsLabels(e4m3, 0x3en)[2].texts).toEqual(['Mantissa 1.75']);
      // binary256's exponent 260097 (biased 522240) is an integer: unchanged
      const [, e] = floatBitsLabels(binary256, 522240n << 236n);
      expect(e.texts).toEqual(['Exponent 260097', 'Exp 260097']);
    });
  });
});
