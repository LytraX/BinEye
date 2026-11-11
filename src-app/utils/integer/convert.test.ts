import { BitInt } from '@shared/data-access/bitint';
import {
  expandConverterOption,
  expandConverterOptions,
  fastBaseAny,
  isSupportedBase,
  maxUnsigned,
  printToBase,
} from './convert';

describe('expandConverterOption', () => {
  it('expands an integer base from 2 to 64, case-insensitive', () => {
    expect(expandConverterOption('A2')).toEqual({
      type: 'integer',
      alphabet: { name: 'ascii', base: 2 },
    });
    expect(expandConverterOption('A64')?.alphabet).toEqual({ name: 'ascii', base: 64 });
    expect(expandConverterOption('a16')?.alphabet).toEqual({ name: 'ascii', base: 16 });
    expect(expandConverterOption('ascii8')?.alphabet).toEqual({ name: 'ascii', base: 8 });
  });

  it('uses base 10 when the base is omitted', () => {
    expect(expandConverterOption('A')?.alphabet).toEqual({ name: 'ascii', base: 10 });
  });

  it('ignores a base outside 2–64, like an unknown name', () => {
    expect(expandConverterOption('A0')).toBeNull();
    expect(expandConverterOption('A1')).toBeNull();
    expect(expandConverterOption('A65')).toBeNull();
    expect(expandConverterOption('A100')).toBeNull();
    expect(expandConverterOption('A99999999999999999999999')).toBeNull();
  });

  it('expands the float converter', () => {
    expect(expandConverterOption('F')).toEqual({
      type: 'float',
      alphabet: { name: 'standard', base: 10 },
    });
    expect(expandConverterOption('float')?.type).toBe('float');
  });

  it('expands the other float formats, BF16 and E5M2, case-insensitive', () => {
    expect(expandConverterOption('BF16')).toEqual({
      type: 'float',
      alphabet: { name: 'standard', base: 10 },
      float: 'BF16',
    });
    expect(expandConverterOption('e5m2')?.float).toBe('E5M2');
    expect(expandConverterOption('BF8')).toBeNull();
    expect(expandConverterOption('E4M3')).toBeNull();
  });

  it('ignores unknown names', () => {
    expect(expandConverterOption('X')).toBeNull();
    expect(expandConverterOption('')).toBeNull();
    expect(expandConverterOption('B16')).toBeNull();
  });
});

describe('expandConverterOptions', () => {
  it('gives each converter once, at its first entry', () => {
    // Entries that differ only in case, or name the same converter, would make duplicate inputs
    expect(expandConverterOptions(['A16', 'FLOAT', 'a16', 'A2', 'F', 'ascii16'])).toEqual([
      { type: 'integer', alphabet: { name: 'ascii', base: 16 } },
      { type: 'float', alphabet: { name: 'standard', base: 10 } },
      { type: 'integer', alphabet: { name: 'ascii', base: 2 } },
    ]);
    expect(expandConverterOptions(['FLOAT', 'BF16', 'bf16', 'E5M2']).map(c => c.float)).toEqual([
      undefined,
      'BF16',
      'E5M2',
    ]);
  });

  it('leaves out entries that are not shown', () => {
    expect(expandConverterOptions(['X', 'A65', 'A8', ''])).toEqual([
      { type: 'integer', alphabet: { name: 'ascii', base: 8 } },
    ]);
    expect(expandConverterOptions([])).toEqual([]);
  });
});

describe('maxUnsigned', () => {
  it('is all ones at every word size, 1024 bits too', () => {
    expect(maxUnsigned(8)).toBe(0xffn);
    expect(maxUnsigned(64)).toBe(0xffff_ffff_ffff_ffffn);
    // 2 ** 1024 is Infinity as a float: the old expression threw here (B1)
    expect(maxUnsigned(1024)).toBe(BigInt(`0x${'f'.repeat(256)}`));
    expect(maxUnsigned(1024).toString(2)).toBe('1'.repeat(1024));
  });

  it('fills the 1024-bit word of a BitInt', () => {
    const int = new BitInt(0n, 1024);
    int.setWordOf(0, 1024, maxUnsigned(1024));
    expect(int.getValue()).toBe(maxUnsigned(1024));
    int.setWordOf(1, 512, 0n);
    expect(int.getValue()).toBe(maxUnsigned(512));
  });
});

describe('isSupportedBase', () => {
  it('accepts integers from 2 to 64', () => {
    expect([1, 2, 36, 37, 64, 65].map(isSupportedBase)).toEqual([
      false,
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(isSupportedBase(0)).toBe(false);
    expect(isSupportedBase(-2)).toBe(false);
    expect(isSupportedBase(2.5)).toBe(false);
    expect(isSupportedBase(NaN)).toBe(false);
  });
});

describe('printToBase', () => {
  const max64 = (1n << 64n) - 1n;

  it('prints at the edges of the supported bases', () => {
    expect(printToBase({ value: 165n, base: 2, bits: 8 })).toBe('10100101');
    expect(printToBase({ value: 165n, base: 36, bits: 8 })).toBe('4L');
    expect(printToBase({ value: 165n, base: 37, bits: 8 })).toBe('4H');
    expect(printToBase({ value: 165n, base: 64, bits: 8 })).toBe('2b');
    expect(printToBase({ value: 63n, base: 64, bits: 8 })).toBe('/');
    expect(printToBase({ value: 0n, base: 64, bits: 8 })).toBe('0');
    expect(printToBase({ value: max64, base: 2, bits: 64 })).toBe('1'.repeat(64));
    expect(printToBase({ value: max64, base: 64, bits: 64 })).toBe('F' + '/'.repeat(10));
  });

  it('prints signed decimals in two’s complement', () => {
    expect(printToBase({ value: 0xffn, base: 10, bits: 8, signed: true })).toBe('-1');
    expect(printToBase({ value: 0x80n, base: 10, bits: 8, signed: true })).toBe('-128');
    expect(printToBase({ value: 0x7fn, base: 10, bits: 8, signed: true })).toBe('127');
  });

  it('prints nothing for an unsupported base, without throwing', () => {
    for (const base of [0, 1, 65, 100, -16, 2.5, NaN]) {
      expect(printToBase({ value: 165n, base, bits: 8 })).toBe('');
    }
  });

  it('prints 1024-bit values whole', () => {
    const all = (1n << 1024n) - 1n;
    expect(printToBase({ value: all, base: 2, bits: 1024 })).toBe('1'.repeat(1024));
    expect(printToBase({ value: all, base: 16, bits: 1024 })).toBe('F'.repeat(256));
    expect(printToBase({ value: all, base: 10, bits: 1024, signed: true })).toBe('-1');
  });
});

describe('fastBaseAny', () => {
  it('keeps every digit, also of negative values', () => {
    expect(fastBaseAny(64n * 64n - 1n, 64)).toBe('//');
    expect(fastBaseAny(-165n, 64)).toBe('-2b');
  });

  it('prints nothing for an unsupported base', () => {
    expect(fastBaseAny(165n, 100)).toBe('');
    expect(fastBaseAny(165n, 1)).toBe('');
  });
});
