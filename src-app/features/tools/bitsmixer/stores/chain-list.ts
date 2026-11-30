/**
 * Every chain the picker lists (bitsmixer-chains.md 1.7, 5.1), once per chain id, with the version a
 * click or a drop adds and where it's listed:
 * - **this BinEye's built-in chains** in their categories, BinEye's version;
 * - **the library's chains** in the *Chains* group, the library's version (scenario 1: when the
 *   document holds another version, the entry says so, and adds the library's);
 * - **the document's chains the library doesn't have** under "In this document": the user's chains
 *   and an embedded built-in chain this BinEye doesn't ship (scenario 11), the document's latest
 *   version.
 *
 * The library's place lists the same rows (its chains), and the import's list takes the same
 * origin and case words. Pure: the document's versions, the library's entries and the built-in
 * versions in, the rows out.
 */
import { isBuiltInChainId, type ChainDoc } from '@shared/format/bitsmixer/schema';
import { latestVersions } from '@shared/format/bitsmixer/chains';
import {
  keptHereOf,
  lineageOf,
  type ChainOrigin,
  type Lineage,
  type LineageSources,
} from '@shared/tools/bitsmixer/chain-lineage';
import { nestedVersions } from './builtin-versions';

export type ChainPlace = 'category' | 'library' | 'document';

export interface ListedChain {
  /** The picker's key: `chain:<id>` (what a pin keeps) */
  key: string;
  id: string;
  origin: ChainOrigin;
  place: ChainPlace;
  /** The version a click or a drop adds */
  version: ChainDoc;
  /** The versions it holds, brought in with it */
  uses: ChainDoc[];
  /** The document's own versions of this id, newest first (empty when it holds none) */
  inDocument: ChainDoc[];
  /** The document's newest version against its source, when the document holds the id */
  lineage: Lineage | null;
}

/** The picker's key of a chain */
export function chainKey(id: string): string {
  return `chain:${id}`;
}

/** A chain's versions, the newest first: those no other version descends from, then the rest */
function newestFirst(versions: readonly ChainDoc[]): ChainDoc[] {
  const latest = latestVersions(versions);
  return [...latest, ...versions.filter(v => !latest.includes(v))];
}

/**
 * The rows. `document`: the document's readable versions; `library`: the library's readable
 * chains with the versions each file embeds (null while it isn't read: the document's user chains
 * are all "in this document" until it is)
 */
export function listChains(
  document: readonly ChainDoc[],
  library: readonly { chain: ChainDoc; uses: readonly ChainDoc[] }[] | null,
  sources: LineageSources
): ListedChain[] {
  const byId = new Map<string, ChainDoc[]>();
  for (const v of document) byId.set(v.id, [...(byId.get(v.id) ?? []), v]);
  const docOf = (id: string) => newestFirst(byId.get(id) ?? []);
  const lineageFor = (versions: readonly ChainDoc[]) =>
    versions.length ? lineageOf(versions[0], sources, { keptHere: keptHereOf(versions[0]) }) : null;
  const rows: ListedChain[] = [];
  const builtIn = [...sources.builtIn.values()];
  for (const version of builtIn) {
    const inDocument = docOf(version.id);
    rows.push({
      key: chainKey(version.id),
      id: version.id,
      origin: 'builtIn',
      place: 'category',
      version,
      uses: nestedVersions(version, builtIn),
      inDocument,
      lineage: lineageFor(inDocument),
    });
  }
  for (const entry of library ?? []) {
    const { chain } = entry;
    const inDocument = docOf(chain.id);
    rows.push({
      key: chainKey(chain.id),
      id: chain.id,
      origin: 'library',
      place: 'library',
      version: chain,
      uses: nestedVersions(chain, [...entry.uses]),
      inDocument,
      lineage: lineageFor(inDocument),
    });
  }
  const listed = new Set(rows.map(r => r.id));
  for (const [id, versions] of byId) {
    if (listed.has(id)) continue;
    const inDocument = newestFirst(versions);
    const version = inDocument[0];
    rows.push({
      key: chainKey(id),
      id,
      origin: isBuiltInChainId(id) ? 'builtIn' : 'document',
      place: 'document',
      version,
      uses: nestedVersions(version, document),
      inDocument,
      lineage: lineageFor(inDocument),
    });
  }
  return rows;
}
