/**
 * @jest-environment node
 *
 * The shared codec vectors (src-shared/encodings/vectors.json, from Python's codecs:
 * scripts/bitsmixer/encoding-oracle.py), which the engine's text_tests.cpp runs too: the page's
 * decoders give the same text (one U+FFFD per error unit) and the same units, its encoders the
 * same bytes and refuse the same code points. Then a second oracle for the WHATWG single-byte
 * encodings: Node's TextDecoder, on every byte.
 *
 * The CJK encodings: their oracle is whatwg_cjk.py, written from the standard. Node's
 * TextDecoder isn't a second one for them: it's ICU's converters, not WHATWG's decoders (over every
 * byte pair: Shift_JIS's 0x80, EUC-KR's UHC rows, pairs EUC-JP and Big5 read that WHATWG refuses,
 * and the error units after a bad trail differ; ISO-2022-JP, GBK and gb18030 agree), and neither
 * is Chrome's. Their generated cases ("gen": every byte pair, every code point, ...) are made from
 * the same spec and checked by SHA-256 in vectors.generated-*.test.ts (vectors-support.ts).
 */
import { ENCODINGS, isCjkKind, replacedText } from './encodings';
import { cjkEncoder } from './cjk';
import { bytes, decodes, enc, encodes, hex, loadEncodings, part, vectors } from './vectors-support';

loadEncodings();

describe('the shared codec vectors', () => {
  it('cover every encoding of the table, and only those', () => {
    const inFile = new Set(vectors.cases.map(c => c.encoding));
    expect([...inFile].sort()).toEqual(ENCODINGS.map(e => e.id).sort());
  });

  it.each(decodes.map(c => [`${c.encoding}: ${c.name}`, c] as const))('decode %s', (_n, c) => {
    const want = part(c.decode);
    const d = enc(c.encoding).decode(bytes(want.hex));
    expect(replacedText(d)).toBe(want.text);
    expect(d.units).toEqual(want.bad);
    expect(d.badBytes).toBe(want.bad.reduce((s, [a, b]) => s + b - a, 0));
  });

  it.each(encodes.map(c => [`${c.encoding}: ${c.name}`, c] as const))('encode %s', (_n, c) => {
    const e = part(c.encode);
    const r = enc(c.encoding).encode(e.text);
    if (!Array.isArray(e.unencodable)) {
      expect(r.ok && hex(r.bytes)).toBe(e.hex);
      return;
    }
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(
      r.unencodable.map(u => (u.char.codePointAt(0) ?? 0).toString(16).padStart(4, '0'))
    ).toEqual(e.unencodable);
    // What it can hold: the vector's bytes. ISO-2022-JP's are the stream's, the unencodable left
    // where they were (its encoder's state goes on around them): its encoder alone
    if (c.encoding === 'iso-2022-jp') {
      const coder = cjkEncoder('iso-2022-jp');
      const out: number[] = [];
      for (const ch of e.text) out.push(...coder.step(ch.codePointAt(0) ?? 0).bytes);
      out.push(...coder.finish());
      expect(hex(Uint8Array.from(out))).toBe(e.hex);
      return;
    }
    let rest = e.text;
    for (const u of [...r.unencodable].reverse()) {
      rest = rest.slice(0, u.index) + rest.slice(u.index + u.char.length);
    }
    const kept = enc(c.encoding).encode(rest);
    expect(kept.ok && hex(kept.bytes)).toBe(e.hex);
  });
});

describe("Node's TextDecoder agrees on the WHATWG encodings", () => {
  // Labels WHATWG has with the same table. Not ISO-8859-1 (WHATWG reads it as windows-1252),
  // nor UTF-32, the DOS pages but 866, Mac Greek, ISO-8859-9 and -11 (not in WHATWG)
  const whatwg = ENCODINGS.filter(
    e =>
      !isCjkKind(e.kind) &&
      e.id !== 'iso-8859-1' &&
      e.id !== 'iso-8859-9' &&
      e.id !== 'iso-8859-11' &&
      !e.id.startsWith('utf-32') &&
      e.id !== 'x-mac-greek' &&
      (!e.id.startsWith('ibm') || e.id === 'ibm866')
  );
  it('has 30 of them (windows-874 too)', () => expect(whatwg.length).toBe(30));
  const every = new Uint8Array(256).map((_, i) => i);
  it.each(whatwg.map(e => [e.id]))('%s, every byte', id => {
    const d = enc(id).decode(every);
    expect(replacedText(d)).toBe(new TextDecoder(id, { ignoreBOM: true }).decode(every));
  });
  const cases = decodes.filter(c => whatwg.some(e => e.id === c.encoding));
  it.each(cases.map(c => [`${c.encoding}: ${c.name}`, c] as const))('%s', (_n, c) => {
    const data = bytes(part(c.decode).hex);
    expect(replacedText(enc(c.encoding).decode(data))).toBe(
      new TextDecoder(c.encoding, { ignoreBOM: true }).decode(data)
    );
  });
});
