// The version check's chain rule (bitsmixer-chains.md 2.8): a built-in chain has no version
// number; a release changes its hash. A chain whose definition changed against the base must have
// the base's hash first in its `history`, so a document holding the base's version is told it's
// "newer in BinEye", never "both changed".
//
// "Changed" is by the definition's hash, computed with the page's code from the base's
// definition.json and the tree's: a change to the card, the texts or the layout (positions, the
// viewport, the ports' names and order) keeps the hash, and needs nothing.
//
// Both definitions are parsed with the document's schema before they're hashed: a malformed one,
// the base's or the tree's, is a FAIL verdict naming the folder, the file and the field.
//
// The base is the last release, as for an op's version, and a document only ever holds a hash a
// release shipped. So the history holds released hashes only: the base's hash and the ones in the
// base's own history, all of them: a document can hold any. A hash a chain had between two releases
// isn't one, and a chain new since the base has none.
import path from 'node:path';
import { git } from './changes.mjs';
import { loadChains, REPO } from './ops.mjs';
import { importRepo } from './ts-hooks.mjs';

const { hashChain } = await importRepo('src-shared/typescript/format/bitsmixer/chains.ts');
const { parseChainEntry } = await importRepo('src-shared/typescript/tools/bitsmixer/chain-spec.ts');

/** A file's JSON, or the reason it isn't JSON */
function json(text) {
  try {
    return { value: JSON.parse(text) };
  } catch (e) {
    return { problem: e.message };
  }
}

/**
 * The verdicts of every chain folder under `opsDir` against `base`: a folder loadChains can't take
 * (a file that isn't JSON, a missing id, a folder with op.json too) is a FAIL line naming it and
 * its file, and the others get chainBumps' verdicts
 */
export function chainVerdicts(base, opsDir, repo = REPO) {
  const problems = [];
  const chains = loadChains(opsDir, problems);
  const failed = problems.map(p => {
    const cut = p.indexOf(': ');
    const rel = path
      .relative(repo, path.join(opsDir, p.slice(0, cut)))
      .split(path.sep)
      .join('/');
    return { id: rel, ok: false, line: `${rel}: FAIL: ${p.slice(cut + 2)}` };
  });
  return [...failed, ...chainBumps(base, chains, repo)];
}

/**
 * Each chain's verdict against `base`: { id, ok, line }. `chains` are loadChains' (the tree's);
 * `repo` is the git repository they're in
 */
export function chainBumps(base, chains, repo = REPO) {
  return chains.map(c => {
    const id = c.chain.id;
    const rel = path.relative(repo, c.dir).split(path.sep).join('/');
    const show = file => git(['show', `${base}:${rel}/${file}`], repo);
    const was = show('chain.json');
    const wasDef = show('definition.json');
    const history = Array.isArray(c.chain.history) ? c.chain.history : [];
    if (!was.ok || !wasDef.ok) {
      return history.length
        ? {
            id,
            ok: false,
            line: `${id}: FAIL: new since ${base}, but its history holds ${history.join(', ')}: no release had it, so the history must be empty`,
          }
        : { id, ok: true, line: `${id}: new since ${base}` };
    }
    const fail = why => ({ id, ok: false, line: `${id}: FAIL: ${rel}: ${why}` });
    const baseChain = json(was.out);
    if ('problem' in baseChain) return fail(`the base's chain.json: ${baseChain.problem}`);
    const baseDef = json(wasDef.out);
    if ('problem' in baseDef) return fail(`the base's definition.json: ${baseDef.problem}`);
    // The base's chain.json for its hash alone: a field added to chain.json later never
    // refuses an older base
    const wasRead = parseChainEntry(baseChain.value, baseDef.value, { baseOf: id });
    if ('problem' in wasRead) return fail(`the base's ${wasRead.problem}`);
    const nowRead = parseChainEntry(c.chain, c.definition);
    if ('problem' in nowRead) return fail(nowRead.problem);
    const before = hashChain(wasRead.entry);
    const now = hashChain(nowRead.entry);
    const baseHash = baseChain.value.hash;
    const released = new Set([...(baseChain.value.history ?? []), baseHash]);
    const unreleased = history.filter(h => !released.has(h));
    const lost = (baseChain.value.history ?? []).filter(h => !history.includes(h));
    const historyFaults = [];
    if (unreleased.length)
      historyFaults.push(`its history holds ${unreleased.join(', ')}, which no release had`);
    if (lost.length) historyFaults.push(`its history lost ${lost.join(', ')}, which a release had`);
    if (before === now) {
      return historyFaults.length
        ? {
            id,
            ok: false,
            line: `${id}: FAIL: its definition is ${base}'s, but ${historyFaults.join('; ')}`,
          }
        : { id, ok: true, line: `${id}: unchanged definition (${c.chain.hash})` };
    }
    const reasons = [];
    if (c.chain.hash === baseHash) reasons.push(`chain.json's hash is still the base's`);
    if (c.chain.history?.[0] !== baseHash)
      reasons.push(`its history doesn't start with the base's hash ${baseHash}`);
    reasons.push(...historyFaults);
    if (reasons.length)
      return {
        id,
        ok: false,
        line: `${id}: FAIL: its definition changed against ${base}, but ${reasons.join('; ')}`,
      };
    return {
      id,
      ok: true,
      line: `${id}: ${baseHash} -> ${c.chain.hash}, the base's hash first in its history`,
    };
  });
}
