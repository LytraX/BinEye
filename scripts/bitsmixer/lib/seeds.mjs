// Seeds for an op's fuzz target, from its vectors: each small vector input, laid out as the
// target reads its bytes (src-shared/cpp/bitsmixer/tests/fuzz_op.cpp): one byte per parameter (even:
// its default), one byte for the cut (0: as the rope lies), then the input.
import fs from 'node:fs';
import path from 'node:path';
import { casesOf } from './generate.mjs';
import { literalBytes } from './ops.mjs';

function inputBytes(v) {
  if ('text' in v || 'hex' in v || 'base64' in v) return literalBytes(v);
  return null; // generated and file inputs are too large for seeds
}

export function generateSeedFiles(op, dir, maxLen) {
  fs.mkdirSync(dir, { recursive: true });
  const header = Buffer.alloc(op.spec.params.length + 1); // every parameter at its default
  const seen = new Set();
  let n = 0;
  for (const file of op.vectors) {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const c of casesOf(doc)) {
      const main = c.in?.[op.spec.inputs[0]?.id];
      const bytes = main && inputBytes(main);
      if (!bytes) continue;
      const seed = Buffer.concat([header, bytes]);
      if (seed.length > maxLen || seen.has(seed.toString('hex'))) continue;
      seen.add(seed.toString('hex'));
      fs.writeFileSync(path.join(dir, `seed-${n++}`), seed);
    }
  }
  return n;
}
