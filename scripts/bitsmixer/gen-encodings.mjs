#!/usr/bin/env node
// Writes BitsMixer's encoding tables for both engines from src-shared/encodings/ (encodings.json and
// the standards' data files, SOURCES.md): src-shared/typescript/bitsmixer/encodings/tables.gen.ts
// and src-shared/cpp/engine/text/encoding_tables.inc. The builder is gen-tables.ts, which
// tables.test.ts also runs: the committed files must equal what it builds.
//
//   node scripts/bitsmixer/gen-encodings.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO } from './lib/ops.mjs';

const { buildEncodings, tablesTs, tablesCpp } = await import(
  pathToFileURL(path.join(REPO, 'src-shared/typescript/bitsmixer/encodings/gen-tables.ts')).href
);

const built = buildEncodings(REPO);
const prettier = await import('prettier');
const tsFile = path.join(REPO, 'src-shared/typescript/bitsmixer/encodings/tables.gen.ts');
const cppFile = path.join(REPO, 'src-shared/cpp/engine/text/encoding_tables.inc');
const options = (await prettier.resolveConfig(tsFile)) ?? {};
const ts = await prettier.format(tablesTs(built), { ...options, filepath: tsFile });
const cpp = tablesCpp(built);

if (process.argv.includes('--check')) {
  let ok = true;
  for (const [file, text] of [
    [tsFile, ts],
    [cppFile, cpp],
  ]) {
    const same = fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text;
    console.log(`${path.relative(REPO, file)}: ${same ? 'up to date' : 'OUT OF DATE'}`);
    ok &&= same;
  }
  process.exit(ok ? 0 : 1);
}
fs.mkdirSync(path.dirname(cppFile), { recursive: true });
fs.writeFileSync(tsFile, ts);
fs.writeFileSync(cppFile, cpp);
console.log(
  `${built.length} encodings: wrote ${path.relative(REPO, tsFile)} and ${path.relative(REPO, cppFile)}`
);
