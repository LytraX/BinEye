// Seeds for an op's fuzz target, from its vectors: each small vector input, laid out as the
// target reads its bytes (src-shared/cpp/bitsmixer/tests/fuzz_op.cpp): one byte per parameter (even:
// its default), one byte for the cut (0: as the rope lies), then the input. An op without inputs has
// its JSON parameter in the input's place: its byte odd, one byte more, then the text.
import fs from 'node:fs';
import path from 'node:path';
import { casesOf } from './generate.mjs';
import { literalBytes } from './ops.mjs';

/** A vector input's bytes, `dir` being its JSON's folder, or null: generated ones are too large for seeds */
export function inputBytes(v, dir) {
  if ('text' in v || 'hex' in v || 'base64' in v) return literalBytes(v);
  if ('file' in v && !v.uudecode) return fs.readFileSync(path.join(dir, v.file));
  return null;
}

export function generateSeedFiles(op, dir, maxLen) {
  fs.mkdirSync(dir, { recursive: true });
  const header = Buffer.alloc(op.spec.params.length + 1); // every parameter at its default
  const json = op.spec.inputs.length
    ? -1
    : op.spec.params.findIndex(p => p.type === 'text' && p.canonical === 'json');
  if (json >= 0) header[json] = 1;
  const head = json >= 0 ? header.subarray(0, json + 2) : header;
  const seen = new Set();
  let n = 0;
  for (const file of op.vectors) {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const c of casesOf(doc)) {
      const main = c.in?.[op.spec.inputs[0]?.id];
      const text = json >= 0 ? c.params?.[op.spec.params[json].id] : undefined;
      const bytes =
        typeof text === 'string' ? Buffer.from(text) : main && inputBytes(main, path.dirname(file));
      if (!bytes) continue;
      const seed = Buffer.concat([head, bytes]);
      if (seed.length > maxLen || seen.has(seed.toString('hex'))) continue;
      seen.add(seed.toString('hex'));
      fs.writeFileSync(path.join(dir, `seed-${n++}`), seed);
    }
  }
  return n;
}
