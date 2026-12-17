import { formatSize } from './format-size';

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
