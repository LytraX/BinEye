import { ENCODINGS, encodingOf, singleByte, type TextEncoding } from './encodings';

const enc = (id: string): TextEncoding => {
  const e = encodingOf(id);
  if (!e) throw new Error(id);
  return e;
};
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const encodeHex = (id: string, text: string) => {
  const r = enc(id).encode(text);
  if (!r.ok) throw new Error(`unencodable ${JSON.stringify(r.unencodable)}`);
  return hex(r.bytes);
};

const GREEK = 'Καλημέρα';

describe('the encodings', () => {
  it('has UTF-8 first, as the default', () => {
    expect(ENCODINGS.map(e => e.id).slice(0, 6)).toEqual([
      'utf-8',
      'utf-16le',
      'utf-16be',
      'utf-32le',
      'utf-32be',
      'iso-8859-1',
    ]);
    expect(ENCODINGS.length).toBe(40);
    expect(encodingOf(undefined)?.id).toBe('utf-8');
    expect(encodingOf('UTF-16LE')?.id).toBe('utf-16le');
    expect(encodingOf('windows-1253')?.name).toBe('Greek (Windows-1253)');
    expect(encodingOf('shift_jis')).toBeNull();
  });

  describe('UTF-8', () => {
    it('encodes and decodes Greek, emoji and ASCII', () => {
      expect(encodeHex('utf-8', GREEK)).toBe('ce9aceb1cebbceb7cebccead cf81ceb1'.replace(' ', ''));
      expect(encodeHex('utf-8', 'A€😀')).toBe('41e282acf09f9880');
      const d = enc('utf-8').decode(bytes('41e282acf09f9880'));
      expect(d.text).toBe('A€😀');
      expect(d.badBytes).toBe(0);
      expect(d.segments).toEqual([{ kind: 'text', text: 'A€😀', start: 0, end: 8 }]);
    });

    it('marks invalid bytes and reads the rest', () => {
      // A lone continuation byte, a truncated sequence at the end, an overlong, a surrogate
      const d = enc('utf-8').decode(bytes('41' + '80' + '42' + 'c0af' + 'eda080' + '43' + 'e282'));
      expect(d.badBytes).toBe(1 + 2 + 3 + 2);
      expect(d.segments.map(s => s.kind)).toEqual(['text', 'bad', 'text', 'bad', 'text', 'bad']);
      const bad = d.segments.filter(s => s.kind === 'bad');
      expect(bad.map(s => [s.start, s.end])).toEqual([
        [1, 2],
        [3, 8],
        [9, 11],
      ]);
      expect(d.text).toBe('A�B�C�');
    });

    it('refuses a lone surrogate', () => {
      const r = enc('utf-8').encode('a\uD800b');
      expect(r).toEqual({ ok: false, unencodable: [{ index: 1, char: '\uD800' }] });
    });
  });

  describe('UTF-16', () => {
    it('LE and BE give Greek its two bytes a letter', () => {
      expect(encodeHex('utf-16le', 'Κα')).toBe('9a03b103');
      expect(encodeHex('utf-16be', 'Κα')).toBe('039a03b1');
      expect(enc('utf-16le').decode(bytes('9a03b103')).text).toBe('Κα');
      expect(enc('utf-16be').decode(bytes('039a03b1')).text).toBe('Κα');
    });

    it('keeps surrogate pairs whole', () => {
      expect(encodeHex('utf-16le', '😀')).toBe('3dd800de');
      expect(enc('utf-16le').decode(bytes('3dd800de')).text).toBe('😀');
    });

    it('marks an odd last byte and lone surrogates (bad bytes side by side are one stretch)', () => {
      const d = enc('utf-16le').decode(bytes('41003dd84100' + '00dc' + '42'));
      expect(d.text).toBe('A�A�');
      expect(d.segments.filter(s => s.kind === 'bad').map(s => [s.start, s.end])).toEqual([
        [2, 4],
        [6, 9],
      ]);
      expect(d.badBytes).toBe(5);
    });

    it('round-trips every byte pair that is a character', () => {
      const text = GREEK + ' abc ½ \u0000';
      for (const id of ['utf-16le', 'utf-16be']) {
        const r = enc(id).encode(text);
        expect(r.ok).toBe(true);
        if (r.ok) expect(enc(id).decode(r.bytes).text).toBe(text);
      }
    });
  });

  describe('Latin-1', () => {
    it('is every byte as its own code point, never bad', () => {
      const all = new Uint8Array(256).map((_, i) => i);
      const d = enc('iso-8859-1').decode(all);
      expect(d.badBytes).toBe(0);
      expect(d.text.length).toBe(256);
      expect(d.text.charCodeAt(0xe9)).toBe(0xe9);
      const r = enc('iso-8859-1').encode(d.text);
      expect(r.ok && hex(r.bytes)).toBe(hex(all));
    });

    it("names the characters it can't hold", () => {
      expect(enc('iso-8859-1').encode('café Κ😀')).toEqual({
        ok: false,
        unencodable: [
          { index: 5, char: 'Κ' },
          { index: 6, char: '😀' },
        ],
      });
    });
  });

  it('takes a code page table for the encodings to come', () => {
    // A made-up page: 0x80 is 'Ω', 0x81 has no character
    const upper = new Array(128).fill(0xfffd);
    upper[0] = 0x3a9;
    const page = singleByte('x-test', 'Test', 'TEST', upper);
    const d = page.decode(bytes('418081'));
    expect(d.text).toBe('AΩ�');
    expect(d.badBytes).toBe(1);
    expect(page.encode('AΩ')).toEqual({ ok: true, bytes: bytes('4180') });
    expect(page.encode('é').ok).toBe(false);
  });
});
