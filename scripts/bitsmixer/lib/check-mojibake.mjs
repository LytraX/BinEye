import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './ops.mjs';

const intentional = new Map([
  ['src-shared/cpp/bineye/text/mojibake.h', 'The repair op recognizes these spellings.'],
  ['scripts/bitsmixer/mojibake-oracle.py', 'The repair oracle uses misdecoded inputs.'],
  ['src-shared/ops/text/fix-mojibake/texts.en.json', 'The op describes garbled text by example.'],
  ['src-shared/ops/text/fix-mojibake/examples.json', 'The op’s examples repair garbled text.'],
  [
    'src-shared/ops/text/fix-mojibake/vectors/made.json',
    'The repair vectors use misdecoded inputs.',
  ],
  [
    'src-shared/encodings/vectors.json',
    'Codec conformance data includes byte-preserving decoding.',
  ],
  [
    'src-shared/ops/text/decode/vectors/made.json',
    'Decode vectors exercise bytes read as another encoding.',
  ],
]);

// Look for byte combinations typical of decoding UTF-8 with Windows-1252 or Windows-1253.
// Letters on their own also occur in real text, so require a continuation-byte signature.
const signatures =
  /\u00e2[\u0080\u0082\u201a\u20ac]|\u00c3[\u0080-\u00bf]|\u00c2[\u0080-\u009f\u00a0\u00a3\u00ab\u00bb]|\u00f0[\u009f\u0178]|\u00ef\u00bb\u00bf|\u039e\u00b2\u03b2|\u039e[\u0080-\u009f]|\u03b2[\u201a\u20ac][\u00a6\u00ac\u2013-\u201e]|\u03b2[\u0080-\u009f]|[\u00ce\u00cf][\u0080-\u009f\u201a-\u2026]/u;

export function checkMojibake() {
  const files = execFileSync(
    'git',
    [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      'src-app',
      'src-shared',
      'src-vscode',
      'scripts',
    ],
    { cwd: REPO, encoding: 'utf8' }
  ).split('\0');
  let failures = 0;
  for (const file of new Set(files)) {
    if (
      intentional.has(file) ||
      !/\.(?:[cm]?[jt]sx?|cpp|h|mm|inc|py|ps1|sh|css|html|jsonc?)$/i.test(file)
    )
      continue;
    const full = path.join(REPO, file);
    if (!fs.existsSync(full)) continue;
    for (const [index, line] of fs.readFileSync(full, 'utf8').split('\n').entries()) {
      if (!signatures.test(line)) continue;
      console.error(`${file}:${index + 1}: possible mojibake`);
      failures++;
    }
  }
  console.log(failures ? `mojibake: ${failures} suspect lines` : 'mojibake: ok');
  return failures === 0;
}
