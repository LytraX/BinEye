/**
 * The op and chain folders under `src-shared/ops/` (or any folder laid out the same): the one
 * walker that the generators, the checks, Jest's ops module and the tests use.
 *
 * - An op folder holds `op.json`.
 * - A built-in chain's folder holds `chain.json` (bitsmixer-chains.md 2.8).
 * - A folder is one or the other, never both.
 *
 * Node's own modules only, so scripts/bitsmixer/lib/ops.mjs loads this file through Node's type
 * stripping, with no npm install and no import hooks.
 */
import fs from 'node:fs';
import path from 'node:path';

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${file}: ${(e as Error).message}`);
  }
}

const has = (dir: string, file: string) => fs.existsSync(path.join(dir, file));

/** Every folder under `opsDir` that holds an op.json, sorted by path */
export function findOpDirs(opsDir: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const sub = path.join(dir, e.name);
      if (has(sub, 'op.json')) found.push(sub);
      else walk(sub);
    }
  };
  walk(opsDir);
  return found.sort();
}

/** Every folder under `opsDir` that holds a chain.json, sorted by path. An op's folder isn't entered */
export function findChainDirs(opsDir: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const sub = path.join(dir, e.name);
      if (has(sub, 'chain.json')) found.push(sub);
      else if (!has(sub, 'op.json')) walk(sub);
    }
  };
  walk(opsDir);
  return found.sort();
}

/** A built-in chain's folder as loadChains reads it */
export interface LoadedChain {
  /** The folder's absolute path */
  dir: string;
  /** The folder, relative to the root it was found under, with forward slashes */
  rel: string;
  chain: { id: string; category?: unknown; hash?: unknown; history?: unknown } & Record<
    string,
    unknown
  >;
  definition: unknown;
  texts: unknown;
  /** vectors/*.json, sorted */
  vectors: string[];
}

/**
 * The built-in chains under `opsDir`. A chain folder has chain.json, definition.json and
 * texts.en.json, and no op.json.
 *
 * Throws on what would break their readers:
 * - a folder with op.json too;
 * - a missing file;
 * - a duplicate id;
 * - an id or a category that isn't its folder's.
 *
 * The rest is the full check's (chain-spec.ts, run by Jest).
 */
export function loadChains(opsDir: string): LoadedChain[] {
  const chains: LoadedChain[] = [];
  const ids = new Map<string, string>();
  for (const dir of findChainDirs(opsDir)) {
    const rel = path.relative(opsDir, dir).split(path.sep).join('/');
    if (has(dir, 'op.json'))
      throw new Error(`${rel}: has chain.json and op.json: a folder is a chain or an op`);
    const chain = readJson(path.join(dir, 'chain.json')) as LoadedChain['chain'];
    for (const f of ['definition.json', 'texts.en.json']) {
      if (!has(dir, f)) throw new Error(`${rel}: ${f} is missing`);
    }
    if (typeof chain?.id !== 'string') throw new Error(`${rel}: chain.json has no id`);
    const other = ids.get(chain.id);
    if (other) throw new Error(`${rel}: the id ${chain.id} is also ${other}'s`);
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
