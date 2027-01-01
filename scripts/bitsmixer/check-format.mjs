#!/usr/bin/env node
// Format (bitsmixer-nodes.md 3.6): clang-format (.clang-format) for the engine's, the ops' and the desktop host's C++,
// prettier for their JSON and TypeScript, the scripts and the workflow. --fix rewrites in place.
//
//   node scripts/bitsmixer/check-format.mjs [--fix]
//
// clang-format: on PATH, CLANG_FORMAT, or the one Visual Studio ships (VC\Tools\Llvm).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { checkMojibake } from './lib/check-mojibake.mjs';
import { REPO } from './lib/ops.mjs';
import { clangFormat, log, parseArgs, run } from './lib/toolchain.mjs';

const a = parseArgs();
if (a.mojibake) process.exit(checkMojibake() ? 0 : 1);
const files = spawnSync(
  'git',
  [
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
    'src-shared/cpp',
    'src-shared/ops',
    // The desktop host's BitsMixer code, and its requests
    'src-bin/bitsmixer',
    'src-bin/requests',
    'src-cli',
  ],
  { cwd: REPO, encoding: 'utf8' }
).stdout.split('\n');
// libarchive's own files are kept as its release ships them, held byte for byte by
// check-vcpkg-overlays.mjs: never reformatted
const cpp = files.filter(
  f => /\.(cpp|h|mm)$/.test(f) && !f.startsWith('src-shared/cpp/libarchive/upstream/')
);

/**
 * The files in groups whose paths stay well under Windows' 32,767-character command line, so a
 * checkout in a deep folder runs as one at the drive's top does
 */
function batches(list, maxChars = 24000) {
  const out = [[]];
  let length = 0;
  for (const f of list) {
    if (length + f.length + 1 > maxChars && out.at(-1).length) {
      out.push([]);
      length = 0;
    }
    out.at(-1).push(f);
    length += f.length + 1;
  }
  return out;
}

let failed = checkMojibake() ? 0 : 1;
const cf = clangFormat();
if (!cf) {
  console.log('clang-format not found: put it on PATH or set CLANG_FORMAT');
  failed++;
} else {
  log(`clang-format: ${cpp.length} files`);
  // Paths relative to the repository, run from its root: shorter command lines
  for (const group of batches(cpp)) {
    const status = run(cf, a.fix ? ['-i', ...group] : ['--dry-run', '-Werror', ...group], {
      timeoutMin: 5,
      cwd: REPO,
    });
    if (status) failed++;
  }
}

const prettier = path.join(REPO, 'node_modules', 'prettier', 'bin', 'prettier.cjs');
const globs = [
  'src-shared/ops/**/*.json',
  // JSONTestSuite's files are inputs, kept byte for byte (many aren't JSON at all)
  '!src-shared/ops/**/vectors/jsontestsuite/**',
  'src-shared/typescript/tools/bitsmixer/**/*.ts',
  'scripts/bitsmixer/**/*.mjs',
  '.github/workflows/bitsmixer-engine.yml',
];
log('prettier');
const status = run(process.execPath, [prettier, a.fix ? '--write' : '--check', ...globs], {
  timeoutMin: 5,
  cwd: REPO,
  env: process.env,
});
if (status) failed++;
console.log(failed ? 'format: FAILED' : 'format: ok');
process.exit(failed ? 1 : 0);
