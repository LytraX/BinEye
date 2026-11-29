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
// Each definition is parsed with the document's schema before it's hashed: a malformed one is a
// FAIL line naming its folder, its file and the field, and the exit status is 1, written or not.
import fs from 'node:fs';
import path from 'node:path';
import { loadChains, OPS_DIR, REPO } from './lib/ops.mjs';
import { parseArgs } from './lib/toolchain.mjs';
import { importRepo } from './lib/ts-hooks.mjs';

const { parseChainEntry } = await importRepo('src-shared/typescript/tools/bitsmixer/chain-spec.ts');
const { hashChain } = await importRepo('src-shared/typescript/format/bitsmixer/chains.ts');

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

const chains = loadChains(root);
const byId = new Map(chains.map(c => [c.chain.id, c]));
const done = new Map(); // id -> computed hash
const visiting = new Set();
let differ = 0;
let failed = 0;

// A chain's hash after its nested chains': a nested instance names its chain's computed hash.
// null for a chain that can't be hashed (it, or a chain inside it, is malformed)
async function settle(c) {
  if (done.has(c.chain.id)) return done.get(c.chain.id);
  const rel = path.relative(REPO, c.dir).split(path.sep).join('/');
  const fail = why => {
    failed++;
    console.log(`${rel}: FAIL: ${why}`);
    done.set(c.chain.id, null);
    return null;
  };
  if (visiting.has(c.chain.id)) return fail('it contains itself');
  visiting.add(c.chain.id);
  let changed = false;
  const nodes = Array.isArray(c.definition?.sheet?.nodes) ? c.definition.sheet.nodes : [];
  for (const node of nodes) {
    if (node?.type !== 'chain' || !byId.has(node.chain)) continue;
    const hash = await settle(byId.get(node.chain));
    if (hash === null) {
      visiting.delete(c.chain.id);
      return fail(`node ${node.id} holds ${node.chain}, which can't be hashed`);
    }
    if (node.hash !== hash) {
      node.hash = hash;
      changed = true;
    }
  }
  visiting.delete(c.chain.id);
  const parsed = parseChainEntry(c.chain, c.definition);
  if ('problem' in parsed) return fail(parsed.problem);
  const hash = hashChain(parsed.entry);
  if (hash !== c.chain.hash || changed) {
    differ++;
    console.log(`${rel}: ${c.chain.hash} -> ${hash}${changed ? ' (a nested chain changed)' : ''}`);
    if (write) {
      if (changed) await writeJson(path.join(c.dir, 'definition.json'), c.definition);
      await writeJson(path.join(c.dir, 'chain.json'), { ...c.chain, hash });
    }
  } else {
    console.log(`${rel}: ${hash}`);
  }
  done.set(c.chain.id, hash);
  return hash;
}

for (const c of chains) await settle(c);
console.log(
  `${chains.length} chains, ${differ} ${write ? 'written' : 'not as recorded'}${differ && !write ? ' (--write records them)' : ''}${failed ? `, ${failed} malformed` : ''}`
);
process.exit(failed || (differ && !write) ? 1 : 0);
