#!/usr/bin/env node
// The hash of each built-in chain's definition (bitsmixer-chains.md 2.1, 2.8), computed with the
// page's code (src-shared/typescript/format/bitsmixer/chains.ts), against the one its chain.json
// records:
//
//   node scripts/bitsmixer/hash-chains.mjs [--ops <dir>] [--write]
//
// --ops: the folder of chain folders (default src-shared/ops). --write records the computed hashes:
// chain.json's `hash`, and in definition.json each nested built-in chain's `hash`, inner chains
// first. It never touches `history`: the base's hash (the one chain.json had before the change)
// goes there by hand, newest first, as the version check (check-version-bump.mjs) asks.
//
// The folders are read together as a document reads its entries (chain-spec.ts'
// readBuiltInChains): a nested built-in chain is first named by the hash its own chain.json records,
// then the reader rehashes each definition after the chains inside it. Each definition is parsed
// with the document's schema before it's hashed. A folder that can't be hashed (a file that isn't
// JSON, a missing id, a malformed definition, a cycle, a chain inside it that can't be hashed) is
// one FAIL line naming its folder and its file, and the exit status is 1, written or not.
import fs from 'node:fs';
import path from 'node:path';
import { loadChains, loadOps, OPS_DIR, REPO } from './lib/ops.mjs';
import { parseArgs } from './lib/toolchain.mjs';
import { importRepo } from './lib/ts-hooks.mjs';

const { opCatalog, readBuiltInChains } = await importRepo(
  'src-shared/typescript/tools/bitsmixer/chain-spec.ts'
);

const a = parseArgs();
const root = path.resolve(a.ops ?? OPS_DIR);
const write = Boolean(a.write);
const prettier = write ? await import('prettier') : null;

async function writeJson(file, value) {
  const options = (await prettier.resolveConfig(file)) ?? {};
  fs.writeFileSync(
    file,
    await prettier.format(JSON.stringify(value), { ...options, filepath: file })
  );
}

const relOf = p => path.relative(REPO, p).split(path.sep).join('/');
let failed = 0;
const fail = (folder, why) => {
  failed++;
  console.log(`${folder}: FAIL: ${why}`);
};

const problems = [];
const chains = loadChains(root, problems);
for (const p of problems) {
  const cut = p.indexOf(': ');
  fail(relOf(path.join(root, p.slice(0, cut))), p.slice(cut + 2));
}

// Each nested built-in chain named by the hash its folder records, so the reader finds it after an
// edit inside it; the reader then gives each the hash its definition has now
const recorded = new Map(chains.map(c => [c.chain.id, c.chain.hash]));
const nodesOf = def => (Array.isArray(def?.sheet?.nodes) ? def.sheet.nodes : []);
const named = chains.map(c => {
  const was = new Map();
  for (const node of nodesOf(c.definition)) {
    if (node?.type !== 'chain' || !recorded.has(node.chain)) continue;
    was.set(node.id, node.hash);
    node.hash = recorded.get(node.chain);
  }
  return was;
});

const ops = opCatalog(loadOps().map(o => o.spec));
const { results } = readBuiltInChains(chains, ops);
let differ = 0;
for (const [k, c] of chains.entries()) {
  const rel = relOf(c.dir);
  const result = results[k];
  if ('problem' in result) {
    fail(rel, result.problem);
    continue;
  }
  const def = result.definition;
  // The nested instances' hashes as the reader resolved them
  const resolved = new Map(
    def.sheet.nodes.filter(n => n.type === 'chain').map(n => [n.id, n.hash])
  );
  let changed = false;
  for (const node of nodesOf(c.definition)) {
    if (!named[k].has(node.id)) continue;
    node.hash = resolved.get(node.id) ?? node.hash;
    if (node.hash !== named[k].get(node.id)) changed = true;
  }
  if (def.hash !== c.chain.hash || changed) {
    differ++;
    console.log(
      `${rel}: ${c.chain.hash} -> ${def.hash}${changed ? ' (a nested chain changed)' : ''}`
    );
    if (write) {
      if (changed) await writeJson(path.join(c.dir, 'definition.json'), c.definition);
      await writeJson(path.join(c.dir, 'chain.json'), { ...c.chain, hash: def.hash });
    }
  } else {
    console.log(`${rel}: ${def.hash}`);
  }
}
console.log(
  `${chains.length + problems.length} chains, ${differ} ${write ? 'written' : 'not as recorded'}${differ && !write ? ' (--write records them)' : ''}${failed ? `, ${failed} that can't be hashed` : ''}`
);
process.exit(failed || (differ && !write) ? 1 : 0);
