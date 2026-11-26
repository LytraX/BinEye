import { readPrefixed, withoutDigitSeparators } from './prefixes';

// Task 150: the usual prefixes in a number field, read exactly (BigInt) at any width
describe('readPrefixed', () => {
  it.each([
    ['0x1F', 31n, 16],
    ['0X1f', 31n, 16],
    ['0b1010', 10n, 2],
    ['0B1010', 10n, 2],
    ['0o17', 15n, 8],
    ['0O17', 15n, 8],
    ['-0x10', -16n, 16],
    ['+0b1', 1n, 2],
    ['  0x1F  ', 31n, 16],
    ['0xFFFF_FFFF', 0xffffffffn, 16],
    ['0b1010_0101', 0xa5n, 2],
    ['0xFFFFFFFFFFFFFFFF', 2n ** 64n - 1n, 16],
    ['0x10000000000000000', 2n ** 64n, 16],
    ['-0x8000000000000000', -(2n ** 63n), 16],
    ['0x' + 'F'.repeat(256), 2n ** 1024n - 1n, 16],
  ])('reads %s', (text, value, base) => {
    expect(readPrefixed(text)).toEqual({ kind: 'number', value, base });
  });

  it.each([
    ['0x1G', 16, 'G'],
    ['0b102', 2, '2'],
    ['0o8', 8, '8'],
    ['0x_FF', 16, '_'],
    ['0xFF_', 16, '_'],
    ['0xFF__FF', 16, '_'],
    ['0x1.5', 16, '.'],
  ])('refuses %s: a digit its base lacks', (text, base, found) => {
    expect(readPrefixed(text)).toEqual({ kind: 'prefixDigits', base, found });
  });

  it('refuses a prefix with no digits', () => {
    expect(readPrefixed('0x')).toEqual({ kind: 'prefixEmpty', base: 16 });
    expect(readPrefixed('-0b')).toEqual({ kind: 'prefixEmpty', base: 2 });
  });

  it('refuses a size after a prefix: sizes and prefixes don’t mix', () => {
    expect(readPrefixed('0x10 MiB')).toEqual({ kind: 'prefixUnit', base: 16 });
    expect(readPrefixed('0b10KiB')).toEqual({ kind: 'prefixUnit', base: 2 });
    // B is a hex digit: 0x10B is a number
    expect(readPrefixed('0x10B')).toEqual({ kind: 'number', value: 0x10bn, base: 16 });
  });

  it('leaves a text with no prefix to the field', () => {
    for (const t of ['31', '1F', '0', '00x1', 'x1F', '1 GiB', '', '-']) {
      expect(readPrefixed(t)).toEqual({ kind: 'none' });
    }
  });
});

describe('withoutDigitSeparators', () => {
  it('takes out _ between digits, as 1_000 and FFFF_FFFF are written', () => {
    expect(withoutDigitSeparators('1_000')).toBe('1000');
    expect(withoutDigitSeparators('-1_000_000')).toBe('-1000000');
    expect(withoutDigitSeparators('FFFF_FFFF')).toBe('FFFFFFFF');
  });

  it('leaves anything else as it is', () => {
    for (const t of ['_1', '1_', '1__0', '1 _0', '1000', '1_0 KiB']) {
      expect(withoutDigitSeparators(t)).toBe(t);
    }
  });
});
