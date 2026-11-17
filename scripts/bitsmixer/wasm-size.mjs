#!/usr/bin/env node
// The WebAssembly size report (bitsmixer-nodes.md 3.6): the engine's .wasm (bm-engine-wasm: the
// core and every op, reached through one entry), and the size each op adds, gzipped. An op's share
// is the size with every op minus the size without it (its code, and what only it pulls in from
// its library).
//
//   node scripts/bitsmixer/wasm-size.mjs --work <dir> [--emsdk <dir>] [--vcpkg <root>]
//        [--installed <dir>] [--json <file>] [--limit-kb 100]
//
// Builds the engine once with every op and once without each op, under --work. Shares over
// --limit-kb gzipped are listed (CI: they need a maintainer's "size-ok" label).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { loadOps, REPO } from './lib/ops.mjs';
import { log, parseArgs, run } from './lib/toolchain.mjs';

const a = parseArgs();
if (!a.work) {
  console.error(
    'usage: wasm-size.mjs --work <dir> [--emsdk <dir>] [--vcpkg <root>] [--json <file>]'
  );
  process.exit(2);
}
const work = path.resolve(a.work);
const limitKb = Number(a['limit-kb'] ?? 100);
const ops = loadOps().map(o => o.spec.id);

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
  if (run(process.execPath, args, { timeoutMin: 70, env: process.env })) {
    throw new Error(`the ${name} build failed`);
  }
  const wasm = fs.readFileSync(path.join(dir, 'bm-engine-wasm.wasm'));
  return { raw: wasm.length, gzip: zlib.gzipSync(wasm, { level: 9 }).length };
}

const all = build('all', []);
log(`every op: ${all.raw} bytes, ${all.gzip} gzipped`);
const empty = build('none', ops);
log(`no op: ${empty.raw} bytes, ${empty.gzip} gzipped`);
const shares = [];
for (const id of ops) {
  const without = build(`without-${id}`, [id]);
  shares.push({ op: id, raw: all.raw - without.raw, gzip: all.gzip - without.gzip });
}

const kb = n => `${(n / 1024).toFixed(1)} KB`;
console.log('\n| | .wasm | gzipped |\n|---|---|---|');
console.log(`| the engine with every op | ${kb(all.raw)} | ${kb(all.gzip)} |`);
console.log(`| the engine with no op (the core) | ${kb(empty.raw)} | ${kb(empty.gzip)} |`);
for (const s of shares) console.log(`| ${s.op} adds | ${kb(s.raw)} | ${kb(s.gzip)} |`);
const over = shares.filter(s => s.gzip > limitKb * 1024);
for (const s of over)
  console.log(`OVER ${limitKb} KB gzipped: ${s.op} (${kb(s.gzip)}): needs the size-ok label`);
if (a.json) fs.writeFileSync(a.json, `${JSON.stringify({ all, empty, shares }, null, 2)}\n`);
