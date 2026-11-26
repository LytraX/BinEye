import { ENCODINGS, encodingOf, loadEncoding, singleByte, type TextEncoding } from './encodings';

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
    // The forty, then the CJK encodings and windows-874 (task 135)
    expect(ENCODINGS.length).toBe(48);
    expect(encodingOf(undefined)?.id).toBe('utf-8');
    expect(encodingOf('UTF-16LE')?.id).toBe('utf-16le');
    expect(encodingOf('windows-1253')?.name).toBe('Greek (Windows-1253)');
    expect(encodingOf('Shift_JIS')?.name).toBe('Japanese (Shift_JIS)');
    expect(encodingOf('euc-tw')).toBeNull();
  });

  describe('the CJK encodings (task 135)', () => {
    it('need their chunk: not ready, decode throws, until loadEncoding', async () => {
      const sjis = enc('shift_jis');
      // The table's rows are here (names, groups, labels) without the codec
      expect(sjis.group).toBe('japanese');
      expect(sjis.labels).toContain('sjis');
      expect(sjis.ready).toBe(false);
      expect(() => sjis.decode(bytes('82a0'))).toThrow(/loadEncoding/);
      expect(await loadEncoding('shift_jis')).toBe(sjis);
      expect(sjis.ready).toBe(true);
      // One chunk for all of them
      expect(enc('big5').ready).toBe(true);
      expect(sjis.decode(bytes('82a0')).text).toBe('あ');
      expect(encodeHex('shift_jis', 'あ¥')).toBe('82a05c');
    });

    it("give each character's bytes: 1, 2 or 4, and ISO-2022-JP's escapes none", async () => {
      await loadEncoding('gb18030');
      const d = enc('gb18030').decode(bytes('41' + 'd6d0' + '81308130'));
      const t = d.segments[0];
      expect(t.kind === 'text' && [t.starts, t.ends]).toEqual([
        [0, 1, 3],
        [1, 3, 7],
      ]);
      const j = enc('iso-2022-jp').decode(bytes('1b2442' + '2422' + '1b2842' + '41'));
      const s = j.segments[0];
      expect(j.text).toBe('あA');
      expect(s.kind === 'text' && [s.starts, s.ends]).toEqual([
        [3, 8],
        [5, 9],
      ]);
    });

    it('decode a window after its context as the whole value reads it', async () => {
      await loadEncoding('shift_jis');
      const e = enc('shift_jis');
      const r = e.encode('日本語のテキスト。\nかな ｶﾅ abc\n'.repeat(20));
      if (!r.ok) throw new Error('unencodable');
      const whole = e.decode(r.bytes);
      // Windows of 13 bytes, each read after its context
      let text = '';
      for (let at = 0; at < r.bytes.length; at += 13) {
        const prev = r.bytes.subarray(0, at);
        const from = e.contextStart?.(prev) ?? 0;
        const next = r.bytes.subarray(at + 13, at + 16);
        const joined = new Uint8Array([
          ...prev.subarray(from),
          ...r.bytes.subarray(at, at + 13),
          ...next,
        ]);
        const got = e.decodeRange?.(
          joined,
          at - from,
          at - from + Math.min(13, r.bytes.length - at)
        );
        if (!got) throw new Error('no decodeRange');
        text += got.decoded.text;
      }
      expect(text).toBe(whole.text);
    });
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
