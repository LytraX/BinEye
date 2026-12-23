#!/usr/bin/env node
// No task references in comments and in the documentation: code comments and pages say what the
// code does and why, in cause and effect; which task wrote it belongs in the commit messages.
// Fails with file:line and the line's text for each task reference (the word task, then its
// number) in a comment of the app's, the shared code's, the native host's, the extension's, the
// scripts' and the build's sources, and anywhere in a page of docs/en or a SOURCES.md, whose readers
// don't have the tasks.
// In the sources, strings, URLs and identifiers aren't comments and aren't read
// (scripts/utils/comments.ts).
//
//   npm run check-comments            every file in scope
//   node scripts/check-comments.mjs <file...>   only these
//
// History in comments ("used to", "no longer") can't be told from a pattern: it's the reviews'.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { syntaxOf, taskReferences, taskReferencesInPage } from './utils/comments.ts';
import { isThirdParty, SCOPE } from './utils/source-scope.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A page of the documentation, or a list of where data comes from: read whole */
const isPage = file =>
  /^docs\/en\/.*\.mdx?$/.test(file) || /^src-shared\/(ops|encodings)\/SOURCES\.md$/.test(file);

function filesInScope() {
  const r = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...SCOPE],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 << 20,
    }
  );
  if (r.status !== 0) {
    console.error(r.stderr);
    process.exit(2);
  }
  return r.stdout.split('\n').filter(f => f && !isThirdParty(f));
}

const started = performance.now();
const given = process.argv.slice(2);
const files = (
  given.length
    ? given.map(f => path.relative(root, path.resolve(f)).split(path.sep).join('/'))
    : filesInScope()
).filter(f => isPage(f) || syntaxOf(f));
let count = 0;
for (const file of files) {
  let text;
  try {
    text = readFileSync(path.join(root, file), 'utf8');
  } catch {
    continue; // listed but deleted in the working tree
  }
  const found = isPage(file)
    ? taskReferencesInPage(text)
    : taskReferences(text, syntaxOf(file), file);
  for (const f of found) {
    console.log(`${file}:${f.line}: ${f.text}`);
    count++;
  }
}
const ms = Math.round(performance.now() - started);
if (count) {
  console.error(
    `\n${count} task reference(s) in comments and pages (${files.length} files, ${ms} ms). Say what the code does and why instead; the task belongs in the commit message.`
  );
  process.exit(1);
}
console.log(`No task references in comments and pages (${files.length} files, ${ms} ms)`);
