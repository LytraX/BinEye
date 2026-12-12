/**
 * What the codec-vector suites share: the vectors file (src-shared/encodings/vectors.json), its
 * cases by kind, and the helpers that read and generate their inputs. The suites are
 * vectors.test.ts (the written cases and Node's TextDecoder) and vectors.generated-*.test.ts (the
 * generated CJK cases, by encoding)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ENCODINGS, encodingOf, isCjkKind, loadEncoding, replacedText } from './encodings';
import { cjkEncoder, decodeCjk, decodeCodePoints } from './cjk';

export interface Gen {
  prefix?: string;
  seq?: [number, number][][];
  sep?: string;
  codePoints?: [number, number][];
}
export interface DecodeCase {
  hex: string;
  text: string;
  bad: [number, number][];
  gen?: Gen;
  bytes?: number;
  sha256?: string;
  units?: number;
  unitsSha256?: string;
}
export interface EncodeCase {
  text: string;
  hex: string;
  unencodable?: string[] | number;
  gen?: Gen;
  sha256?: string;
  bytes?: number;
  unencodableSha256?: string;
  oneWay?: string[];
}
export interface VectorCase {
  encoding: string;
  name: string;
  decode?: DecodeCase;
  encode?: EncodeCase;
}

export const file = path.resolve(__dirname, '../../../../encodings/vectors.json');
export const vectors = JSON.parse(fs.readFileSync(file, 'utf8')) as { cases: VectorCase[] };
export const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
export const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
export const decodes = vectors.cases.filter(c => c.decode && !c.decode.gen);
export const encodes = vectors.cases.filter(c => c.encode && !c.encode.gen);
export const generated = vectors.cases.filter(c => c.decode?.gen || c.encode?.gen);
export const sha = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex');

/** A generated input: prefix, then every tuple of the positions' ranges (the first slowest), each then sep */
export function genBytes(g: Gen): Uint8Array {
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

export function genCodePoints(g: Gen): number[] {
  const out: number[] = [];
  for (const [lo, hi] of g.codePoints ?? []) for (let c = lo; c <= hi; c++) out.push(c);
  return out;
}

export function enc(id: string) {
  const e = encodingOf(id);
  if (!e) throw new Error(`no encoding ${id}`);
  return e;
}
export function part<T>(v: T | undefined): T {
  if (v === undefined) throw new Error('a case without its part');
  return v;
}

/** Loads the encodings a suite uses (all of the table when none are named) */
export function loadEncodings(ids: string[] = ENCODINGS.map(e => e.id)): void {
  beforeAll(async () => {
    for (const id of ids) await loadEncoding(id);
  });
}

type Case = (typeof generated)[number];
const cp = (c: Case) => c.name.endsWith('every code point');

/** The generated cases of each suite, about as slow as each other; the last takes any not named */
export const GENERATED_GROUPS: Record<string, ((c: Case) => boolean) | null> = {
  gb18030: c => c.encoding === 'gb18030' && cp(c),
  gb18030b: c => (c.encoding === 'gb18030' && !cp(c)) || c.encoding === 'big5',
  gbk: c => c.encoding === 'gbk',
  iso2022: c => c.encoding === 'iso-2022-jp',
  shiftjis: c => c.encoding === 'shift_jis',
  // euc-jp, euc-kr, and any encoding added later
  eucjp: null,
};

export function describeGenerated(group: keyof typeof GENERATED_GROUPS): void {
  const own = GENERATED_GROUPS[group];
  const named = Object.values(GENERATED_GROUPS).filter((f): f is (c: Case) => boolean => !!f);
  const mine = generated.filter(c => (own ? own(c) : !named.some(f => f(c))));
  loadEncodings([...new Set(mine.map(c => c.encoding))]);
  describe('the shared codec vectors', () => {
    it.each(mine.map(c => [`${c.encoding}: ${c.name}`, c] as const))(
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
}
