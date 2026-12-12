#!/usr/bin/env node
// The WebAssembly size report (bitsmixer-nodes.md 3.6): the engine's .wasm (bm-engine-wasm: the
// core and every op, reached through one entry), and the size each op adds, gzipped. An op's share
// is the size with every op minus the size without it (its code, and what only it pulls in from
// its library).
//
//   node scripts/bitsmixer/wasm-size.mjs --work <dir> (--base <ref> | --all) [--emsdk <dir>]
//        [--vcpkg <root>] [--installed <dir>] [--json <file>] [--limit-kb 100]
//
// --base <ref>: the engine with every op, and once without each op whose own files changed since
//   <ref>: a new op, or its folder's .cpp, .h, op.json or texts.en.json (its vectors aren't built
//   in; a change to comments only, or an op.json whose version alone was raised, isn't a change:
//   lib/changes.mjs). Shared engine code outside an op's folder isn't chased: the whole engine's
//   size covers it, and one line names the shared files that changed and how many ops include
//   them. No op changed: only the whole engine. (CI on a push or a PR.)
// --all: also the engine with no op (the core), and once without every op: about one build per
//   op, over an hour (CI's manual run with sizes: all).
// Shares over --limit-kb gzipped are listed (CI: they need a maintainer's "size-ok" label).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { changedOps, isCommit, sharedChanges } from './lib/changes.mjs';
import { loadOps, REPO } from './lib/ops.mjs';
import { log, parseArgs, run } from './lib/toolchain.mjs';

const a = parseArgs();
if (!a.work || (!a.base && !a.all) || (a.base && a.all)) {
  console.error(
    'usage: wasm-size.mjs --work <dir> (--base <ref> | --all) [--emsdk <dir>] [--vcpkg <root>]' +
      ' [--json <file>]'
  );
  process.exit(2);
}
const work = path.resolve(a.work);
const limitKb = Number(a['limit-kb'] ?? 100);
const ops = loadOps();

let measured;
let shared = null;
if (a.all) {
  measured = ops.map(o => o.spec.id);
  log(`every op: ${measured.length}`);
} else {
  if (!isCommit(a.base)) throw new Error(`the base ${a.base} isn't a commit here (fetch it first)`);
  measured = changedOps(a.base, ops);
  log(
    measured.length
      ? `the ops changed since ${a.base}: ${measured.join(', ')}`
      : `no op changed since ${a.base}: only the whole engine`
  );
  shared = sharedChanges(a.base, ops);
}
const sharedLine = shared?.files.length
  ? `Shared engine files changed since ${a.base} (in the whole engine's size, not measured per op;` +
    ` ${shared.ops} op(s) include them): ${shared.files.join(', ')}`
  : null;
if (sharedLine) log(sharedLine);

let builds = 0;
function build(name, exclude) {
  const dir = path.join(work, name);
  const args = [
    path.join(REPO, 'scripts', 'bitsmixer', 'build-engine.mjs'),
    '--build',
    dir,
    '--wasm',
    '--target',
    'bm-engine-wasm',
  ];
  for (const k of ['emsdk', 'vcpkg', 'installed']) if (a[k]) args.push(`--${k}`, a[k]);
  if (exclude.length) args.push('--exclude', exclude.join(','));
  const started = Date.now();
  if (run(process.execPath, args, { timeoutMin: 70, env: process.env })) {
    throw new Error(`the ${name} build failed`);
  }
  builds++;
  log(`${name}: built in ${((Date.now() - started) / 60000).toFixed(1)} min`);
  const wasm = fs.readFileSync(path.join(dir, 'bm-engine-wasm.wasm'));
  return { raw: wasm.length, gzip: zlib.gzipSync(wasm, { level: 9 }).length };
}

const started = Date.now();
const all = build('all', []);
log(`every op: ${all.raw} bytes, ${all.gzip} gzipped`);
const empty = a.all
  ? build(
      'none',
      ops.map(o => o.spec.id)
    )
  : null;
if (empty) log(`no op: ${empty.raw} bytes, ${empty.gzip} gzipped`);
const shares = [];
for (const id of measured) {
  const without = build(`without-${id}`, [id]);
  shares.push({ op: id, raw: all.raw - without.raw, gzip: all.gzip - without.gzip });
}

const kb = n => `${(n / 1024).toFixed(1)} KB`;
console.log('\n| | .wasm | gzipped |\n|---|---|---|');
console.log(`| the engine with every op | ${kb(all.raw)} | ${kb(all.gzip)} |`);
if (empty)
  console.log(`| the engine with no op (the core) | ${kb(empty.raw)} | ${kb(empty.gzip)} |`);
for (const s of shares) console.log(`| ${s.op} adds | ${kb(s.raw)} | ${kb(s.gzip)} |`);
if (!a.all) {
  console.log(
    shares.length
      ? `\nMeasured: the ops changed since ${a.base}. Every op: the manual run with sizes: all.`
      : `\nNo op changed since ${a.base}: only the whole engine. Every op: the manual run with sizes: all.`
  );
  if (sharedLine) console.log(sharedLine);
}
const over = shares.filter(s => s.gzip > limitKb * 1024);
for (const s of over)
  console.log(`OVER ${limitKb} KB gzipped: ${s.op} (${kb(s.gzip)}): needs the size-ok label`);
log(`${builds} build(s) in ${((Date.now() - started) / 60000).toFixed(1)} min`);
if (a.json) {
  fs.writeFileSync(
    a.json,
    `${JSON.stringify({ base: a.base ?? null, all, empty, measured, shared, shares }, null, 2)}\n`
  );
}
