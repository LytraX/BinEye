#!/usr/bin/env node
// The version bump (bitsmixer-nodes.md 3.3, 3.6): an op whose code (.cpp, .h) or whose vectors'
// expected outputs changed against a base ref must have a higher "version" there. Its cached
// results are keyed by the version, so an output that changes without a bump would be served
// stale.
//
//   node scripts/bitsmixer/check-version-bump.mjs --base <ref>
//
// Compares the base ref with the working tree (on CI, the checkout). An op that's new since the
// base needs nothing. A changed "paramsVersion" isn't checked here: it needs a migration.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadOps, REPO } from './lib/ops.mjs';
import { parseArgs } from './lib/toolchain.mjs';

const a = parseArgs();
if (!a.base) {
  console.error('usage: check-version-bump.mjs --base <ref>');
  process.exit(2);
}

function git(args) {
  const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20 });
  return { ok: r.status === 0, out: r.stdout ?? '' };
}

if (!git(['rev-parse', '--verify', `${a.base}^{commit}`]).ok) {
  console.error(`the base ${a.base} isn't a commit here (fetch it first)`);
  process.exit(2);
}

/** The expected results of a vectors file, by case name ("out" or "error") */
function expectations(text) {
  const doc = JSON.parse(text);
  const m = new Map();
  for (const c of doc.cases ?? []) m.set(c.name, JSON.stringify({ out: c.out, error: c.error }));
  return m;
}

let failures = 0;
for (const op of loadOps()) {
  const rel = path.relative(REPO, op.dir).split(path.sep).join('/');
  const base = git(['show', `${a.base}:${rel}/op.json`]);
  if (!base.ok) {
    console.log(`${op.spec.id}: new since ${a.base}`);
    continue;
  }
  const baseVersion = JSON.parse(base.out).version;
  const changed = git(['diff', '--name-only', a.base, '--', rel]).out.split('\n').filter(Boolean);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '--', rel])
    .out.split('\n')
    .filter(Boolean);
  const reasons = [];
  for (const f of [...changed, ...untracked]) {
    if (/\.(cpp|h)$/.test(f)) reasons.push(`${path.basename(f)} changed`);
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
  if (!reasons.length) {
    console.log(`${op.spec.id}: unchanged code and outputs (version ${op.spec.version})`);
  } else if (op.spec.version > baseVersion) {
    console.log(
      `${op.spec.id}: version ${baseVersion} -> ${op.spec.version} (${reasons.join('; ')})`
    );
  } else {
    console.log(
      `${op.spec.id}: FAIL: version ${op.spec.version} wasn't raised, but ${reasons.join('; ')}`
    );
    failures++;
  }
}
process.exit(failures ? 1 : 0);
