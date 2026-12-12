#!/usr/bin/env node
// Writes src-shared/ops/op.schema.json, examples.schema.json and chain.schema.json (the JSON
// Schemas editors use for op.json, an op's examples.json and a built-in chain's chain.json) from
// the zod schemas in src-shared/typescript/tools/bitsmixer/op-spec.ts and chain-spec.ts, the one
// source of each shape. op-spec.test.ts and chain-spec.test.ts fail when a committed file and its zod schema
// disagree: run this, then commit.
//
//   node scripts/bitsmixer/write-op-schema.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import { loadFormatIds, OPS_DIR, REPO } from './lib/ops.mjs';
import { importRepo } from './lib/ts-hooks.mjs';

const { examplesSchemaJson, opSchemaJson } = await importRepo(
  'src-shared/typescript/tools/bitsmixer/op-spec.ts'
);
const { chainSchemaJson } = await importRepo('src-shared/typescript/tools/bitsmixer/chain-spec.ts');

const schemas = [
  [path.join(OPS_DIR, 'op.schema.json'), opSchemaJson(loadFormatIds())],
  [path.join(OPS_DIR, 'examples.schema.json'), examplesSchemaJson()],
  [path.join(OPS_DIR, 'chain.schema.json'), chainSchemaJson()],
];
if (process.argv.includes('--check')) {
  // The content, not the layout (prettier owns that)
  let stale = 0;
  for (const [file, schema] of schemas) {
    const name = path.basename(file);
    const same =
      fs.existsSync(file) &&
      JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))) === JSON.stringify(schema);
    console.log(same ? `${name} matches its zod schema` : `${name} is out of date`);
    if (!same) stale++;
  }
  process.exit(stale ? 1 : 0);
}
// Laid out by the repo's prettier, so the format check passes
const prettier = await import('prettier');
for (const [file, schema] of schemas) {
  const options = (await prettier.resolveConfig(file)) ?? {};
  fs.writeFileSync(
    file,
    await prettier.format(JSON.stringify(schema), { ...options, filepath: file })
  );
  console.log(`wrote ${path.relative(REPO, file)}`);
}
