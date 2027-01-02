#!/usr/bin/env node
// Writes the passwords' rules and words for C++ (src-shared/cpp/bineye/password/rules.inc and
// words.inc) from src-shared/password/, which TypeScript reads as it is.
//
//   node scripts/bitsmixer/gen-password.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './lib/ops.mjs';
import { readPasswordRules, rulesInc, wordsInc } from './lib/password-rules.ts';

const { rules, words } = readPasswordRules(REPO);
const folder = path.join(REPO, 'src-shared/cpp/bineye/password');
const files = [
  [path.join(folder, 'rules.inc'), rulesInc(rules)],
  [path.join(folder, 'words.inc'), wordsInc(words)],
];
let ok = true;
for (const [file, text] of files) {
  const same = fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text;
  if (process.argv.includes('--check')) {
    console.log(`${path.relative(REPO, file)}: ${same ? 'up to date' : 'OUT OF DATE'}`);
    ok &&= same;
  } else if (!same) {
    fs.writeFileSync(file, text);
    console.log(`wrote ${path.relative(REPO, file)}`);
  }
}
process.exitCode = ok ? 0 : 1;
