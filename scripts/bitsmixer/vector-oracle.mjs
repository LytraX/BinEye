#!/usr/bin/env node
// The expected SHA-256 of the generated vectors' outputs, computed outside the engine (Node's own
// crypto and Buffer), so a large case's expectation never comes from the code it tests:
//
//   node scripts/bitsmixer/vector-oracle.mjs
//
// Each line names the vector it's for; the hash is copied into that vector's "out".
import crypto from 'node:crypto';
import { generate } from './lib/generate.mjs';

const sha = b => crypto.createHash('sha256').update(b).digest('hex');

// encode/base64-decode/vectors/made.json: the Base64 text of random bytes decodes to those bytes
const raw = generate({ pattern: 'random', size: 3145731, seed: 7 });
const text = generate({ pattern: 'base64', size: 3145731, seed: 7, lineLength: 76 });
if (!Buffer.from(text.toString('latin1'), 'base64').equals(raw)) throw new Error('base64 oracle');
console.log(`base64-decode, 3 MiB in 76-character lines: ${sha(raw)}`);

// cipher/aes-cbc-decrypt/vectors/made.json: AES-128-CBC without padding, F.2's key and IV
const ct = generate({ pattern: 'random', size: 3145760, seed: 11 });
const d = crypto.createDecipheriv(
  'aes-128-cbc',
  Buffer.from('2b7e151628aed2a6abf7158809cf4f3c', 'hex'),
  Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex')
);
d.setAutoPadding(false);
console.log(
  `aes-cbc-decrypt, 3 MiB of random ciphertext: ${sha(Buffer.concat([d.update(ct), d.final()]))}`
);

// bytes/reverse/vectors/made.json
const r = generate({ pattern: 'random', size: 25165829, seed: 3 });
console.log(`reverse, 24 MiB: ${sha(Buffer.from(r).reverse())}`);
const r4 = generate({ pattern: 'random', size: 8388612, seed: 5 });
const out = Buffer.alloc(r4.length);
const unit = 4;
const n = r4.length / unit;
for (let i = 0; i < n; i++) r4.copy(out, i * unit, (n - 1 - i) * unit, (n - i) * unit);
console.log(`reverse, 8 MiB in units of 4: ${sha(out)}`);
