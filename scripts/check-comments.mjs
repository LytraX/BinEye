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

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The sources read: ours, in every language they're written in */
const SCOPE = [
  'src-app',
  'src-shared',
  'src-bin',
  'src-cli',
  'src-vscode',
  'scripts',
  'cmake',
  '.github',
  'CMakeLists.txt',
  'docs/en',
];

/** A page of the documentation, or a list of where data comes from: read whole */
const isPage = file =>
  /^docs\/en\/.*\.mdx?$/.test(file) || /^src-shared\/(ops|encodings)\/SOURCES\.md$/.test(file);

/** Code that isn't ours: third-party sources and test suites, kept as their authors wrote them */
const THIRD_PARTY = [
  /^src-shared\/cpp\/libarchive\/upstream\//,
  /^src-shared\/cpp\/vcpkg-ports\/.*\.(patch|diff|in)$/,
  /^src-shared\/json5\/json5-tests\//,
  /^src-shared\/yaml\/test-suite\//,
  /^src-shared\/toml\/toml-test\//,
  /^src-shared\/xml\/xmlconf\//,
  /^src-shared\/jsonpath\/cts\//,
  /^src-shared\/html\//,
  /^src-shared\/unicode\//,
  /^src-shared\/encodings\/data\//,
  /(^|\/)node_modules\//,
];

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
  return r.stdout.split('\n').filter(f => f && !THIRD_PARTY.some(p => p.test(f)));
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
