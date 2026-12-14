// What changed in each op since a base, for the version check (check-version-bump.mjs): the entries
// that opVersionVerdicts (changes.mjs) judges.
//
// - The op changed: its own code, a library of its own (a port's version), or an expected result.
// - It may have changed: files that nearly every op is built on, or whose change the op may not
//   see: the engine's core its code includes, its op.json, a shared parameter it has, and a patch of
//   a port of ours at the same version. Nobody can tell from the files, so the check takes both
//   versions; a changed expected result tells.
import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalJson,
  changedCode,
  changedExampleResults,
  changedFiles,
  codeReader,
  ENGINE_LIB,
  formatChanges,
  includedFiles,
  opFolder,
  opJsonButVersion,
  SHARED_LIB,
  textsAt,
} from './changes.mjs';
import { casesOf } from './generate.mjs';
import { REPO, SHARED_PARAMS_FILE } from './ops.mjs';
import { OVERLAY_PORTS, portChanges, vcpkgPins } from './vcpkg-ports.mjs';

const OPS = 'src-shared/ops/';
const FORMATS = 'src-shared/formats/';
/** libarchive's sources, built with the engine: the code of the shared file that calls them */
const LIBARCHIVE = 'src-shared/cpp/libarchive/';
const LIBARCHIVE_USER = `${SHARED_LIB}compress/libarchive_data.cpp`;
/** An op.json's texts: they say what the op does and change nothing of it */
const OP_TEXTS = ['$schema', 'aliases', 'notes'];

/** A code file's name in a line: "record/json.cpp", "web/web.h", and an op's own by itself */
function shortName(file, folder) {
  const root = [`${folder}/`, SHARED_LIB, ENGINE_LIB, OPS].find(r => file.startsWith(r));
  return root ? file.slice(root.length) : file;
}

/** The expected results of a vectors file, by case name ("out" or "error") */
function expectations(text) {
  const result = c => JSON.stringify({ out: c.out, error: c.error });
  return new Map(casesOf(JSON.parse(text)).map(c => [c.name, result(c)]));
}

/** The cases that both texts of a vectors file have, with another expected result now */
function changedResults(file, before, now) {
  const was = expectations(before);
  return [...expectations(now)]
    .filter(([name, expected]) => was.has(name) && was.get(name) !== expected)
    .map(([name]) => `the expected result of "${name}" (${path.basename(file)})`);
}

/**
 * The entries of `ops` (loadOps') against `base`. `vcpkg` is a clone of vcpkg to read the ports'
 * versions from, where there is one (vcpkg-ports.mjs, baselineVersions)
 */
export function opEntries(base, ops, { repo = REPO, vcpkg } = {}) {
  const now = file => {
    const abs = path.join(repo, file);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  };
  const code = codeReader(repo);
  const included = new Map(ops.map(op => [op, includedFiles(op, repo, code)]));
  const read = new Set([...included.values()].flatMap(i => [...i.own, ...i.core]));
  const folders = new Set(ops.map(op => opFolder(op, repo)));
  const inAnOp = f => folders.has(f.split('/').slice(0, 4).join('/'));
  const changed = changedCode(
    base,
    [OPS, SHARED_LIB, ENGINE_LIB, LIBARCHIVE],
    repo,
    f => read.has(f) || inAnOp(f) || (f.startsWith(LIBARCHIVE) && /\.[ch]$/.test(f))
  );
  const libarchiveChanged = changed.some(f => f.startsWith(LIBARCHIVE));
  const changedSet = new Set(changed);
  const changedOf = files => files.filter(f => changedSet.has(f));

  const sharedFile = `${OPS}${SHARED_PARAMS_FILE}`;
  const opJson = op => `${opFolder(op, repo)}/op.json`;
  const before = textsAt(
    base,
    [...new Set([...ops.map(opJson), sharedFile, ...changed.filter(f => f.endsWith('.json'))])],
    repo
  );

  const paramsOf = text => (text ? (JSON.parse(text).params ?? {}) : {});
  const [sharedBefore, sharedNow] = [before.get(sharedFile), now(sharedFile)].map(paramsOf);
  const sharedChanged = name =>
    canonicalJson(sharedBefore[name] ?? null) !== canonicalJson(sharedNow[name] ?? null);

  const formats = new Set(
    formatChanges(base, path.join(repo, FORMATS), repo)
      .filter(f => f.changed)
      .map(f => f.id)
  );

  const [pinsBefore, pinsNow] = [vcpkgPins(base, repo), vcpkgPins(null, repo)];
  const portChange = portChanges(vcpkg);
  const patched = new Set(
    changedFiles(base, [OVERLAY_PORTS], repo).map(f => f.slice(OVERLAY_PORTS.length).split('/')[0])
  );

  return ops.map(op => {
    const { id, version } = op.spec;
    const folder = opFolder(op, repo);
    const entry = { id, base: null, version, reasons: [], results: [], examples: [], maybe: [] };
    const was = before.get(opJson(op));
    if (was === null) return entry;
    entry.base = JSON.parse(was).version;
    entry.formats = (op.spec.formats ?? []).filter(f => formats.has(f));

    const inFolder = changed.filter(f => f.startsWith(`${folder}/`));
    const { own, core } = included.get(op);
    const codeFiles = [...inFolder.filter(f => /\.(cpp|h|inc)$/.test(f)), ...changedOf(own)];
    entry.reasons.push(...codeFiles.map(f => `${shortName(f, folder)} changed`));
    if (libarchiveChanged && own.includes(LIBARCHIVE_USER)) {
      entry.reasons.push('libarchive changed');
    }
    entry.maybe.push(...changedOf(core).map(f => shortName(f, folder)));

    const text = now(opJson(op));
    if (opJsonButVersion(was, OP_TEXTS) !== opJsonButVersion(text, OP_TEXTS)) {
      entry.maybe.push('op.json');
    }
    // The reference, as the file has it: loadOps puts the definition in its place
    const params = JSON.parse(text).params;
    for (const p of Array.isArray(params) ? params : []) {
      if (p.shared && sharedChanged(p.shared)) {
        entry.maybe.push(`${SHARED_PARAMS_FILE}'s ${p.shared}`);
      }
    }

    // One library or several: a change of any one's version is the op's
    for (const port of [op.spec.library ?? []].flat().map(l => l.vcpkg)) {
      const versions = portChange(pinsBefore, pinsNow, port);
      if (versions) entry.reasons.push(`its library ${port} changed (${versions.join(' -> ')})`);
      else if (patched.has(port)) entry.maybe.push(`our port of its library ${port}`);
    }

    // A new or a removed file of vectors or examples changes no expectation
    for (const file of inFolder) {
      const [a, b] = [before.get(file), now(file)];
      if (!a || !b) continue;
      if (file === `${folder}/examples.json`) entry.examples.push(...changedExampleResults(a, b));
      if (/\/vectors\/.+\.json$/.test(file)) entry.results.push(...changedResults(file, a, b));
    }
    return entry;
  });
}
