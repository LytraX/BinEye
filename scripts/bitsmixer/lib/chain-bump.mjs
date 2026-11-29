// The version check's chain rule (bitsmixer-chains.md 2.8): a built-in chain has no version
// number; a release changes its hash. A chain whose definition changed against the base must have
// the base's hash first in its `history`, so a document holding the base's version is told it's
// "newer in BinEye", never "both changed".
//
// "Changed" is by the definition's hash, computed with the page's code from the base's
// definition.json and the tree's: a change to the card, the texts or the layout (positions, the
// viewport, the ports' names and order) keeps the hash, and needs nothing.
import path from 'node:path';
import { git } from './changes.mjs';
import { REPO } from './ops.mjs';
import { importRepo } from './ts-hooks.mjs';

const { hashChain } = await importRepo('src-shared/typescript/format/bitsmixer/chains.ts');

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
    if (!was.ok || !wasDef.ok) return { id, ok: true, line: `${id}: new since ${base}` };
    const baseChain = JSON.parse(was.out);
    const before = hashChain(JSON.parse(wasDef.out));
    const now = hashChain(c.definition);
    if (before === now)
      return { id, ok: true, line: `${id}: unchanged definition (${c.chain.hash})` };
    const reasons = [];
    if (c.chain.hash === baseChain.hash) reasons.push(`chain.json's hash is still the base's`);
    if (c.chain.history?.[0] !== baseChain.hash)
      reasons.push(`its history doesn't start with the base's hash ${baseChain.hash}`);
    if (reasons.length)
      return {
        id,
        ok: false,
        line: `${id}: FAIL: its definition changed against ${base}, but ${reasons.join('; ')}`,
      };
    return {
      id,
      ok: true,
      line: `${id}: ${baseChain.hash} -> ${c.chain.hash}, the base's hash first in its history`,
    };
  });
}
