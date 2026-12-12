#!/usr/bin/env node
// The expected values of the graph scenarios (src-shared/ops/graphs/*.json), computed outside the
// engine: Node's own Base64 and AES, and the lazy patterns of the test runner's GeneratedSource
// (src-shared/cpp/bitsmixer/tests/graph_json.cpp). It prints what each scenario expects; the
// scenarios hold the results, and this script is how they were made.
//
//   node scripts/bitsmixer/graph-oracle.mjs
import crypto from 'node:crypto';
import { generate } from './lib/generate.mjs';

const MASK = (1n << 64n) - 1n;

function splitmix64(x) {
  let z = (x + 0x9e3779b97f4a7c15n) & MASK;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK;
  return z ^ (z >> 31n);
}

/** Bytes [offset, offset + n) of a lazy pattern: counter, mix or base64 */
export function lazy(pattern, seed, offset, n) {
  const out = Buffer.alloc(n);
  const mixByte = i =>
    Number((splitmix64(BigInt(seed) + BigInt(Math.floor(i / 8))) >> BigInt(8 * (i % 8))) & 0xffn);
  if (pattern === 'counter') {
    for (let k = 0; k < n; k++) out[k] = (offset + k) & 0xff;
  } else if (pattern === 'mix') {
    for (let k = 0; k < n; k++) out[k] = mixByte(offset + k);
  } else if (pattern === 'base64') {
    const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    for (let k = 0; k < n; k++) {
      const p = offset + k;
      const g = Math.floor(p / 4);
      const v = (mixByte(g * 3) << 16) | (mixByte(g * 3 + 1) << 8) | mixByte(g * 3 + 2);
      out[k] = a.charCodeAt((v >> (18 - 6 * (p % 4))) & 63);
    }
  } else throw new Error(`unknown pattern ${pattern}`);
  return out;
}

/** AES-CBC decryption without padding, from the block holding `offset` (the block before is the IV) */
function aesWindow(key, iv, cipherAt, offset, n) {
  const first = Math.floor(offset / 16) * 16;
  const last = Math.ceil((offset + n) / 16) * 16;
  const prev = first === 0 ? iv : cipherAt(first - 16, 16);
  const d = crypto.createDecipheriv(`aes-${key.length * 8}-cbc`, key, prev).setAutoPadding(false);
  const plain = Buffer.concat([d.update(cipherAt(first, last - first)), d.final()]);
  return plain.subarray(offset - first, offset - first + n);
}

const hex = b => Buffer.from(b).toString('hex');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const rev = b => Buffer.from(b).reverse();
const out = {};

// NIST SP 800-38A F.2.1/F.2.2: CBC-AES128
const nistKey = Buffer.from('2b7e151628aed2a6abf7158809cf4f3c', 'hex');
const nistIv = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
const nistPlain = Buffer.from(
  '6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e5130c81c46a35ce411e5fbc1191a0a52eff69f2445df4f9b17ad2b417be66c3710',
  'hex'
);
const nistCipher = Buffer.from(
  '7649abac8119b246cee98e9b12e9197d5086cb9b507219ee95db113a917678b273bed6b8e3c1743b7116e69e222295163ff1caa1681fac09120eca307586e1a7',
  'hex'
);
// Node's AES gives the published plaintext, padding off
const nistDecrypt = crypto.createDecipheriv('aes-128-cbc', nistKey, nistIv).setAutoPadding(false);
const decrypted = Buffer.concat([nistDecrypt.update(nistCipher), nistDecrypt.final()]);
if (!decrypted.equals(nistPlain)) throw new Error("Node's AES-CBC disagrees with SP 800-38A F.2.2");
out.chain = {
  input: nistCipher.toString('base64'),
  preview16: hex(nistPlain.subarray(0, 16)),
  reversed: hex(rev(nistPlain)),
};

// Bypass: two blocks of the NIST ciphertext
const two = nistCipher.subarray(0, 32);
out.bypass = {
  input: two.toString('base64'),
  decoded: hex(two),
  reversedDecoded: hex(rev(two)),
  reversedPlain: hex(rev(nistPlain.subarray(0, 32))),
};

// Fan-out: Base64 of 3000 random bytes (seed 3), with line breaks
const fan = generate({ pattern: 'random', size: 3000, seed: 3 });
const unit3 = Buffer.alloc(fan.length);
for (let u = 0; u < fan.length / 3; u++)
  fan.copy(unit3, u * 3, fan.length - (u + 1) * 3, fan.length - u * 3);
out.fanout = { reversed: sha(rev(fan)), reversedUnit3: sha(unit3) };

// Limits: Base64 of 30000 random bytes (seed 5)
const lim = generate({ pattern: 'random', size: 30000, seed: 5 });
out.limits = { first1000: sha(lim.subarray(0, 1000)), all: sha(lim), reversed: sha(rev(lim)) };

// A wired key: the NIST key and another one
const otherKey = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
const d2 = crypto.createDecipheriv('aes-128-cbc', otherKey, nistIv).setAutoPadding(false);
out.wired = {
  plain: hex(nistPlain),
  otherKeyPlain: hex(Buffer.concat([d2.update(nistCipher), d2.final()])),
};

// Seek: 2 GiB of "counter" reversed, and 2 GiB of "mix" decrypted, windows at 1 GiB
const G2 = 2 ** 31;
const G1 = 2 ** 30;
const revCounter = Buffer.alloc(64);
for (let k = 0; k < 64; k++) revCounter[k] = (G2 - 1 - (G1 + k)) & 0xff;
const seekKey = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
const seekIv = Buffer.alloc(16);
const mixAt = (o, n) => lazy('mix', 9, o, n);
out.seek = {
  reverseAt1G: hex(revCounter),
  aesAt1Gplus5: hex(aesWindow(seekKey, seekIv, mixAt, G1 + 5, 64)),
  aesFirst64: hex(aesWindow(seekKey, seekIv, mixAt, 0, 64)),
};

// Cancel: 1 GiB of "mix" decrypted, the first 64 bytes after the cancel
out.cancel = {
  aesFirst64: hex(aesWindow(seekKey, seekIv, (o, n) => lazy('mix', 11, o, n), 0, 64)),
};

// The AEADs' held output (aead-hold.json): 3 MiB of "mix" (seed 21) encrypted with
// AES-128-GCM and ChaCha20-Poly1305 by Node; the engine decrypts each, its tag wired from its
// encryption; then a CTR window at 32 MiB of 64 MiB, computed alone
{
  const M3 = 3 * 1024 * 1024;
  const plain = lazy('mix', 21, 0, M3);
  const key16 = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
  const key32 = Buffer.concat([key16, key16]);
  const nonce = Buffer.from('a0a1a2a3a4a5a6a7a8a9aaab', 'hex');
  const g = crypto.createCipheriv('aes-128-gcm', key16, nonce);
  const gct = Buffer.concat([g.update(plain), g.final()]);
  const c = crypto.createCipheriv('chacha20-poly1305', key32, nonce, { authTagLength: 16 });
  const cct = Buffer.concat([c.update(plain), c.final()]);
  const ctrIv = Buffer.from('f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff', 'hex');
  out.aeadHold = {
    plainFirst64: hex(plain.subarray(0, 64)),
    plainSha256: sha(plain),
    gcmCipherSha256: sha(gct),
    gcmTag: hex(g.getAuthTag()),
    chachaCipherSha256: sha(cct),
    chachaTag: hex(c.getAuthTag()),
    // 64 MiB of the same pattern, a window at 32 MiB + 7: from its block's counter (the IV plus the
    // block's index, a 128-bit big-endian number)
    ctrAt32M: (() => {
      const at = 32 * 1024 * 1024 + 7;
      const first = Math.floor(at / 16) * 16;
      let ctr = BigInt('0x' + ctrIv.toString('hex')) + BigInt(first / 16);
      ctr &= (1n << 128n) - 1n;
      const iv = Buffer.from(ctr.toString(16).padStart(32, '0'), 'hex');
      const w = crypto.createCipheriv('aes-128-ctr', key16, iv);
      const ct = w.update(lazy('mix', 21, first, at - first + 64));
      return hex(ct.subarray(at - first));
    })(),
  };
}

// Chains (graphs/chain-*.json): Node's Base64, hex, XOR and Reverse over small inputs
{
  const b64 = b => Buffer.from(b).toString('base64');
  const text = b => Buffer.from(b).toString('latin1');
  const xor = (b, k) => Buffer.from(Buffer.from(b).map((x, i) => x ^ k[i % k.length]));
  const ab = Buffer.from('AB');
  const abc = Buffer.from('abc');
  out.chains = {
    // Hex encode outside, then Base64 encode and Hex encode inside, and Reverse after it
    inline: {
      hello: hex(b64(hex('hello'))),
      helloBase64: b64(hex('hello')),
      reversed: text(rev(hex(b64(hex('hello'))))),
      world: hex(b64(hex('world'))),
    },
    // Base64 encode, then Reverse
    shared: { hello: text(rev(b64('hello'))), world: text(rev(b64('world'))) },
    // Reverse inside Hex inside Base64
    nested: { mid: hex(rev(abc)), outer: b64(hex(rev(abc))), inner: text(rev(abc)) },
    // XOR of the input and of its Reverse, by one promoted key
    params: Object.fromEntries(
      [['20'], ['01'], ['0303'], ['21']].map(([k]) => {
        const key = Buffer.from(k, 'hex');
        return [k, { o1: hex(xor(ab, key)), o2: hex(xor(rev(ab), key)) }];
      })
    ),
    default: { hello: b64('hello'), bye: b64('bye') },
    editInside: { v1: b64('hello'), v2: b64(rev(Buffer.from('hello'))), hex: hex('hello') },
    errors: {
      decoded: text(rev(Buffer.from('aGVsbG8=', 'base64'))),
      base64: b64('hello'),
      hexCut6: hex('hello').slice(0, 6),
      cut4: b64('hello').slice(0, 4),
      hexCut4: hex('hello').slice(0, 4),
    },
  };
  // Per item, Repeat and Bypass on a chain (graphs/chain-per-item.json, chain-repeat.json,
  // chain-bypass.json): each item through the whole chain, by the same definitions
  const b64rev = x => text(rev(b64(x)));
  const items = ['a', 'bc', 'def'];
  const keys = ['01', '02', '03'].map(k => Buffer.from(k, 'hex'));
  const lines = ['a,b', 'c,d,e'];
  const layers = (s, n) => {
    let v = Buffer.from(s);
    for (let i = 0; i < n; ++i) v = Buffer.from(b64(v));
    return text(v);
  };
  out.chains.perItem = {
    b64rev: items.map(b64rev),
    hex: items.map(x => hex(b64rev(x))),
    paired: items.map((x, i) => hex(xor(Buffer.from(x), keys[i]))),
    single: items.map(x => hex(xor(Buffer.from(x), Buffer.from('20', 'hex')))),
    splitJoin: lines.map(l => l.split(',').join('-')),
    nested: lines.map(l => l.split(',').map(b64rev).join('+')),
    inlined: items.map(x => hex(b64rev(x))),
    probe: { b64Item2: b64('bc'), revItem3: b64rev('def'), nestedFirst: b64('c') },
    changed: ['a', 'bc', 'XYZ'].map(b64rev),
    noReverse: ['a', 'bc', 'XYZ'].map(b64),
  };
  out.chains.repeat = {
    // Base64 decode until it fails, over 3 layers of "hello"
    layered: layers('hello', 3),
    decoded: 'hello',
    pass2: layers('hello', 1),
    // Reverse then Hex encode, 2 passes
    count2: hex(rev(hex(rev(Buffer.from('ab'))))),
    perItem: ['hi', 'yo'].map(w => layers(w, 2)),
    // A lenient decode over 2 layers of "test": "test" itself decodes to bytes that aren't text
    textRule: {
      input: layers('test', 2),
      out: 'test',
      overDecoded: hex(Buffer.from('test', 'base64')),
    },
    // Base64 encode of "ab", 50 passes asked, the size limit at 100 bytes
    sizes: (() => {
      const all = [];
      let v = Buffer.from('ab');
      for (let i = 0; i < 12; ++i) {
        v = Buffer.from(b64(v));
        all.push(v.length);
      }
      const last = all.findIndex(n => n > 100);
      return { lastUnder: last, value: layers('ab', last) };
    })(),
  };
}

// A list has a 64-byte trailer. Different strides need 16-byte index entries.
{
  const indexed = ['a', 'bb', 'c', 'dd', 'e', 'ff'];
  const packed = indexed.map(() => ({ text: 'x' }));
  const budget = 90;
  const indexedBytes = 64 + indexed.reduce((n, item) => n + item.length + 16, 0);
  if (indexedBytes <= budget || 64 + packed.length > budget)
    throw new Error('the indexed and packed lists must straddle the budget');
  const itemCount = 10000;
  const sample = lazy('counter', 0, 0, 4);
  const bytesPerItem = Buffer.from(sample.toString('base64')).length;
  const firstOver = Math.floor((84 - 64) / bytesPerItem) + 1;
  const changed = Buffer.from('wxyz');
  const unit2 = Buffer.concat([changed.subarray(2), changed.subarray(0, 2)]);
  const passes = Array.from({ length: 3 }).reduce(value => rev(value), Buffer.from('abcd'));
  const pairFirstPass = Buffer.concat([Buffer.from('abcd'), Buffer.from('efgh')]);
  const pairSecondPass = Buffer.concat([pairFirstPass, Buffer.from('efgh')]);
  const liftedDone =
    indexed.findIndex((_, i) => {
      const prefix = indexed.slice(0, i + 1);
      const overhead = prefix.every(item => item.length === prefix[0].length)
        ? 0
        : prefix.length * 16;
      return 64 + overhead + prefix.reduce((n, item) => n + item.length, 0) > budget;
    }) + 1;
  if (pairFirstPass.length > 10 || pairSecondPass.length <= 10)
    throw new Error('the nested Repeat pair must cross its budget on the second pass');
  out.chainGroupLimits = {
    packed,
    constant: 'abcd',
    reversed: rev(Buffer.from('abcd')).toString(),
    changed: changed.toString(),
    changedReversed: rev(changed).toString(),
    unit2: unit2.toString(),
    early: { items: itemCount, done: firstOver },
    nestedThirdPass: passes.toString(),
    nestedPairFirstPass: pairFirstPass.toString(),
    liftedDone,
  };
}

console.log(JSON.stringify(out, null, 2));
