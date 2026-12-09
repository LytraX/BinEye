#!/usr/bin/env node
// The version bump (bitsmixer-nodes.md 3.3, 3.6): an op whose code (.cpp, .h) or whose vectors'
// or examples' expected outputs changed against a base ref must have a higher "version" there.
// Its cached results are keyed by the version, so an output that changes without a bump would be
// served stale.
//
//   node scripts/bitsmixer/check-version-bump.mjs --base <ref>
//
// Compares the base ref with the working tree (on CI, the checkout). An op that's new since the
// base needs nothing. A changed "paramsVersion" isn't checked here: it needs a migration.
//
// An example (examples.json) is an op's output, as a vector is: one whose graph and request are
// the base's but whose expected result isn't needs a bump (lib/changes.mjs,
// changedExampleResults), matched by what it runs, never by its name. A new example, or one that
// runs another graph, needs none. A changed result is put down to another op its graph runs (a
// parser or a formatter) when that op changed too, and then the example's own op needs nothing
// (opVersionVerdicts).
//
// The shared engine code (src-shared/cpp/bineye/: record/, format/, text/ …, the core aside) is an
// op's code too: each file its code includes, directly or through another (lib/changes.mjs,
// includedSharedFiles), counts as the op's own.
//
// A format description (src-shared/formats/<id>.bmf) has a version of its own, and the version of
// each description an op reads (op.json's `formats`) is in that op's cache key (engine/cache.cpp):
// a description whose tokens changed against the base, comments aside, must have a higher version
// in its `format` block. The ops that read it need no bump of their own for it.
//
// Only code counts: an op's .cpp or .h whose tokens are the base's, comments aside
// (lib/changes.mjs, changedCode), hasn't changed, so a comment-only edit needs no bump and isn't
// reported. A change inside a string or a raw string is code.
//
// A library's version is the op's too: a compressor's bytes can change with its
// library (zlib-ng, zstd …), so an op whose op.json names a vcpkg port in `library.vcpkg` (or in one of
// `library`'s entries, an op on several) needs a bump when that port's version changes: vcpkg's baseline (vcpkg-configuration.json) or an
// override (vcpkg.json's `overrides`). The versions are read from a vcpkg clone (--vcpkg or
// VCPKG_ROOT), only when the baseline or the overrides changed.
//
// A built-in chain (bitsmixer-chains.md 2.8) has no version: its definition's hash names it. One
// whose definition changed against the base must have the base's hash first in its `history`
// (lib/chain-bump.mjs); a change to its card, texts or layout keeps the hash and needs nothing.
import fs from 'node:fs';
import path from 'node:path';
import { chainVerdicts } from './lib/chain-bump.mjs';
import {
  changedCode,
  changedExampleResults,
  git,
  includedSharedFiles,
  isCommit,
  opFolder,
  opVersionVerdicts,
  SHARED_LIB,
} from './lib/changes.mjs';
import { bmfHeader, bmfTokens, FORMATS_DIR } from './lib/formats.mjs';
import { casesOf } from './lib/generate.mjs';
import { loadOps, OPS_DIR, REPO } from './lib/ops.mjs';
import { parseArgs } from './lib/toolchain.mjs';
import { spawnSync } from 'node:child_process';

const a = parseArgs();
if (!a.base) {
  console.error('usage: check-version-bump.mjs --base <ref>');
  process.exit(2);
}

if (!isCommit(a.base)) {
  console.error(`the base ${a.base} isn't a commit here (fetch it first)`);
  process.exit(2);
}

/** vcpkg-configuration.json's baseline and vcpkg.json's overrides at a ref (null: the tree's) */
function vcpkgPins(ref) {
  const read = f =>
    JSON.parse(
      ref ? git(['show', `${ref}:${f}`]).out : fs.readFileSync(path.join(REPO, f), 'utf8')
    );
  const config = read('vcpkg-configuration.json');
  const manifest = read('vcpkg.json');
  const overrides = {};
  for (const o of manifest.overrides ?? []) overrides[o.name] = JSON.stringify(o);
  return { baseline: config['default-registry'].baseline, overrides };
}

/** A port's version under these pins: an override, else the baseline's (from a vcpkg clone) */
const baselines = new Map();
function portVersion(pins, port) {
  if (pins.overrides[port]) return pins.overrides[port];
  if (!baselines.has(pins.baseline)) {
    const vcpkg = a.vcpkg ?? process.env.VCPKG_ROOT;
    if (!vcpkg) {
      console.error(
        "vcpkg's baseline or overrides changed: pass --vcpkg <root> (or VCPKG_ROOT) to read the ports' versions"
      );
      process.exit(2);
    }
    const r = spawnSync('git', ['-C', vcpkg, 'show', `${pins.baseline}:versions/baseline.json`], {
      encoding: 'utf8',
      maxBuffer: 64 << 20,
    });
    if (r.status !== 0) {
      console.error(`the vcpkg clone ${vcpkg} hasn't the baseline ${pins.baseline}`);
      process.exit(2);
    }
    baselines.set(pins.baseline, JSON.parse(r.stdout).default);
  }
  const v = baselines.get(pins.baseline)[port];
  return v ? `${v.baseline}#${v['port-version'] ?? 0}` : 'none';
}

const pinsBefore = vcpkgPins(a.base);
const pinsNow = vcpkgPins(null);
const pinsChanged = JSON.stringify(pinsBefore) !== JSON.stringify(pinsNow);

/** The expected results of a vectors file, by case name ("out" or "error") */
function expectations(text) {
  const doc = JSON.parse(text);
  const m = new Map();
  for (const c of casesOf(doc)) m.set(c.name, JSON.stringify({ out: c.out, error: c.error }));
  return m;
}

let failures = 0;
const sharedDetector = new Map([
  ['parse.media.parse', ['src-shared/cpp/bineye/media/media.cpp']],
  ['compress.archive.detect', ['src-shared/cpp/bineye/compress/archive.cpp']],
  ['compress.archive.list', ['src-shared/cpp/bineye/compress/archive.cpp']],
  ['compress.archive.extract', ['src-shared/cpp/bineye/compress/archive.cpp']],
  ['analyse.format.detect', ['src-shared/cpp/bineye/detect/']],
]);
const entries = [];
for (const op of loadOps()) {
  const rel = opFolder(op);
  const base = git(['show', `${a.base}:${rel}/op.json`]);
  if (!base.ok) {
    entries.push({
      id: op.spec.id,
      base: null,
      version: op.spec.version,
      reasons: [],
      examples: [],
    });
    continue;
  }
  const baseVersion = JSON.parse(base.out).version;
  const reasons = [];
  const examples = [];
  // One library or several: a change of any one's version is the op's
  const ports = [op.spec.library ?? []].flat().map(l => l.vcpkg);
  for (const port of pinsChanged ? ports : []) {
    const was = portVersion(pinsBefore, port);
    const now = portVersion(pinsNow, port);
    if (was !== now) reasons.push(`its library ${port} changed (${was} -> ${now})`);
  }
  // Its own folder, the shared code its detector reads, and the shared engine files its code
  // includes (lib/changes.mjs, includedSharedFiles): a change to any of them is its change
  const shared = [...(sharedDetector.get(op.spec.id) ?? []), ...includedSharedFiles(op)];
  for (const f of changedCode(a.base, [rel, ...shared])) {
    if (/\.(cpp|h|inc)$/.test(f)) {
      const name = f.startsWith(SHARED_LIB) ? f.slice(SHARED_LIB.length) : path.basename(f);
      reasons.push(`${name} changed`);
    }
    if (/\/examples\.json$/.test(f)) {
      const was = git(['show', `${a.base}:${f}`]);
      const now = fs.existsSync(path.join(REPO, f))
        ? fs.readFileSync(path.join(REPO, f), 'utf8')
        : null;
      if (was.ok && now) examples.push(...changedExampleResults(was.out, now));
    }
    if (/\/vectors\/.+\.json$/.test(f)) {
      const was = git(['show', `${a.base}:${f}`]);
      const now = fs.existsSync(path.join(REPO, f))
        ? fs.readFileSync(path.join(REPO, f), 'utf8')
        : null;
      if (!was.ok || !now) continue; // a new or a removed vectors file changes no expectation
      const before = expectations(was.out);
      for (const [name, expected] of expectations(now)) {
        if (before.has(name) && before.get(name) !== expected) {
          reasons.push(`the expected result of "${name}" (${path.basename(f)}) changed`);
        }
      }
    }
  }
  entries.push({ id: op.spec.id, base: baseVersion, version: op.spec.version, reasons, examples });
}
// Every op's changes are known before an example's change is put down to its own op or to another
// op its graph runs (lib/changes.mjs, opVersionVerdicts)
for (const verdict of opVersionVerdicts(entries, a.base)) {
  console.log(verdict.line);
  if (!verdict.ok) failures++;
}
// The format descriptions: a changed one needs a higher version (its ops' cache keys hold it)
const formatsRel = path.relative(REPO, FORMATS_DIR).split(path.sep).join('/');
for (const file of fs.existsSync(FORMATS_DIR) ? fs.readdirSync(FORMATS_DIR).sort() : []) {
  if (!file.endsWith('.bmf')) continue;
  const now = fs.readFileSync(path.join(FORMATS_DIR, file), 'utf8');
  const was = git(['show', `${a.base}:${formatsRel}/${file}`]);
  const after = bmfHeader(now)?.version ?? 0;
  if (!was.ok) {
    console.log(`format ${file}: new (version ${after})`);
    continue;
  }
  if (bmfTokens(was.out) === bmfTokens(now)) continue;
  const before = bmfHeader(was.out)?.version ?? 0;
  if (after > before) {
    console.log(`format ${file}: changed, version ${before} -> ${after}`);
  } else {
    console.log(
      `format ${file}: FAIL: version ${before} wasn't raised, but its description changed`
    );
    failures++;
  }
}
// A chain folder that can't be loaded is a FAIL line naming it and its file; the others still get
// their verdicts
for (const verdict of chainVerdicts(a.base, OPS_DIR)) {
  console.log(verdict.line);
  if (!verdict.ok) failures++;
}
process.exit(failures ? 1 : 0);
