// The built-in chains' vectors as the engine's test runner takes them (bitsmixer-chains.md 2.8):
// each chain's graph form, made by the page's own projection
// (src-shared/typescript/tools/bitsmixer/projection), and its vectors files' cases.
//
// The chains are loadChains' under each root. They're read together as a document reads its
// entries (readChains), so a nested instance resolves to another of these folders by id and hash.
// The runner (chain_vectors.cpp) parses the forms with the engine's own reader; it walks no folder
// and builds no graph form of its own.
import fs from 'node:fs';
import path from 'node:path';
import { loadChains, loadOps, REPO } from './ops.mjs';
import { importRepo } from './ts-hooks.mjs';

const { builtInChainEntry } = await importRepo(
  'src-shared/typescript/tools/bitsmixer/chain-entry.ts'
);
const { readChains } = await importRepo('src-shared/typescript/format/bitsmixer/chains.ts');
const { projectDefinition } = await importRepo(
  'src-shared/typescript/tools/bitsmixer/projection/index.ts'
);
const { loadEncoding } = await importRepo(
  'src-shared/typescript/tools/bitsmixer/encodings/encodings.ts'
);

const fields = v => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : {});
const sheetNodes = def => (Array.isArray(fields(fields(def).sheet).nodes) ? def.sheet.nodes : []);

/** The ops a definition names (its op nodes, its wires' converters) and the chains inside it, by id */
function namesOf(def) {
  const ops = new Set();
  const chains = new Set();
  for (const n of sheetNodes(def)) {
    const node = fields(n);
    if (node.type === 'op' && typeof node.op === 'string') ops.add(node.op);
    if (node.type === 'chain' && typeof node.chain === 'string') chains.add(node.chain);
  }
  const converted = fields(fields(def).sheet).convertedEdges;
  for (const e of Array.isArray(converted) ? converted : []) {
    const op = fields(fields(e).converter).op;
    if (typeof op === 'string') ops.add(op);
  }
  return { ops, chains };
}

/** A notice of the document reader as one line: its key's last part and its values */
function noticeLine(notice) {
  const code = notice.key.slice(notice.key.lastIndexOf('.') + 1);
  const values = Object.entries(notice.values ?? {}).map(([k, v]) => `${k} ${v}`);
  return values.length ? `${code} (${values.join(', ')})` : code;
}

/**
 * The plan: { chains: { <hash>: <graph form> }, runs: [{ id, rel, hash, inputs, outputs, files }] }.
 *
 * - `op`: only the chains that use it, directly or through a chain inside them.
 * - `chain`: only that chain.
 * - Neither: every chain.
 *
 * Only the selected chains, and the chains inside them, are projected. A chain that can't be read
 * or projected has `problem` in its run and no form; the runner counts it as a failure.
 * `toRunner` turns a path into the runner's spelling.
 */
export async function chainPlan(roots, { op, chain, toRunner = p => p } = {}) {
  const loaded = roots.flatMap(root => loadChains(root));
  const byId = new Map(loaded.map((c, k) => [c.chain.id, k]));
  if (chain && !byId.has(chain)) throw new Error(`no built-in chain ${chain}`);
  const names = loaded.map(c => namesOf(c.definition));

  // Uses `op`, directly or through a chain inside it
  const usesOp = new Map();
  const uses = (k, trail = new Set()) => {
    if (usesOp.has(k)) return usesOp.get(k);
    if (trail.has(k)) return false;
    trail.add(k);
    const n = names[k];
    const yes =
      n.ops.has(op) || [...n.chains].some(id => byId.has(id) && uses(byId.get(id), trail));
    usesOp.set(k, yes);
    return yes;
  };
  const selected = loaded
    .map((_, k) => k)
    .filter(k => (chain ? loaded[k].chain.id === chain : op ? uses(k) : true));

  // The selected chains and every chain inside them: the runner's instance needs their forms
  const needed = new Set();
  const add = k => {
    if (needed.has(k)) return;
    needed.add(k);
    for (const id of names[k].chains) if (byId.has(id)) add(byId.get(id));
  };
  selected.forEach(add);

  const ops = loadOps();
  const specs = new Map(ops.map(o => [o.spec.id, o.spec]));
  const specOf = id => specs.get(id);
  const entries = loaded.map(c => builtInChainEntry(c.chain, c.definition, c.texts));
  const isEffectOp = id => specs.get(id)?.purity === 'effect' || specs.get(id)?.shape === 'effect';
  const read = readChains(entries, { isEffectOp });

  const chains = {};
  const problems = new Map();
  for (const k of [...needed].sort((a, b) => a - b)) {
    const entry = read.entries[k];
    if (!('definition' in entry)) {
      problems.set(k, `definition.json is refused: ${noticeLine(entry.reason)}`);
      continue;
    }
    const def = entry.definition;
    try {
      // A text constant in an encoding loaded on demand (the CJK tables) needs its table first
      for (const s of def.sources) if (s.form === 'text') await loadEncoding(s.encoding);
      chains[def.hash] = projectDefinition(def, read, specOf);
    } catch (e) {
      problems.set(k, `its graph form: ${e.message}`);
    }
  }

  const runs = selected.map(k => {
    const c = loaded[k];
    const entry = read.entries[k];
    const run = {
      id: c.chain.id,
      rel: path.relative(REPO, c.dir).split(path.sep).join('/'),
      hash: 'definition' in entry ? entry.definition.hash : String(c.chain.hash),
      inputs: {},
      outputs: [],
      files: [],
    };
    if (problems.has(k)) return { ...run, problem: problems.get(k) };
    for (const n of entry.definition.sheet.nodes) {
      if (n.type === 'chainInput') run.inputs[n.port] = n.valueType;
    }
    run.outputs = entry.definition.outputs.map(o => o.port);
    for (const file of c.vectors) {
      const rel = path.relative(REPO, file).split(path.sep).join('/');
      let doc;
      try {
        doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (e) {
        return { ...run, problem: `${rel}: ${e.message}` };
      }
      run.files.push({ file: rel, dir: toRunner(path.dirname(file)), ...doc });
    }
    return run;
  });
  return { chains, runs };
}
