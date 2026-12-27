/**
 * The op and chain folders under `src-shared/ops/` (or any folder laid out the same): the one
 * walker of the JavaScript and TypeScript code (the generators, the checks, Jest's ops module, the
 * tests and the Node oracles). The chain folders have no other. Code that can't load this module
 * reads the op folders on its own: the C++ runner's op vectors (vectors.cpp) and the Python
 * oracles.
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
 * What would break their readers is a problem naming the folder and the file:
 * - a folder with op.json too;
 * - a missing file, or one that isn't JSON;
 * - chain.json without an id, or with another folder's;
 * - an id or a category that isn't its folder's.
 *
 * Given `problems`, a folder with one is left out and its problem added, so a reader can say each
 * and go on with the rest; without it, the first problem is thrown. The rest is the full check's
 * (chain-spec.ts, run by Jest).
 */
export function loadChains(opsDir: string, problems?: string[]): LoadedChain[] {
  const chains: LoadedChain[] = [];
  const ids = new Map<string, string>();
  for (const dir of findChainDirs(opsDir)) {
    const rel = path.relative(opsDir, dir).split(path.sep).join('/');
    const problem = readChain(dir, rel, ids);
    if (typeof problem !== 'string') {
      chains.push(problem);
      continue;
    }
    if (!problems) throw new Error(problem);
    problems.push(problem);
  }
  return chains;
}

/** One chain folder, or its problem */
function readChain(dir: string, rel: string, ids: Map<string, string>): LoadedChain | string {
  if (has(dir, 'op.json'))
    return `${rel}: has chain.json and op.json: a folder is a chain or an op`;
  for (const f of ['definition.json', 'texts.en.json']) {
    if (!has(dir, f)) return `${rel}: ${f} is missing`;
  }
  const files: Record<string, unknown> = {};
  for (const f of ['chain.json', 'definition.json', 'texts.en.json']) {
    try {
      files[f] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch (e) {
      const { message } = e as Error;
      return `${rel}: ${f} isn't JSON: ${message}`;
    }
  }
  const chain = files['chain.json'] as LoadedChain['chain'];
  if (typeof chain?.id !== 'string') return `${rel}: chain.json has no id`;
  const other = ids.get(chain.id);
  if (other) return `${rel}: chain.json's id ${chain.id} is also ${other}'s`;
  ids.set(chain.id, rel);
  const category = rel.split('/')[0];
  if (chain.id.split('.')[0] !== category || chain.category !== category)
    return `${rel}: chain.json's id and category must start with the folder ${category}`;
  const vectorsDir = path.join(dir, 'vectors');
  const vectors = fs.existsSync(vectorsDir)
    ? fs
        .readdirSync(vectorsDir)
        .filter(f => f.endsWith('.json'))
        .sort()
        .map(f => path.join(vectorsDir, f))
    : [];
  return {
    dir,
    rel,
    chain,
    definition: files['definition.json'],
    texts: files['texts.en.json'],
    vectors,
  };
}
