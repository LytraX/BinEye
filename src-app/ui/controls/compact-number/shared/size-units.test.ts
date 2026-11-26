import { readSize, sizeHint } from './size-units';

const KiB = 1024n;
const MiB = KiB * KiB;
const GiB = MiB * KiB;
const TiB = GiB * KiB;

describe('sizes typed in a number field (task 144)', () => {
  it.each([
    // IEC, with or without a space, in either case
    ['1 GiB', GiB],
    ['1GiB', GiB],
    ['1 gib', GiB],
    ['1 GIB', GiB],
    ['2 KiB', 2n * KiB],
    ['3 MiB', 3n * MiB],
    ['1 TiB', TiB],
    // SI
    ['1 kB', 1000n],
    ['1 KB', 1000n],
    ['1kb', 1000n],
    ['20 MB', 20_000_000n],
    ['1 GB', 1_000_000_000n],
    ['2 TB', 2_000_000_000_000n],
    // B alone
    ['512 B', 512n],
    ['512b', 512n],
    // Decimals that are whole bytes
    ['1.5 MiB', 1_572_864n],
    ['0.5 KiB', 512n],
    ['1.25 kB', 1250n],
    ['2.0 GiB', 2n * GiB],
    // Signs, separators
    ['-20 MiB', -20n * MiB],
    ['-2 KiB', -2048n],
    ['+4 KiB', 4096n],
    ['1,024 KiB', MiB],
    ['  8 KiB  ', 8n * KiB],
  ])('reads %s', (text, bytes) => {
    expect(readSize(text)).toEqual({ kind: 'bytes', value: bytes });
  });

  it.each(['1.3 KiB', '0.1 B', '1.5 B', '1.0001 kB'])(
    'refuses %s: not a whole number of bytes',
    text => {
      expect(readSize(text)).toEqual({ kind: 'notWhole' });
    }
  );

  it.each([
    '1 G',
    '1 gig',
    '1e9',
    'abc',
    '',
    'GiB',
    '1 KiBs',
    '1.5.2 MiB',
    '0x10 KiB',
    '1 Ki B',
    '. MiB',
  ])('refuses %s: not a size', text => {
    expect(readSize(text)).toEqual({ kind: 'notSize' });
  });

  it('names a value by the largest IEC unit that divides it, and nothing otherwise', () => {
    expect(sizeHint(GiB)).toBe('1 GiB');
    expect(sizeHint(4n * KiB)).toBe('4 KiB');
    expect(sizeHint(1_572_864n)).toBe('1,536 KiB');
    expect(sizeHint(3n * GiB + MiB)).toBe('3,073 MiB');
    expect(sizeHint(4n * TiB)).toBe('4 TiB');
    expect(sizeHint(-2048n)).toBe('-2 KiB');
    expect(sizeHint(-20n)).toBeNull();
    expect(sizeHint(1_000_000_000n)).toBeNull();
    expect(sizeHint(512n)).toBeNull();
    expect(sizeHint(0n)).toBeNull();
  });
});
