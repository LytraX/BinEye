#!/usr/bin/env node
// The WebAssembly size report (bitsmixer-nodes.md 3.6): the engine's .wasm (bm-engine-wasm: the
// core and every op, reached through one entry), gzipped, and what a branch or an op adds to it.
//
//   node scripts/bitsmixer/wasm-size.mjs --work <dir> (--base <ref> | --all) [--built <dir>]
//        [--emsdk <dir>] [--vcpkg <root>] [--installed <dir>] [--json <file>] [--limit-kb 100]
//
// --base <ref>: the engine here against the ref's, each built once however many ops changed. When
//   both are made of the same code (a change in an op.json that only the page reads), the ref's
//   isn't built. Only when the engine grew by more than --limit-kb is it also built without each
//   op whose own files changed (lib/changes.mjs), to say which one adds it. (CI on a PR.)
// --all: every op's share, the size with every op minus the size without it (its code, and what
//   only it pulls in from its library), and the engine with no op (the core): one build per op,
//   over an hour (CI's manual run with sizes: all).
// --built <dir>: a finished WebAssembly build of this tree (build-engine.mjs), used as it is.
//
// Finished .wasm files are compared, not object files: the linker drops what nothing reaches, takes
// parts of the libraries and shrinks the result, so an object's size says little.
// Growth over --limit-kb gzipped is listed (CI: it needs a maintainer's "size-ok" label).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { changedOps, engineCodeChanges, git, isCommit, LIBRARY_FILES } from './lib/changes.mjs';
import { loadOps, REPO } from './lib/ops.mjs';
import { log, parseArgs, run } from './lib/toolchain.mjs';

const a = parseArgs();
if (!a.work || (!a.base && !a.all) || (a.base && a.all)) {
  console.error(
    'usage: wasm-size.mjs --work <dir> (--base <ref> | --all) [--built <dir>] [--emsdk <dir>]' +
      ' [--vcpkg <root>] [--installed <dir>] [--json <file>]'
  );
  process.exit(2);
}
if (a.base && !isCommit(a.base))
  throw new Error(`the base ${a.base} isn't a commit here (fetch it first)`);
const work = path.resolve(a.work);
const limit = Number(a['limit-kb'] ?? 100) * 1024;
const ops = loadOps();
const TARGET = 'bm-engine-wasm';

function sizeOf(dir) {
  const wasm = fs.readFileSync(path.join(dir, `${TARGET}.wasm`));
  return { raw: wasm.length, gzip: zlib.gzipSync(wasm, { level: 9 }).length };
}

let builds = 0;
function build(dir, { exclude = [], repo = REPO, installed = a.installed } = {}) {
  const name = path.basename(dir);
  const args = [
    path.join(repo, 'scripts', 'bitsmixer', 'build-engine.mjs'),
    '--build',
    dir,
    '--wasm',
    '--target',
    TARGET,
  ];
  for (const k of ['emsdk', 'vcpkg']) if (a[k]) args.push(`--${k}`, a[k]);
  if (installed) args.push('--installed', installed);
  if (exclude.length) args.push('--exclude', exclude.join(','));
  const started = Date.now();
  if (run(process.execPath, args, { timeoutMin: 70, env: process.env })) {
    throw new Error(`the ${name} build failed`);
  }
  builds++;
  log(`${name}: built in ${((Date.now() - started) / 60000).toFixed(1)} min`);
  return sizeOf(dir);
}

const minus = (x, y) => ({ raw: x.raw - y.raw, gzip: x.gzip - y.gzip });
/** What each op adds to the engine here (`whole`): one build an op */
const sharesOf = (ids, whole) =>
  ids.map(id => ({
    op: id,
    ...minus(whole, build(path.join(work, `without-${id}`), { exclude: [id] })),
  }));

/** The files at `ref` that an engine is built from, and its scripts, written to `dir` */
function checkout(ref, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const paths = ['src-shared', 'scripts', 'package.json', 'vcpkg.json', 'vcpkg-configuration.json'];
  // An index of its own: the repository's isn't touched
  const env = { ...process.env, GIT_INDEX_FILE: path.join(work, 'base-index') };
  const args = ['-C', REPO, `--work-tree=${dir}`, 'checkout', '-f', ref, '--', ...paths];
  if (run('git', args, { env })) throw new Error(`git checkout of ${ref} failed`);
}

/** What the generators write into the engine of a tree, as one text */
function generated(repo, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const formats = path.join(dir, 'bm_formats_gen.h');
  const scripts = path.join(repo, 'scripts', 'bitsmixer');
  for (const args of [
    [path.join(scripts, 'gen-op-table.mjs'), '--out', dir],
    [path.join(scripts, 'gen-formats.mjs'), '--out', formats],
  ])
    if (run(process.execPath, args, { env: process.env })) throw new Error(`${args[0]} failed`);
  return ['bm_ops_gen.h', 'bm_ops_table.cpp', 'bm_formats_gen.h']
    .map(f => fs.readFileSync(path.join(dir, f), 'utf8'))
    .join('\0');
}

/** The base's engine: its size, or null when it is made of the same code as the engine here */
function baseSize() {
  const tree = path.join(work, 'base-tree');
  checkout(a.base, tree);
  const code = engineCodeChanges(a.base);
  if (code.length) log(`the engine's code changed since ${a.base}: ${code.join(', ')}`);
  else if (generated(REPO, path.join(work, 'gen')) === generated(tree, path.join(work, 'base-gen')))
    return null;
  // Other libraries go to a folder of their own: the two trees would replace each other's
  const sameLibraries = git(['diff', '--quiet', a.base, '--', ...LIBRARY_FILES]).ok;
  return build(path.join(work, 'base'), {
    repo: tree,
    installed: sameLibraries ? a.installed : path.join(work, 'base-libraries'),
  });
}

const kb = n => `${(n / 1024).toFixed(1)} KB`;
const change = n => `${n < 0 ? '-' : '+'}${kb(Math.abs(n))}`;
const row = (name, size, show = kb) =>
  console.log(`| ${name} | ${show(size.raw)} | ${show(size.gzip)} |`);

const started = Date.now();
const all = a.built ? sizeOf(path.resolve(a.built)) : build(path.join(work, 'all'));
log(`every op: ${all.raw} bytes, ${all.gzip} gzipped`);
let empty = null;
let base = null;
let shares = [];
if (a.all) {
  const ids = ops.map(o => o.spec.id);
  empty = build(path.join(work, 'none'), { exclude: ids });
  shares = sharesOf(ids, all);
} else {
  base = baseSize();
  if (base && all.gzip - base.gzip > limit) shares = sharesOf(changedOps(a.base, ops), all);
}

console.log('\n| | .wasm | gzipped |\n|---|---|---|');
row('the engine with every op', all);
if (empty) row('the engine with no op (the core)', empty);
if (base) {
  row(`the engine at ${a.base}`, base);
  row('the difference', minus(all, base), change);
}
for (const s of shares) row(`${s.op} adds`, s);
if (a.base && !base) console.log(`\nThe same engine code as ${a.base}: nothing to compare.`);
const over = shares.filter(s => s.gzip > limit);
for (const s of over)
  console.log(`OVER ${kb(limit)} gzipped: ${s.op} (${kb(s.gzip)}): needs the size-ok label`);
if (base && all.gzip - base.gzip > limit)
  console.log(
    `OVER ${kb(limit)} gzipped: the engine grew by ${kb(all.gzip - base.gzip)}: needs the size-ok label`
  );
log(`${builds} build(s) in ${((Date.now() - started) / 60000).toFixed(1)} min`);
if (a.json) {
  fs.writeFileSync(
    a.json,
    `${JSON.stringify({ ref: a.base ?? null, all, empty, base, shares }, null, 2)}\n`
  );
}
