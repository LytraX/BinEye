// Loads BitsMixer's op folders (src-shared/ops/<category>/<name>/), for the generators and the
// checks. Dependency-free on purpose: CMake runs the generators with plain Node, before any
// npm install. The full spec check (zod) is src-shared/typescript/tools/bitsmixer/op-spec.ts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInt } from '../../../src-shared/typescript/format/common/int-value.ts';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const OPS_DIR = path.join(REPO, 'src-shared', 'ops');

export function loadFormatIds() {
  const table = fs.readFileSync(
    path.join(REPO, 'src-shared/cpp/bineye/detect/formats.inc'),
    'utf8'
  );
  return Array.from(table.matchAll(/^FORMAT\("([a-z0-9+-]+)"/gm), m => m[1]);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${path.relative(REPO, file)}: ${e.message}`);
  }
}

/** Every folder under `opsDir` that holds an op.json, sorted by path */
export function findOpDirs(opsDir = OPS_DIR) {
  const found = [];
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const sub = path.join(dir, e.name);
      if (fs.existsSync(path.join(sub, 'op.json'))) found.push(sub);
      else walk(sub);
    }
  };
  walk(opsDir);
  return found.sort();
}

/**
 * The ops: { dir, rel, spec, texts, sources, vectors }. Throws on what would break the generated
 * code: a missing texts file, a duplicate id, an id whose category isn't its folder's, a folder
 * that's a chain's too (chain.json). A folder without op.json isn't an op: a chain's is read by
 * loadChains.
 */
/**
 * An int parameter's default, min or max as a BigInt, by Words' readInt
 * (src-shared/typescript/format/common/int-value.ts): a safe JSON integer, or a decimal, 0x, 0b
 * or 0o string, as documents write integers. Throws for anything else, and for a JSON number past
 * 2^53 (readInt takes none: it isn't exact in every reader, so op.json writes it as a string)
 */
export function intOfSpec(v, what) {
  const n = readInt(v);
  if (n === null) throw new Error(`${what}: not an integer (past 2^53, a string such as "0x…")`);
  return n;
}

export function loadOps(opsDir = OPS_DIR, { exclude = [] } = {}) {
  const ops = [];
  const ids = new Map();
  const formatIds = new Set(loadFormatIds());
  const shared = loadSharedParams(opsDir);
  for (const dir of findOpDirs(opsDir)) {
    const rel = path.relative(opsDir, dir).split(path.sep).join('/');
    if (fs.existsSync(path.join(dir, 'chain.json')))
      throw new Error(`${rel}: has op.json and chain.json: a folder is an op or a chain`);
    const spec = resolveSharedParams(readJson(path.join(dir, 'op.json')), shared, rel);
    if (exclude.includes(spec.id)) continue;
    const textsFile = path.join(dir, 'texts.en.json');
    if (!fs.existsSync(textsFile)) throw new Error(`${rel}: texts.en.json is missing`);
    const texts = readJson(textsFile);
    if (typeof spec.id !== 'string') throw new Error(`${rel}: op.json has no id`);
    if (ids.has(spec.id))
      throw new Error(`${rel}: the id ${spec.id} is also ${ids.get(spec.id)}'s`);
    ids.set(spec.id, rel);
    const readIds = Array.isArray(spec.reads)
      ? spec.reads.map(read => (typeof read === 'string' ? read : read?.id))
      : [];
    if (
      spec.reads !== undefined &&
      (!Array.isArray(spec.reads) ||
        !spec.reads.length ||
        new Set(readIds).size !== readIds.length ||
        readIds.some(id => !formatIds.has(id)))
    )
      throw new Error(`${rel}: reads must list distinct IDs from the format catalog`);
    // A parameter's unit: only the page reads it (its field reads sizes), so it's
    // checked here and left in the spec; the engine's table ignores it
    for (const p of spec.params ?? []) {
      if (p.unit !== undefined && (p.unit !== 'bytes' || p.type !== 'int')) {
        throw new Error(`${rel}: param ${p.id}: the unit "bytes" is an int param's only`);
      }
      // An int's default, min and max: a safe JSON integer, or past 2^53 a string of
      // an integer as documents write one (decimal, 0x, 0b, 0o), never a JSON number past 2^53
      if (p.type === 'int') {
        for (const k of ['default', 'min', 'max']) {
          if (p[k] !== undefined) intOfSpec(p[k], `${rel}: param ${p.id}'s ${k}`);
        }
      }
    }
    const category = rel.split('/')[0];
    if (spec.id.split('.')[0] !== category || spec.category !== category) {
      throw new Error(`${rel}: the id and the category must start with the folder ${category}`);
    }
    const sources = fs
      .readdirSync(dir)
      .filter(f => /\.(cpp|h)$/.test(f))
      .map(f => path.join(dir, f));
    const vectorsDir = path.join(dir, 'vectors');
    const vectors = fs.existsSync(vectorsDir)
      ? fs
          .readdirSync(vectorsDir)
          .filter(f => f.endsWith('.json'))
          .sort()
          .map(f => path.join(vectorsDir, f))
      : [];
    ops.push({
      dir,
      rel,
      spec: expandVariadic(spec),
      texts: expandVariadicTexts(spec, texts),
      sources,
      vectors,
    });
  }
  return ops;
}

/** Every folder under `opsDir` that holds a chain.json (a built-in chain), sorted by path */
export function findChainDirs(opsDir = OPS_DIR) {
  const found = [];
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const sub = path.join(dir, e.name);
      if (fs.existsSync(path.join(sub, 'chain.json'))) found.push(sub);
      else if (!fs.existsSync(path.join(sub, 'op.json'))) walk(sub);
    }
  };
  walk(opsDir);
  return found.sort();
}

/**
 * The built-in chains (bitsmixer-chains.md 2.8): { dir, rel, chain, definition, texts, vectors }.
 * A chain folder has chain.json, definition.json and texts.en.json, and no op.json. Throws on
 * what would break what reads them: a folder with op.json too, a missing file, a duplicate id, an
 * id whose category isn't its folder's. The rest is the full check's
 * (src-shared/typescript/tools/bitsmixer/chain-spec.ts, run by Jest)
 */
export function loadChains(opsDir = OPS_DIR) {
  const chains = [];
  const ids = new Map();
  for (const dir of findChainDirs(opsDir)) {
    const rel = path.relative(opsDir, dir).split(path.sep).join('/');
    if (fs.existsSync(path.join(dir, 'op.json')))
      throw new Error(`${rel}: has chain.json and op.json: a folder is a chain or an op`);
    const chain = readJson(path.join(dir, 'chain.json'));
    for (const f of ['definition.json', 'texts.en.json']) {
      if (!fs.existsSync(path.join(dir, f))) throw new Error(`${rel}: ${f} is missing`);
    }
    if (typeof chain.id !== 'string') throw new Error(`${rel}: chain.json has no id`);
    if (ids.has(chain.id))
      throw new Error(`${rel}: the id ${chain.id} is also ${ids.get(chain.id)}'s`);
    ids.set(chain.id, rel);
    const category = rel.split('/')[0];
    if (chain.id.split('.')[0] !== category || chain.category !== category) {
      throw new Error(`${rel}: the id and the category must start with the folder ${category}`);
    }
    const vectorsDir = path.join(dir, 'vectors');
    const vectors = fs.existsSync(vectorsDir)
      ? fs
          .readdirSync(vectorsDir)
          .filter(f => f.endsWith('.json'))
          .sort()
          .map(f => path.join(vectorsDir, f))
      : [];
    chains.push({
      dir,
      rel,
      chain,
      definition: readJson(path.join(dir, 'definition.json')),
      texts: readJson(path.join(dir, 'texts.en.json')),
      vectors,
    });
  }
  return chains;
}

/** The parameters several ops share (`shared-params.json` at the ops' root), by name */
export const SHARED_PARAMS_FILE = 'shared-params.json';
export function loadSharedParams(opsDir = OPS_DIR) {
  const file = path.join(opsDir, SHARED_PARAMS_FILE);
  return fs.existsSync(file) ? (readJson(file).params ?? {}) : {};
}

/**
 * An op.json's params with each shared one's reference (`{ "id", "shared": "<name>" }`, as Most
 * output's) replaced by its definition under the op's id. op-spec.ts's
 * `resolveSharedParams` is the same for the page and Jest (this file can't import TypeScript)
 */
export function resolveSharedParams(spec, shared, rel = spec.id) {
  if (!Array.isArray(spec.params) || !spec.params.some(p => 'shared' in p)) return spec;
  const params = spec.params.map(p => {
    if (!('shared' in p)) return p;
    const def = shared[p.shared];
    if (!def) throw new Error(`${rel}: no shared parameter "${p.shared}" (${SHARED_PARAMS_FILE})`);
    const extra = Object.keys(p).filter(k => k !== 'id' && k !== 'shared');
    if (extra.length) {
      throw new Error(`${rel}: a shared parameter has only its id (${extra.join(', ')} given)`);
    }
    return { id: p.id, ...def };
  });
  return { ...spec, params };
}

/**
 * A variadic input (the Check monitor's summary: `{ id: "row", variadic: { min, max } }`)
 * as the ports it stands for: `row1` .. `row<max>`, each a copy of it, optional past `min`. Every
 * reader of the ops (the op table, the texts module, the page's specs) sees these, so the engine
 * needs nothing of its own for them
 */
export function expandVariadic(spec) {
  if (!spec.inputs?.some(p => p.variadic)) return spec;
  const inputs = [];
  for (const p of spec.inputs) {
    if (!p.variadic) {
      inputs.push(p);
      continue;
    }
    const { variadic, ...port } = p;
    for (let k = 1; k <= variadic.max; ++k) {
      inputs.push({ ...port, id: `${p.id}${k}`, ...(k > variadic.min ? { optional: true } : {}) });
    }
  }
  return { ...spec, inputs };
}

/** The texts of a variadic input's ports: its label and tooltip, the label numbered */
export function expandVariadicTexts(spec, texts) {
  const variadic = (spec.inputs ?? []).filter(p => p.variadic);
  if (!variadic.length || !texts?.ports) return texts;
  const ports = { ...texts.ports };
  for (const p of variadic) {
    const t = ports[p.id];
    if (!t) continue;
    delete ports[p.id];
    for (let k = 1; k <= p.variadic.max; ++k)
      ports[`${p.id}${k}`] = { ...t, label: `${t.label} ${k}` };
  }
  return { ...texts, ports };
}

export function loadEngineTexts(opsDir = OPS_DIR) {
  return readJson(path.join(opsDir, 'engine.texts.en.json'));
}

/** The C++ namespace of an op: its id with dots and dashes as underscores */
export function cppName(id) {
  return id.replace(/[.-]/g, '_');
}

/** A bytes literal ({ hex }, { text }, { base64 }) as bytes */
export function literalBytes(v) {
  if ('hex' in v) return Buffer.from(v.hex, 'hex');
  if ('text' in v) return Buffer.from(v.text, 'utf8');
  if ('base64' in v) return Buffer.from(v.base64, 'base64');
  throw new Error(`not a bytes literal: ${JSON.stringify(v)}`);
}

/** Writes a file only when its content changed, so the build doesn't redo what depends on it */
export function writeIfChanged(file, content) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return true;
}
