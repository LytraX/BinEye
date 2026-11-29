// The built-in chains' vectors as the engine's test runner takes them (bitsmixer-chains.md 2.8):
// each chain's graph form, made by the page's own projection
// (src-shared/typescript/tools/bitsmixer/projection), and its vectors files' cases.
//
// The chains are loadChains' under each root, read together as a document reads its entries
// (chain-spec.ts' readBuiltInChains), so a nested instance resolves to another of these folders by
// id and hash. The runner (chain_vectors.cpp) parses the forms with the engine's own reader; it
// walks no folder and builds no graph form of its own.
import fs from 'node:fs';
import path from 'node:path';
import { loadChains, loadOps, REPO } from './ops.mjs';
import { importRepo } from './ts-hooks.mjs';

const { nestedChains, opCatalog, readBuiltInChains } = await importRepo(
  'src-shared/typescript/tools/bitsmixer/chain-spec.ts'
);
const { projectDefinition } = await importRepo(
  'src-shared/typescript/tools/bitsmixer/projection/index.ts'
);
const { loadEncoding } = await importRepo(
  'src-shared/typescript/tools/bitsmixer/encodings/encodings.ts'
);

const relOf = p => path.relative(REPO, p).split(path.sep).join('/');

/** Whether the form of `hash`, or of a chain inside it, has an op node of `op` */
function formUses(chains, hash, op, trail = new Set()) {
  const form = chains[hash];
  if (!form || trail.has(hash)) return false;
  trail.add(hash);
  return Object.values(form.nodes).some(
    n =>
      (n.type === 'op' && n.op === op) ||
      (n.type === 'chain' && formUses(chains, n.chain, op, trail))
  );
}

/**
 * The plan: { chains: { <hash>: <graph form> }, runs: [{ id, rel, hash, inputs, outputs, files }] },
 * or { error } for a selection that names no chain.
 *
 * - `chain`: that chain; only it and the chains inside it are projected.
 * - `op` (without `chain`): the chains whose graph form, or a nested chain's, runs the op: the
 *   ops of the sheet and the ones the projection adds (a List input's, a Tree pin's, a Check's,
 *   a converter's, a renamed op's new id). Every chain is projected to tell.
 * - Neither: every chain.
 *
 * A folder that can't be loaded, read or projected is a run with `problem` and no form, whatever
 * the selection: the runner counts it as a failure, naming the folder and the file. `toRunner`
 * turns a path into the runner's spelling.
 */
export async function chainPlan(roots, { op, chain, toRunner = p => p } = {}) {
  const loaded = [];
  const failed = [];
  const firstOf = new Map(); // id -> folder
  for (const root of roots) {
    const problems = [];
    for (const c of loadChains(root, problems)) {
      const rel = relOf(c.dir);
      const other = firstOf.get(c.chain.id);
      if (other) failed.push({ rel, problem: `chain.json's id ${c.chain.id} is also ${other}'s` });
      else {
        firstOf.set(c.chain.id, rel);
        loaded.push({ ...c, rel });
      }
    }
    for (const p of problems) {
      const cut = p.indexOf(': ');
      failed.push({ rel: `${relOf(root)}/${p.slice(0, cut)}`, problem: p.slice(cut + 2) });
    }
  }
  const at = new Map(loaded.map((c, k) => [c.chain.id, k]));
  if (chain && !at.has(chain)) return { error: `no built-in chain ${chain}` };

  const specs = loadOps().map(o => o.spec);
  const specOf = id => specs.find(s => s.id === id);
  const { read, results } = readBuiltInChains(loaded, opCatalog(specs));

  const chains = {};
  const problems = new Map();
  const project = async k => {
    const result = results[k];
    if ('problem' in result) return problems.set(k, result.problem);
    const def = result.definition;
    if (chains[def.hash]) return;
    try {
      // A text constant in an encoding loaded on demand (the CJK tables) needs its table first
      for (const s of def.sources) if (s.form === 'text') await loadEncoding(s.encoding);
      chains[def.hash] = projectDefinition(def, read, specOf);
    } catch (e) {
      problems.set(k, `its graph form: ${e.message}`);
    }
  };

  let selected;
  if (chain) {
    // The chain and the chains inside it, as the reader resolved them
    const needed = new Set();
    const add = k => {
      if (needed.has(k)) return;
      needed.add(k);
      const r = results[k];
      if (!('definition' in r)) return;
      for (const entry of nestedChains(read, r.definition).values()) {
        const n = read.entries.indexOf(entry);
        if (n >= 0) add(n);
      }
    };
    add(at.get(chain));
    for (const k of needed) await project(k);
    selected = [at.get(chain)];
  } else {
    for (let k = 0; k < loaded.length; k++) await project(k);
    selected = loaded
      .map((_, k) => k)
      .filter(k => {
        if (!op || problems.has(k)) return true;
        return formUses(chains, results[k].definition.hash, op);
      });
  }

  const runs = selected.map(k => {
    const c = loaded[k];
    const result = results[k];
    const run = {
      id: c.chain.id,
      rel: c.rel,
      hash: 'definition' in result ? result.definition.hash : String(c.chain.hash),
      inputs: {},
      outputs: [],
      files: [],
    };
    if (problems.has(k)) return { ...run, problem: problems.get(k) };
    for (const n of result.definition.sheet.nodes) {
      if (n.type === 'chainInput') run.inputs[n.port] = n.valueType;
    }
    run.outputs = result.definition.outputs.map(o => o.port);
    for (const file of c.vectors) {
      const rel = relOf(file);
      let doc;
      try {
        doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (e) {
        return { ...run, problem: `vectors/${path.basename(file)} isn't JSON: ${e.message}` };
      }
      run.files.push({ file: rel, dir: toRunner(path.dirname(file)), ...doc });
    }
    return run;
  });
  // A folder no reader could take fails every run
  for (const f of failed) runs.push({ id: f.rel, rel: f.rel, hash: '', problem: f.problem });
  // The runner gets the forms its runs reach: theirs and the chains' inside them
  const kept = {};
  const keep = hash => {
    if (kept[hash] || !chains[hash]) return;
    kept[hash] = chains[hash];
    for (const n of Object.values(chains[hash].nodes)) if (n.type === 'chain') keep(n.chain);
  };
  for (const r of runs) if (!r.problem) keep(r.hash);
  return { chains: kept, runs };
}
