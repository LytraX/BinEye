#!/usr/bin/env node
// Writes src-shared/ops/op.schema.json (the JSON Schema editors use for op.json) from the zod schema
// in src-shared/typescript/tools/bitsmixer/op-spec.ts, the one source of the spec's shape.
// op-spec.test.ts fails when the committed file and the zod schema disagree: run this, then commit.
//
//   node scripts/bitsmixer/write-op-schema.mjs [--check]
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadFormatIds, OPS_DIR, REPO } from './lib/ops.mjs';

// op-spec.ts imports Words' int-value.ts as the bundlers resolve it, without its
// extension; Node needs one: a relative import from a .ts file with none is that file's .ts
registerHooks({
  resolve(specifier, context, next) {
    if (
      /^\.\.?\//.test(specifier) &&
      !path.extname(specifier) &&
      context.parentURL?.endsWith('.ts')
    ) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

const { opSchemaJson } = await import(
  pathToFileURL(path.join(REPO, 'src-shared/typescript/tools/bitsmixer/op-spec.ts')).href
);

const file = path.join(OPS_DIR, 'op.schema.json');
const schema = opSchemaJson(loadFormatIds());
if (process.argv.includes('--check')) {
  // The content, not the layout (prettier owns that)
  const same =
    fs.existsSync(file) &&
    JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))) === JSON.stringify(schema);
  console.log(same ? 'op.schema.json matches op-spec.ts' : 'op.schema.json is out of date');
  process.exit(same ? 0 : 1);
}
// Laid out by the repo's prettier, so the format check passes
const prettier = await import('prettier');
const options = (await prettier.resolveConfig(file)) ?? {};
fs.writeFileSync(
  file,
  await prettier.format(JSON.stringify(schema), { ...options, filepath: file })
);
console.log(`wrote ${path.relative(REPO, file)}`);
