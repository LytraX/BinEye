/**
 * The picker's chain entries (bitsmixer-chains.md 5.1): one per chain the picker lists
 * (chain-list.ts), each an entry as an op's is, so the search, Quick add and drop-to-add find and
 * offer them by the same rules:
 * - a built-in chain in its category, placed among the ops by its title;
 * - the library's chains in the *Chains* group, then the document's own ones, quietly, under
 *   "In this document".
 * A click or a drop adds the entry's version (the library's, when the document holds another).
 */
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type { OpCategory } from '@/bitsmixer/engine/ops';
import { portsOf } from '@shared/tools/bitsmixer/chain-compare';
import { useTranslation } from 'react-i18next';
import { listChains, type ListedChain } from '@/bitsmixer/stores/chain-list';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { lineageSources, useLibraryStore } from '@/bitsmixer/stores/library-store';
import { builtInVersions } from '@/bitsmixer/stores/builtin-versions';
import type { LibraryEntry } from '@/bitsmixer/features/library/library';
import { chainTitle } from '@/bitsmixer/stores/chain-interface';
import { chainColor } from '@/bitsmixer/features/nodes/node-look';
import { kindSignature, type SignaturePort } from '@/bitsmixer/features/nodes/port-hover';
import { lineageText } from '@/bitsmixer/features/library/chain-row';
import { asTr, type Tr } from '@/bitsmixer/utils/tr';
import type { Entry } from './picker';

/** A chain's ports in the picker's signature, in their order; the labels when a side has several */
export function chainSignature(version: ChainDoc): {
  inputs: SignaturePort[];
  outputs: SignaturePort[];
} {
  const order = new Map(
    version.sheet.nodes.map(n => [n.id, (n as { order?: number }).order ?? 0] as const)
  );
  const ports = [...portsOf(version).values()].sort(
    (a, b) => (order.get(a.node) ?? 0) - (order.get(b.node) ?? 0)
  );
  const side = (s: 'in' | 'out') => {
    const list = ports.filter(p => p.side === s);
    return list.map(p => kindSignature(s, p.type, [p.type], list.length > 1 ? p.name : undefined));
  };
  return { inputs: side('in'), outputs: side('out') };
}

/**
 * The line under a listed chain whose document holds another version: what that one is against
 * the entry's (the entry adds the source's; scenario 1)
 */
function otherVersionNote(t: Tr, c: ListedChain): string | undefined {
  if (c.place === 'document' || !c.inDocument.length) return undefined;
  if (c.inDocument.every(v => v.hash === c.version.hash)) return undefined;
  const words = lineageText(t, c.lineage);
  return t('tools.bitsmixer.picker.chains.otherVersion', {
    words: words ?? t('tools.bitsmixer.picker.chains.anotherVersion'),
  });
}

/** A listed chain as a picker entry */
export function chainEntry(t: Tr, c: ListedChain): Entry {
  const { version } = c;
  const category = version.card.category as OpCategory | undefined;
  return {
    key: c.key,
    // A built-in chain is found by its id as an op is; a user chain's id is random, never searched
    searchId: c.origin === 'builtIn' ? version.id : '',
    title: chainTitle(version),
    aliases: version.card.aliases ?? [],
    description: version.card.description ?? '',
    note: otherVersionNote(t, c),
    node: { kind: 'chain', version, uses: c.uses },
    group: c.place === 'category' && category ? category : 'chains',
    color: chainColor(version.card as Parameters<typeof chainColor>[0]),
    chain: c,
    ...(c.place === 'document' ? { inDocument: true } : {}),
    ...chainSignature(version),
  };
}

const byTitle = (a: Entry, b: Entry) => a.title.localeCompare(b.title);

/**
 * The ops with the built-in chains among them: each chain before the first op of its category
 * whose title comes after its own, the ops keeping their order
 */
export function withBuiltInChains(ops: readonly Entry[], builtIn: readonly Entry[]): Entry[] {
  const out = [...ops];
  for (const chain of [...builtIn].sort(byTitle)) {
    let at = -1;
    let last = -1;
    out.forEach((e, i) => {
      if (e.group !== chain.group || e.searchOnly) return;
      last = i;
      if (at < 0 && e.title.localeCompare(chain.title) > 0) at = i;
    });
    out.splice(at >= 0 ? at : last >= 0 ? last + 1 : out.length, 0, chain);
  }
  return out;
}

/** The *Chains* group's entries: the library's by title, then the document's own by title */
export function chainsGroup(entries: readonly Entry[]): Entry[] {
  const library = entries.filter(e => !e.inDocument).sort(byTitle);
  const own = entries.filter(e => e.inDocument).sort(byTitle);
  return [...library, ...own];
}

let made: {
  versions: readonly ChainDoc[];
  library: readonly LibraryEntry[] | null;
  builtIn: ReadonlyMap<string, ChainDoc>;
  language: string;
  rows: ListedChain[];
  entries: Entry[];
} | null = null;

/**
 * The chains the picker lists and their entries, worked out once for every reader (the picker, the
 * sheet's Quick add and drop-to-add): again only when the document's chains, the library's entries,
 * the built-in chains or the language change. Kept by the language, not by `t`: each
 * `useTranslation` has a `t` of its own, and every one gives the language's words.
 */
export function chainEntriesOf(
  t: Tr,
  language: string,
  versions: readonly ChainDoc[],
  library: readonly LibraryEntry[] | null
): { rows: ListedChain[]; entries: Entry[] } {
  const builtIn = builtInVersions();
  if (
    made &&
    made.versions === versions &&
    made.library === library &&
    made.builtIn === builtIn &&
    made.language === language
  )
    return made;
  const rows = listChains(
    versions,
    library?.flatMap(e => (e.ok ? [{ chain: e.chain, uses: e.uses }] : [])) ?? null,
    lineageSources(library)
  );
  made = { versions, library, builtIn, language, rows, entries: rows.map(c => chainEntry(t, c)) };
  return made;
}

/** The chains the picker lists and their entries, kept fresh with the document and the library */
export function useChainEntries(): { rows: ListedChain[]; entries: Entry[] } {
  const { t, i18n } = useTranslation();
  const versions = useChainsStore(s => s.versions);
  const library = useLibraryStore(s => s.entries);
  return chainEntriesOf(asTr(t), i18n.language, versions, library);
}
