import { asciiOf, formatSize, hexOffset, hexPairs, offsetDigits } from './format';

describe('formatSize', () => {
  it('bytes, then binary units with one decimal under 100', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(17)).toBe('17 B');
    expect(formatSize(1023)).toBe('1023 B');
    expect(formatSize(1024)).toBe('1 KiB');
    expect(formatSize(65536)).toBe('64 KiB');
    expect(formatSize(1.9 * 1024 * 1024)).toBe('1.9 MiB');
    expect(formatSize(2 ** 31)).toBe('2 GiB');
    expect(formatSize(150 * 1024 * 1024)).toBe('150 MiB');
  });
});

describe('hex', () => {
  it('pairs, offsets and their width', () => {
    expect(hexPairs(new Uint8Array([0x89, 0x50, 0x0a]))).toBe('89 50 0a');
    expect(hexPairs(new Uint8Array(0))).toBe('');
    expect(hexOffset(0x1f, 8)).toBe('0000001f');
    expect(offsetDigits(100)).toBe(8);
    expect(offsetDigits(2 ** 31)).toBe(8);
    expect(offsetDigits(2 ** 32 + 1)).toBe(9);
  });

  it('the text column: printable ASCII, else a dot', () => {
    expect(asciiOf(0x41)).toBe('A');
    expect(asciiOf(0x20)).toBe(' ');
    expect(asciiOf(0x7f)).toBe('.');
    expect(asciiOf(0x00)).toBe('.');
    expect(asciiOf(0xe9)).toBe('.');
  });
});
