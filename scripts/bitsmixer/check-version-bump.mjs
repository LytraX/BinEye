#!/usr/bin/env node
// The versions (ENGINE.md, "Versions"): an op's "version" counts releases. Its cached results are
// keyed by it, and only a released build's are anyone's, so an op that changed since the last
// release is one above its version there, however many times it changed in between:
//
// - changed since the base: exactly the base's version + 1;
// - not changed: the base's version;
// - new since the base: 1.
//
// Anything else fails, and the line says the version it must have.
//
// An op changed when one of these did (lib/op-changes.mjs):
// - its own code: its folder's .cpp and .h, and each file they include, directly or through
//   another, of the shared engine code (src-shared/cpp/bineye/: record/, format/, text/ …) and of
//   its category (src-shared/ops/web/web.h). Only code counts: a comment isn't a change, a string is
//   (lib/changes.mjs, changedCode);
// - a library of its own: op.json's `library` names vcpkg ports, whose versions are the overlays',
//   the overrides' or the baseline's (lib/vcpkg-ports.mjs);
// - an expected result, of a vector or of an example (examples.json). An example is matched by
//   what it runs, never by its name; a new one isn't a change. A result that changed with another op
//   of the example's graph, or with a format description the op reads, is put down to that one.
//
// It may have changed when only files did that nearly every op is built on, or that it may not see:
// the engine's core (core/, engine/) as far as its code includes it, its op.json (the version and
// the texts aside), a shared parameter it has, our patches to a library at the same version. No
// script can tell then, so the base's version and the base's + 1 both pass, the line says why, and
// who made the change decides. A changed expected result asks for the raise here too.
//
//   node scripts/bitsmixer/check-version-bump.mjs [--base <ref>] [--vcpkg <root>]
//
// The base is the last release: the newest vX.Y.Z tag that HEAD descends from (lib/changes.mjs,
// lastRelease), so the clone needs the tags. --base names another, for a run by hand. It is
// compared with the working tree (on CI, the checkout). A changed "paramsVersion" isn't checked
// here: it needs a migration. --vcpkg (or VCPKG_ROOT) is a clone of vcpkg to read the baselines
// from, when one moved; a baseline it hasn't is fetched.
//
// A format description (src-shared/formats/<id>.bmf) has a version of its own, and the version of
// each description an op reads (op.json's `formats`) is in that op's cache key (engine/cache.cpp):
// a description follows the same three rules (formatVersionVerdicts), and changed when its tokens
// did, comments and the version itself aside. The ops that read it haven't changed for it.
//
// A built-in chain (bitsmixer-chains.md 2.8) has no version: its definition's hash names it. One
// whose definition changed against the base must have the base's hash first in its `history`, which
// holds released hashes only, and all of them (lib/chain-bump.mjs); a change to its card, texts or
// layout keeps the hash and needs nothing.
import { chainVerdicts } from './lib/chain-bump.mjs';
import { formatVersionVerdicts, isCommit, lastRelease, opVersionVerdicts } from './lib/changes.mjs';
import { FORMATS_DIR } from './lib/formats.mjs';
import { opEntries } from './lib/op-changes.mjs';
import { loadOps, OPS_DIR } from './lib/ops.mjs';
import { parseArgs } from './lib/toolchain.mjs';

const a = parseArgs();

/** What `read` gives, or its error said and exit code 2: the check can't run */
function orStop(read) {
  try {
    return read();
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
}

if (a.base && !isCommit(a.base)) {
  console.error(`the base ${a.base} isn't a commit here (fetch it first)`);
  process.exit(2);
}
const base = a.base ?? orStop(() => lastRelease());
console.log(`the base: ${base}${a.base ? ' (--base)' : ', the last release'}`);

const entries = orStop(() =>
  opEntries(base, loadOps(), { vcpkg: a.vcpkg ?? process.env.VCPKG_ROOT })
);
let failures = 0;
for (const verdict of [
  // Every op's changes are known before an example's change is put down to its own op or to another
  ...opVersionVerdicts(entries, base),
  // The descriptions by the same rules: their ops' cache keys hold their versions
  ...formatVersionVerdicts(base, FORMATS_DIR),
  // A chain folder that can't be loaded is a FAIL line; the others still get their verdicts
  ...chainVerdicts(base, OPS_DIR),
]) {
  console.log(verdict.line);
  if (!verdict.ok) failures++;
}
process.exit(failures ? 1 : 0);
