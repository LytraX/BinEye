// The generated inputs of the test vectors ({ "generate": { pattern, size, seed } }), the same
// bytes as the engine's test runner makes (src-shared/cpp/bitsmixer/tests/vectors.cpp, generate()).
//
// Patterns:
//   random   xorshift64* bytes from the seed
//   counter  byte i is i mod 256
//   repeat   `text` (ASCII) repeated to the size (task 146: the million "a"s)
//   xxhsanity  xxHash's sanity buffer (task 149): byte i is the top byte of PRIME32 * PRIME64^i
//   base64   the standard, padded Base64 of `random` (size and seed are the random bytes'), with a
//            line break every `lineLength` characters (0: none)
//   hex      the lower-case hex of `random`, with line breaks as base64's
//   words    text-like bytes (task 140): words of a fixed list, picked by `random`'s bytes two at a
//            time (the word, and a line break when the second is under 20)
// `set` (task 134): [offset, byte] pairs written over the made bytes (a planted difference)
const MASK = (1n << 64n) - 1n;
const WORDS =
  'the of and to in is was that for on with as by at from it an be this are or which have not had one were all but they their has been more when there can compress decompress stream block window frame member header check deflate data file bytes text value sheet node wire output input entropy strings offset chunk piece run slice'.split(
    ' '
  );

export function random(size, seed) {
  const out = Buffer.alloc(size);
  let x = (BigInt(seed) * 0x9e3779b97f4a7c15n + 1n) & MASK;
  for (let i = 0; i < size; i += 8) {
    x ^= x >> 12n;
    x ^= (x << 25n) & MASK;
    x ^= x >> 27n;
    let v = (x * 0x2545f4914f6cdd1dn) & MASK;
    for (let k = 0; k < 8 && i + k < size; k++) {
      out[i + k] = Number(v & 0xffn);
      v >>= 8n;
    }
  }
  return out;
}

/**
 * A vectors file's cases with its `series` expanded (task 149): one generated input at every length
 * from `from`, an expected hex digest each (vectors.cpp's expandSeries)
 */
export function casesOf(doc) {
  const out = [...(doc.cases ?? [])];
  for (const s of doc.series ?? []) {
    s.hex.forEach((hex, k) => {
      const size = (s.from ?? 0) + k;
      out.push({
        name: `${s.name}, ${size} bytes`,
        params: s.params ?? {},
        in: { [s.in ?? 'in']: { generate: { ...s.generate, size } } },
        out: { [s.out ?? 'out']: { hex } },
      });
    });
  }
  return out;
}

export function generate({ set, ...g }) {
  const out = made(g);
  for (const [offset, byte] of set ?? []) {
    if (offset >= out.length) throw new Error('set: past the end of the value');
    out[offset] = byte;
  }
  return out;
}

function made({ pattern, size, seed = 0, lineLength = 0, text = '' }) {
  if (pattern === 'random') return random(size, seed);
  if (pattern === 'repeat') {
    const unit = Buffer.from(text, 'latin1');
    return Buffer.from(Array.from({ length: size }, (_, i) => unit[i % unit.length]));
  }
  if (pattern === 'xxhsanity') {
    const out = Buffer.alloc(size);
    let g = 2654435761n;
    for (let i = 0; i < size; i++) {
      out[i] = Number(g >> 56n);
      g = (g * 11400714785074694797n) & MASK;
    }
    return out;
  }
  if (pattern === 'counter') return Buffer.from(Array.from({ length: size }, (_, i) => i & 0xff));
  if (pattern === 'base64') {
    const text = random(size, seed).toString('base64');
    if (!lineLength) return Buffer.from(text, 'latin1');
    const lines = [];
    for (let i = 0; i < text.length; i += lineLength) lines.push(text.slice(i, i + lineLength));
    return Buffer.from(lines.join('\n'), 'latin1');
  }
  if (pattern === 'hex') {
    const text = random(size, seed).toString('hex');
    if (!lineLength) return Buffer.from(text, 'latin1');
    const lines = [];
    for (let i = 0; i < text.length; i += lineLength) lines.push(text.slice(i, i + lineLength));
    return Buffer.from(lines.join('\n'), 'latin1');
  }
  if (pattern === 'words') {
    if (!size) return Buffer.alloc(0);
    const r = random(size, seed);
    const parts = [];
    let n = 0;
    for (let i = 0; n < size; i += 2) {
      const w = WORDS[r[i % r.length] % WORDS.length] + (r[(i + 1) % r.length] < 20 ? '\n' : ' ');
      parts.push(w);
      n += w.length;
    }
    return Buffer.from(parts.join('').slice(0, size), 'latin1');
  }
  throw new Error(`unknown pattern ${pattern}`);
}
