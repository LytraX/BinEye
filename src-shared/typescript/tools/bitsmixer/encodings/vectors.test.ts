/**
 * @jest-environment node
 *
 * The shared codec vectors (src-shared/encodings/vectors.json, from Python's codecs:
 * scripts/bitsmixer/encoding-oracle.py), which the engine's text_tests.cpp runs too: the page's
 * decoders give the same text (one U+FFFD per error unit) and the same units, its encoders the
 * same bytes and refuse the same code points. Then a second oracle for the WHATWG single-byte
 * encodings: Node's TextDecoder, on every byte.
 *
 * The CJK encodings (task 135): their oracle is whatwg_cjk.py, written from the standard. Node's
 * TextDecoder isn't a second one for them: it's ICU's converters, not WHATWG's decoders (over every
 * byte pair: Shift_JIS's 0x80, EUC-KR's UHC rows, pairs EUC-JP and Big5 read that WHATWG refuses,
 * and the error units after a bad trail differ; ISO-2022-JP, GBK and gb18030 agree); task 135's
 * report compares it, and Chrome's, apart. Their generated cases ("gen": every byte pair,
 * every code point, ...) are made here from the same spec and checked by SHA-256.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ENCODINGS, encodingOf, isCjkKind, loadEncoding, replacedText } from './encodings';
import { cjkEncoder, decodeCjk, decodeCodePoints } from './cjk';

interface Gen {
  prefix?: string;
  seq?: [number, number][][];
  sep?: string;
  codePoints?: [number, number][];
}
interface DecodeCase {
  hex: string;
  text: string;
  bad: [number, number][];
  gen?: Gen;
  bytes?: number;
  sha256?: string;
  units?: number;
  unitsSha256?: string;
}
interface EncodeCase {
  text: string;
  hex: string;
  unencodable?: string[] | number;
  gen?: Gen;
  sha256?: string;
  bytes?: number;
  unencodableSha256?: string;
  oneWay?: string[];
}
interface VectorCase {
  encoding: string;
  name: string;
  decode?: DecodeCase;
  encode?: EncodeCase;
}

const file = path.resolve(__dirname, '../../../../encodings/vectors.json');
const vectors = JSON.parse(fs.readFileSync(file, 'utf8')) as { cases: VectorCase[] };
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const decodes = vectors.cases.filter(c => c.decode && !c.decode.gen);
const encodes = vectors.cases.filter(c => c.encode && !c.encode.gen);
const generated = vectors.cases.filter(c => c.decode?.gen || c.encode?.gen);
const sha = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex');

/** A generated input: prefix, then every tuple of the positions' ranges (the first slowest), each then sep */
function genBytes(g: Gen): Uint8Array {
  const positions = (g.seq ?? []).map(pos => {
    const v: number[] = [];
    for (const [lo, hi] of pos) for (let b = lo; b <= hi; b++) v.push(b);
    return v;
  });
  const sep = bytes(g.sep ?? '');
  const prefix = bytes(g.prefix ?? '');
  const tuples = positions.reduce((n, p) => n * p.length, 1);
  const out = new Uint8Array(prefix.length + tuples * (positions.length + sep.length));
  out.set(prefix);
  let o = prefix.length;
  const at = positions.map(() => 0);
  for (let t = 0; t < tuples; t++) {
    for (let i = 0; i < positions.length; i++) out[o++] = positions[i][at[i]];
    out.set(sep, o);
    o += sep.length;
    for (let k = positions.length - 1; k >= 0; k--) {
      if (++at[k] < positions[k].length) break;
      at[k] = 0;
    }
  }
  return out;
}

function genCodePoints(g: Gen): number[] {
  const out: number[] = [];
  for (const [lo, hi] of g.codePoints ?? []) for (let c = lo; c <= hi; c++) out.push(c);
  return out;
}

beforeAll(async () => {
  for (const e of ENCODINGS) await loadEncoding(e.id);
});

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

  it.each(generated.map(c => [`${c.encoding}: ${c.name}`, c] as const))(
    'generated: %s',
    (_n, c) => {
      const kind = enc(c.encoding).kind;
      if (!isCjkKind(kind)) throw new Error('a generated case of an encoding that has none');
      if (c.decode) {
        const d = c.decode;
        const input = genBytes(d.gen ?? {});
        expect(input.length).toBe(d.bytes);
        const got = decodeCjk(kind, input);
        expect(sha(replacedText(got))).toBe(d.sha256);
        expect(got.units.length).toBe(d.units);
        expect(sha(got.units.map(([a, b]) => `${a}-${b},`).join(''))).toBe(d.unitsSha256);
        return;
      }
      const e = part(c.encode);
      const coder = cjkEncoder(kind);
      const out: number[] = [];
      const bad: string[] = [];
      const cps = genCodePoints(e.gen ?? {});
      for (const cp of cps) {
        const r = coder.step(cp);
        for (const b of r.bytes) out.push(b);
        if (!r.ok) bad.push(cp.toString(16).padStart(4, '0'));
      }
      out.push(...coder.finish());
      expect(out.length).toBe(e.bytes);
      expect(sha(Uint8Array.from(out))).toBe(e.sha256);
      expect(bad.length).toBe(e.unencodable);
      expect(sha(bad.map(b => `${b},`).join(''))).toBe(e.unencodableSha256);
      // Every code point it holds decodes back to itself, but the standard's one-way ones
      const oneWay: string[] = [];
      const held = new Set(bad);
      for (const cp of cps) {
        const h = cp.toString(16).padStart(4, '0');
        if (held.has(h)) continue;
        const one = cjkEncoder(kind);
        const b = [...one.step(cp).bytes, ...one.finish()];
        const back = decodeCodePoints(kind, Uint8Array.from(b));
        if (!back || back.length !== 1 || back[0] !== cp) oneWay.push(h);
      }
      expect(oneWay).toEqual(e.oneWay);
    },
    120_000
  );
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
  it('has 30 of them (windows-874 since task 135)', () => expect(whatwg.length).toBe(30));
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
