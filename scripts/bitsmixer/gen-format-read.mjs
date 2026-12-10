#!/usr/bin/env node
// Writes what Read format's op.json and texts.en.json hold of the format descriptions
// (src-shared/formats/*.bmf; ENGINE.md, "Read format"): its Format parameter's values and their
// titles, the descriptions in its cache key (`formats`) and the formats the badge's *Read with…*
// offers it for (`reads`). Generated, never typed by hand: run it after adding a description or
// changing one's title. gen-op-table.mjs (every engine build) and a Jest test refuse a stale copy.
//
//   node scripts/bitsmixer/gen-format-read.mjs [--check]
//
// --check: exit 1 when the files aren't what this writes, and say so.
import fs from 'node:fs';
import path from 'node:path';
import prettier from 'prettier';
import { formatReadParts, FORMAT_READ_DIR, FORMAT_READ_ID } from './lib/formats.mjs';
import { findOpDirs } from './lib/ops.mjs';
import { formatReadStale } from './lib/format-read.mjs';

const check = process.argv.includes('--check');
const opFile = path.join(FORMAT_READ_DIR, 'op.json');
const textsFile = path.join(FORMAT_READ_DIR, 'texts.en.json');

const owned = new Set();
for (const dir of findOpDirs()) {
  const spec = JSON.parse(fs.readFileSync(path.join(dir, 'op.json'), 'utf8'));
  if (spec.id !== FORMAT_READ_ID) for (const id of spec.formats ?? []) owned.add(id);
}
const parts = formatReadParts(owned);
const spec = JSON.parse(fs.readFileSync(opFile, 'utf8'));
const texts = JSON.parse(fs.readFileSync(textsFile, 'utf8'));

if (check) {
  const why = formatReadStale(spec, texts, parts);
  if (why) {
    console.error(`gen-format-read: ${why}; run node scripts/bitsmixer/gen-format-read.mjs`);
    process.exit(1);
  }
  console.log('gen-format-read: up to date');
  process.exit(0);
}

const param = spec.params.find(p => p.id === 'format');
param.values = parts.values;
param.default = 'detected';
spec.formats = parts.formats;
spec.reads = parts.reads;
const values = texts.params.format.values ?? {};
texts.params.format.values = { detected: values.detected ?? 'Detected', ...parts.titles };

for (const [file, json] of [
  [opFile, spec],
  [textsFile, texts],
]) {
  const options = (await prettier.resolveConfig(file)) ?? {};
  const text = await prettier.format(JSON.stringify(json, null, 2), {
    ...options,
    filepath: file,
  });
  if (fs.readFileSync(file, 'utf8') !== text) {
    fs.writeFileSync(file, text);
    console.log(`wrote ${path.relative(process.cwd(), file)}`);
  }
}
