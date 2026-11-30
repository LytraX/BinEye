/**
 * This BinEye's built-in chains as versions (bitsmixer-chains.md 2.8, 2.5 scenarios 10 and 11):
 * the bundle's entries read with the format's reader, once. What a built-in chain in a document is
 * compared with, and what an update to BinEye's takes.
 */
import { readChains } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { chainRefOf, versionKey, type ChainRef } from '@shared/tools/bitsmixer/chain-edit';
import { builtInChains } from '@/bitsmixer/engine/builtin-chains';

let read: { entries: readonly unknown[]; byId: Map<string, ChainDoc>; all: ChainDoc[] } | null =
  null;

function versions() {
  const entries = builtInChains();
  if (read?.entries === entries) return read;
  const all: ChainDoc[] = [];
  for (const e of readChains(entries).entries) if ('definition' in e) all.push(e.definition);
  read = { entries, byId: new Map(all.map(v => [v.id, v])), all };
  return read;
}

/** Each built-in chain this BinEye ships, by id */
export function builtInVersions(): ReadonlyMap<string, ChainDoc> {
  return versions().byId;
}

/**
 * The versions a version holds, on every path, found among `pool` (a built-in chain's are other
 * built-in chains; a library entry's are its file's `uses`). What's missing is left out
 */
export function nestedVersions(version: ChainDoc, pool: readonly ChainDoc[]): ChainDoc[] {
  const byKey = new Map(pool.map(v => [versionKey(v), v]));
  const out = new Map<string, ChainDoc>();
  const walk = (v: ChainDoc) => {
    for (const n of v.sheet.nodes) {
      const ref: ChainRef | undefined = chainRefOf(n);
      if (!ref) continue;
      const key = versionKey(ref);
      const found = byKey.get(key);
      if (!found || out.has(key)) continue;
      out.set(key, found);
      walk(found);
    }
  };
  walk(version);
  return [...out.values()];
}

/** A built-in chain's version and the built-in versions it holds */
export function builtInUses(version: ChainDoc): ChainDoc[] {
  return nestedVersions(version, versions().all);
}
