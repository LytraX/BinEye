#!/usr/bin/env node
// The expected outputs of the test fixture's chain vectors (src-shared/ops-fixtures/chains),
// computed outside the engine and the projection, with Node's Buffer and crypto alone:
//
//   node scripts/bitsmixer/chain-fixture-oracle.mjs
//
// Each chain's computation is written here from its definition, by hand:
// - reverse-hex: the bytes reversed, as upper-case hex;
// - xor-reverse-hex: XOR with the key (5a, or the promoted p1) repeated from the start, then
//   reverse-hex of that (o1), and the XOR's bytes (o2);
// - conversion: the text as UTF-16LE (the converter chip), from its third byte (Slice from the
//   Number input's 2), Reverse bypassed, upper-case hex twice (Hex encode repeated) (o1); the List
//   input's second line (the Tree pin [1]) (o2); whether the text's UTF-8 size is over 2 (the
//   Check) (o3);
// - limited: reverse-hex, and limitInput past 4 bytes (the instance's maxInput).
//
// It checks every case's `out` (or `error`) against what it computes, and exits 1 on a difference.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { generate } from './lib/generate.mjs';
import { REPO } from './lib/ops.mjs';

const ROOT = path.join(REPO, 'src-shared/ops-fixtures/chains/encode');
const hexUpper = b => Buffer.from(b).toString('hex').toUpperCase();
const reverseHex = b => Buffer.from(hexUpper(Buffer.from(b).reverse()), 'latin1');
const xor = (b, key) => Buffer.from(b.map((x, i) => x ^ key[i % key.length]));

/** A vectors value as bytes ({ text }, { hex }, { generate }) */
function bytesOf(v) {
  if ('text' in v) return Buffer.from(v.text, 'utf8');
  if ('hex' in v) return Buffer.from(v.hex, 'hex');
  if ('generate' in v) return Buffer.from(generate(v.generate));
  throw new Error(`a value this oracle doesn't read: ${JSON.stringify(v)}`);
}

const CHAINS = {
  'fixture-reverse-hex': ({ i1 }) => ({ o1: reverseHex(i1) }),
  'fixture-xor-reverse-hex': ({ i1 }, params) => {
    const masked = xor(i1, params.p1 ? bytesOf(params.p1) : Buffer.from([0x5a]));
    return { o1: reverseHex(masked), o2: masked };
  },
  'fixture-conversion': ({ i1 }) => {
    const text = i1.toString('utf8');
    const sliced = Buffer.from(text, 'utf16le').subarray(2);
    const once = Buffer.from(hexUpper(sliced), 'latin1');
    return {
      o1: Buffer.from(hexUpper(once), 'latin1'),
      o2: Buffer.from('first\nsecond\nthird'.split('\n')[1], 'utf8'),
      o3: Buffer.from([i1.length > 2 ? 1 : 0]),
    };
  },
  'fixture-limited': ({ i1 }) =>
    i1.length > 4
      ? {
          error: { key: 'engine.errors.limitInput', values: { size: String(i1.length), max: '4' } },
        }
      : { o1: reverseHex(i1) },
};

/** The expected value as the vectors file writes it, against what was computed */
function same(want, got) {
  if ('sha256' in want)
    return crypto.createHash('sha256').update(got).digest('hex') === want.sha256;
  return bytesOf(want).equals(got);
}

let checked = 0;
let different = 0;
for (const [folder, compute] of Object.entries(CHAINS)) {
  const file = path.join(ROOT, folder, 'vectors', 'made.json');
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const c of doc.cases) {
    checked++;
    const ins = Object.fromEntries(Object.entries(c.in).map(([port, v]) => [port, bytesOf(v)]));
    const got = compute(ins, c.params ?? {});
    let ok;
    if (c.error) ok = JSON.stringify(got.error) === JSON.stringify(c.error);
    else ok = !got.error && Object.entries(c.out).every(([port, want]) => same(want, got[port]));
    if (!ok) {
      different++;
      console.log(`${folder} / ${c.name}: DIFFERENT`);
    }
  }
}
console.log(`chain-fixture-oracle.mjs: ${checked} cases checked, ${different} different`);
process.exit(different ? 1 : 0);
