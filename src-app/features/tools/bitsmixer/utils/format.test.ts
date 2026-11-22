import { asciiOf, firstLine, formatSize, hexOffset, hexPairs, offsetDigits } from './format';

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

describe("a text value's first line", () => {
  const utf8 = (s: string) => new TextEncoder().encode(s);
  it('is the text up to its first newline', () => {
    expect(firstLine(utf8('Καλημέρα\r\nworld'), 24)).toEqual({ text: 'Καλημέρα', more: true });
    expect(firstLine(utf8('one line'), 8)).toEqual({ text: 'one line', more: false });
  });
  it('leaves out a character cut at the end of the bytes kept', () => {
    const b = utf8('ab€');
    expect(firstLine(b.subarray(0, 4), 5)).toEqual({ text: 'ab', more: true });
    expect(firstLine(utf8('a😀'), 50)).toEqual({ text: 'a😀', more: true });
  });
  it('shows controls as their pictures', () => {
    expect(firstLine(utf8('a\tb\u0000c\u007f'), 6).text).toBe('a b␀c␡');
  });
  it('reads UTF-16 when the record says so (task 130): no BOM, no cut unit or pair', () => {
    const utf16 = (s: string, be: boolean) => {
      const out = new Uint8Array(2 + s.length * 2);
      const v = new DataView(out.buffer);
      v.setUint16(0, 0xfeff, !be);
      for (let i = 0; i < s.length; i++) v.setUint16(2 + i * 2, s.charCodeAt(i), !be);
      return out;
    };
    for (const be of [false, true]) {
      const enc = be ? 'be' : 'le';
      const b = utf16('<?xml version="1.0"?>\n<a/>', be);
      expect(firstLine(b, b.length, enc)).toEqual({ text: '<?xml version="1.0"?>', more: true });
      const one = utf16('<a>Καλη</a>', be);
      expect(firstLine(one, one.length, enc)).toEqual({ text: '<a>Καλη</a>', more: false });
      // Cut inside a unit, and between a surrogate pair's halves
      expect(firstLine(one.subarray(0, 9), 50, enc)).toEqual({ text: '<a>', more: true });
      const pair = utf16('a😀b', be);
      expect(firstLine(pair.subarray(0, 6), 50, enc)).toEqual({ text: 'a', more: true });
      expect(firstLine(pair.subarray(0, 8), 50, enc)).toEqual({ text: 'a😀', more: true });
    }
  });
});
