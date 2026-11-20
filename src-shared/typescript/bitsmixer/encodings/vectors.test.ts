/**
 * @jest-environment node
 *
 * The shared codec vectors (src-shared/encodings/vectors.json, from Python's codecs:
 * scripts/bitsmixer/encoding-oracle.py), which the engine's text_tests.cpp runs too: the page's
 * decoders give the same text (one U+FFFD per error unit) and the same units, its encoders the
 * same bytes and refuse the same code points. Then a second oracle for the WHATWG encodings:
 * Node's TextDecoder, on every byte.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ENCODINGS, encodingOf, replacedText } from './encodings';

interface DecodeCase {
  hex: string;
  text: string;
  bad: [number, number][];
}
interface EncodeCase {
  text: string;
  hex: string;
  unencodable?: string[];
}
interface VectorCase {
  encoding: string;
  name: string;
  decode?: DecodeCase;
  encode?: EncodeCase;
}

const file = path.resolve(__dirname, '../../../encodings/vectors.json');
const vectors = JSON.parse(fs.readFileSync(file, 'utf8')) as { cases: VectorCase[] };
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const decodes = vectors.cases.filter(c => c.decode);
const encodes = vectors.cases.filter(c => c.encode);

function enc(id: string) {
  const e = encodingOf(id);
  if (!e) throw new Error(`no encoding ${id}`);
  return e;
}
function part<T>(v: T | undefined): T {
  if (v === undefined) throw new Error('a case without its part');
  return v;
}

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
    if (!e.unencodable) {
      expect(r.ok && hex(r.bytes)).toBe(e.hex);
      return;
    }
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(
      r.unencodable.map(u => (u.char.codePointAt(0) ?? 0).toString(16).padStart(4, '0'))
    ).toEqual(e.unencodable);
    // What it can hold: the vector's bytes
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
      e.id !== 'iso-8859-1' &&
      e.id !== 'iso-8859-9' &&
      e.id !== 'iso-8859-11' &&
      !e.id.startsWith('utf-32') &&
      e.id !== 'x-mac-greek' &&
      (!e.id.startsWith('ibm') || e.id === 'ibm866')
  );
  it('has 29 of them', () => expect(whatwg.length).toBe(29));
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
