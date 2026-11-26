/**
 * @jest-environment node
 *
 * The custom alphabet's rule (alphabet.ts), the engine's too (core/alphabet.h); and the encoders'
 * specs after task 118: their version-1 parameters (an old sheet's) are still valid, and mean what
 * they meant (paramsVersion 2 adds values and a parameter with a default: its migration is none).
 */
import fs from 'node:fs';
import path from 'node:path';
import { NAMED_ALPHABETS, alphabetName, alphabetProblem, namedAlphabet } from './alphabet';
import type { OpSpec } from './op-spec';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

describe('a custom alphabet', () => {
  const rule = { size: 64, exclude: '=' };
  it('takes the right number of printable ASCII characters, each once', () => {
    expect(alphabetProblem(B64, rule)).toBeNull();
  });
  it('names what is wrong, as the op does', () => {
    expect(alphabetProblem(B64.slice(1), rule)).toEqual({
      error: 'alphabetLength',
      values: { length: '63', size: '64' },
    });
    expect(alphabetProblem(B64.slice(0, 63) + 'A', rule)).toEqual({
      error: 'alphabetRepeat',
      values: { char: 'A' },
    });
    expect(alphabetProblem(B64.slice(0, 63) + '=', rule)).toEqual({
      error: 'alphabetPad',
      values: { char: '=' },
    });
    expect(alphabetProblem(B64.slice(0, 63) + ' ', rule)).toEqual({
      error: 'alphabetAscii',
      values: { char: 'U+0020' },
    });
    expect(alphabetProblem(B64.slice(0, 63) + 'é', rule)).toEqual({
      error: 'alphabetAscii',
      values: { char: 'é' },
    });
  });
});

describe("the encoders' version 2", () => {
  const OPS = path.resolve(__dirname, '../../../ops/encode');
  const spec = (d: string) =>
    JSON.parse(fs.readFileSync(path.join(OPS, d, 'op.json'), 'utf8')) as OpSpec;
  const old: Record<string, Record<string, unknown>[]> = {
    'base64-encode': [
      { alphabet: 'standard', padding: true },
      { alphabet: 'url', padding: false },
    ],
    'base64-decode': [
      { alphabet: 'standard', strict: false, ignore: 'whitespace' },
      { alphabet: 'url' },
    ],
    'base32-encode': [{ alphabet: 'standard', padding: true }, { alphabet: 'hex' }],
    'base32-decode': [{ alphabet: 'hex', strict: true }],
    'base58-encode': [{}],
    'base58-decode': [{}],
  };

  it.each(Object.keys(old))('%s: version 2, and an old sheet’s parameters are still valid', d => {
    const s = spec(d);
    expect(s.version).toBe(2);
    expect(s.paramsVersion).toBe(2);
    for (const params of old[d]) {
      for (const [k, v] of Object.entries(params)) {
        const p = s.params.find(q => q.id === k);
        expect(p).toBeDefined();
        if (p?.type === 'enum') expect(p.values).toContain(v);
      }
    }
    // An old sheet has no `custom`: its default, used only with the Custom alphabet
    const custom = s.params.find(q => q.id === 'custom');
    expect(custom?.visibleWhen).toEqual({ param: 'alphabet', equals: 'custom' });
    // Base58's old sheets have no alphabet at all: its default is Bitcoin's, as before
    if (d.startsWith('base58')) {
      expect(s.params.find(q => q.id === 'alphabet')?.default).toBe('bitcoin');
    }
    expect(
      custom?.alphabet &&
        alphabetProblem(typeof custom.default === 'string' ? custom.default : '', custom.alphabet)
    ).toBeNull();
  });
});

// The page's table of the standard alphabets (picking Custom starts from the one chosen: task 118
// fix 1) is the engine's: read from core/alphabet.h, by the constant each op maps its value to
describe('the standard alphabets', () => {
  const header = fs.readFileSync(
    path.resolve(__dirname, '../../../cpp/bineye/core/alphabet.h'),
    'utf8'
  );
  const engine = new Map<string, string>();
  for (const m of header.matchAll(/constexpr const char\* (\w+) =\s*"([^"]*)";/g)) {
    engine.set(m[1], m[2]);
  }
  const CONSTANTS: Record<number, Record<string, string>> = {
    64: { standard: 'kBase64', url: 'kBase64Url', imap: 'kBase64Imap', crypt: 'kBase64Crypt' },
    32: {
      standard: 'kBase32',
      hex: 'kBase32Hex',
      crockford: 'kBase32Crockford',
      zbase32: 'kBase32Z',
      geohash: 'kBase32Geohash',
    },
    58: { bitcoin: 'kBase58Bitcoin', ripple: 'kBase58Ripple', flickr: 'kBase58Flickr' },
  };

  it.each([64, 32, 58])('size %i: the engine’s letters, each a valid alphabet', size => {
    expect(Object.keys(NAMED_ALPHABETS[size]).sort()).toEqual(Object.keys(CONSTANTS[size]).sort());
    for (const [name, constant] of Object.entries(CONSTANTS[size])) {
      expect(namedAlphabet(size, name)).toBe(engine.get(constant));
      expect(alphabetProblem(namedAlphabet(size, name) ?? '', { size })).toBeNull();
      expect(alphabetName(size, engine.get(constant) ?? '')).toBe(name);
    }
  });

  it('every op’s choice has letters for each value but Custom', () => {
    const OPS = path.resolve(__dirname, '../../../ops/encode');
    for (const d of fs.readdirSync(OPS)) {
      const file = path.join(OPS, d, 'op.json');
      if (!fs.existsSync(file)) continue;
      const s = JSON.parse(fs.readFileSync(file, 'utf8')) as OpSpec;
      const custom = s.params.find(p => p.alphabet);
      if (!custom?.alphabet) continue;
      const choice = s.params.find(p => p.id === custom.visibleWhen?.param);
      for (const v of choice?.values ?? []) {
        if (v === 'custom') continue;
        expect([d, v, namedAlphabet(custom.alphabet.size, v)?.length]).toEqual([
          d,
          v,
          custom.alphabet.size,
        ]);
      }
    }
  });
});
