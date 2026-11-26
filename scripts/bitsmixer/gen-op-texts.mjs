#!/usr/bin/env node
// Generates the TypeScript module of every op's texts into the build output (never committed):
//
//   node scripts/bitsmixer/gen-op-texts.mjs --out <file.ts>
//
// The logic is src-shared/typescript/tools/bitsmixer/op-texts.ts (Node runs it with its type stripping),
// tested by op-texts.test.ts. Wiring the module into src-app/i18n waits for the UI.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEngineTexts, loadOps, REPO, writeIfChanged } from './lib/ops.mjs';

const { buildOpTexts, renderOpTextsModule } = await import(
  pathToFileURL(path.join(REPO, 'src-shared/typescript/tools/bitsmixer/op-texts.ts')).href
);

const args = process.argv.slice(2);
const out = args[args.indexOf('--out') + 1];
if (!args.includes('--out') || !out) {
  console.error('usage: gen-op-texts.mjs --out <file.ts>');
  process.exit(2);
}
const ops = loadOps().map(o => ({ id: o.spec.id, texts: o.texts }));
const source = renderOpTextsModule(buildOpTexts(ops, loadEngineTexts()));
const changed = writeIfChanged(path.resolve(out), source);
console.log(`gen-op-texts: ${ops.length} ops${changed ? '' : ' (unchanged)'}`);
