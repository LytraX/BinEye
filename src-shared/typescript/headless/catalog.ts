/**
 * What a sheet can be built of, found as the app's palette finds it: the ops, the other kinds of
 * node (Input, the views, Check, Report…) and the chains of the library on this machine. `ops` and
 * the MCP server's `find_ops` search it; the reference pages (`reference.json`, apart from the
 * script) describe each
 */
import { readLibraryFile } from '../format/bitsmixer/library';
import { chainTitle } from '../tools/bitsmixer/chain-texts';
import { NODE_ENTRIES, type EntryKind } from '../tools/bitsmixer/node-entries';
import { opEntries, type OpEntry } from '../tools/bitsmixer/op-entries';
import {
  nameRank,
  searchSidebarEntries,
  searchWords,
  type SidebarSearchEntry,
} from '../utils/sidebar-search';
import { say } from './texts';

export type CatalogKind = 'op' | 'node' | 'chain';

/** One thing found: what it is, the id to ask for its page by, and what it does in a line */
export interface CatalogItem {
  kind: CatalogKind;
  id: string;
  name: string;
  /** An op's category */
  category?: string;
  line: string;
}

/** A page of `reference.json` (scripts/docs/reference.ts, `ReferenceData`) */
export interface ReferencePage {
  address: string;
  title: string;
  id?: string;
  kind: string;
  names: readonly string[];
  line: string;
  text: string;
  sections: {
    title: string;
    fields?: {
      name: string;
      type: string;
      text: string;
      values?: string[];
      facts?: Record<string, string>;
      /** A port's or a parameter's id (`to`, the last of a run of inputs), and its values' ids */
      key?: { id: string; to?: string; values?: readonly string[] };
    }[];
    text?: string;
  }[];
}

/** The first sentence: up to a full stop that ends a word, before a space */
export function firstSentence(text: string): string {
  const end = /[^\s.]\.(\s|$)/.exec(text);
  return end ? text.slice(0, end.index + 2) : text;
}

interface Entry extends SidebarSearchEntry {
  item: CatalogItem;
}

const opItem = ({ spec, title, description }: OpEntry): CatalogItem => ({
  kind: 'op',
  id: spec.id,
  name: title,
  category: spec.category,
  line: firstSentence(description),
});

function nodeEntries(): Entry[] {
  return (Object.keys(NODE_ENTRIES) as EntryKind[]).map(kind => {
    const entry = NODE_ENTRIES[kind];
    const name = say(entry.titleKey);
    const description = say(entry.descriptionKey);
    return {
      key: `node:${kind}`,
      title: name,
      aliases: [...entry.aliases],
      description,
      searchId: kind,
      item: { kind: 'node', id: kind, name, line: firstSentence(description) },
    };
  });
}

/** The library's chains that can be read; one that can't is left out, as the app's list does */
function chainEntries(texts: readonly string[] = bineyeHost.libraryChains()): Entry[] {
  return texts.flatMap(text => {
    const read = readLibraryFile(text);
    if (!read.ok) return [];
    const { chain } = read;
    const name = chainTitle(chain);
    const description = chain.card.description ?? '';
    return [
      {
        key: `chain:${chain.id}`,
        title: name,
        aliases: [],
        description,
        searchId: chain.id,
        item: { kind: 'chain', id: chain.id, name, line: firstSentence(description) },
      },
    ];
  });
}

/**
 * Everything a search goes through, made once for a long-lived server, and again when the library's
 * chains read otherwise
 */
let searched: {
  chains: string;
  entries: (Entry | OpEntry)[];
  own: ReadonlyMap<string, CatalogItem>;
} | null = null;

function searchable(): NonNullable<typeof searched> {
  const texts = bineyeHost.libraryChains();
  const chains = texts.join('\u0000');
  if (searched?.chains === chains) return searched;
  const ops = opEntries();
  searched = {
    chains,
    entries: [...nodeEntries(), ...chainEntries(texts), ...ops],
    own: new Map(ops.filter(e => !e.searchOnly).map(e => [e.spec.id, opItem(e)])),
  };
  return searched;
}

/** What words find, each once, best first; an operation's entry stands for its op */
export function catalogFound(words: string): CatalogItem[] {
  const { entries, own } = searchable();
  const found = searchSidebarEntries(entries, words).map(entry =>
    'item' in entry ? entry.item : (own.get(entry.spec.id) as CatalogItem)
  );
  const seen = new Set<string>();
  return found.filter(item => {
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** One thing found by some of the words: those it has */
export interface RankedItem extends CatalogItem {
  /** The words it has, where it hasn't every one */
  matched?: string[];
}

/** Words shorter than this find an entry only as a whole word of its names */
const SHORT_WORD = 3;

/**
 * Whether a word starts a word in a text: "sha" in "sha-256", not in "hash". `whole`: it is the
 * whole word, "xz" in "xz decompress", not in "xzip"
 */
function startsWord(text: string, word: string, whole = false): boolean {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    const after = text[at + word.length];
    if (at > 0 && /[\p{L}\p{N}]/u.test(text[at - 1])) continue;
    if (!whole || after === undefined || !/[\p{L}\p{N}]/u.test(after)) return true;
  }
  return false;
}

/**
 * What any of the words finds, best first: by how many of them start a word of it, then by how many
 * of those are in its names rather than its text, then by how rare those words are, then as the
 * app's list ranks a name. `every` says whether the first has them all. The MCP server's ranking:
 * the app's list keeps its own search
 */
export function catalogRanked(words: string): { found: RankedItem[]; every: boolean } {
  const { entries, own } = searchable();
  const ws = searchWords(words);
  if (!ws.length) return { found: catalogAll(), every: true };
  // "a", "of" start words in almost any text: one counts as a whole word of a name ("xz", "7z"),
  // unless the short words are all there is
  const short = (w: string) =>
    [...w].length < SHORT_WORD && ws.some(o => [...o].length >= SHORT_WORD);
  const matches = entries.map(entry => {
    const names = [entry.title, entry.searchId ?? entry.key, ...entry.aliases]
      .join('\n')
      .toLowerCase();
    const text = entry.description.toLowerCase();
    const inNames = ws.filter(w => startsWord(names, w, short(w)));
    const inText = ws.filter(w => !inNames.includes(w) && !short(w) && startsWord(text, w));
    return { inNames, inText };
  });
  // A word few entries have says more of what is wanted: "crc" more than "digest"
  const weight = new Map(
    ws.map(w => [w, 1 / Math.max(1, matches.filter(({ inNames }) => inNames.includes(w)).length)])
  );
  const scored = entries.flatMap((entry, i) => {
    const { inNames, inText } = matches[i];
    const count = inNames.length + inText.length;
    if (!count) return [];
    const rank = Math.min(4, ...inNames.map(w => nameRank(entry, w)));
    const rare = inNames.reduce((sum, w) => sum + (weight.get(w) ?? 0), 0);
    return [
      { entry, i, count, inNames: inNames.length, rare, rank, matched: [...inNames, ...inText] },
    ];
  });
  scored.sort(
    (a, b) =>
      b.count - a.count || b.inNames - a.inNames || b.rare - a.rare || a.rank - b.rank || a.i - b.i
  );
  const seen = new Set<string>();
  const found: RankedItem[] = [];
  for (const { entry, count, matched } of scored) {
    const item = 'item' in entry ? entry.item : (own.get(entry.spec.id) as CatalogItem);
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(
      count < ws.length ? { ...item, matched: ws.filter(w => matched.includes(w)) } : item
    );
  }
  return { found, every: !found.length || found[0].matched === undefined };
}

/** Every op, then the other kinds of node, then the library's chains */
export function catalogAll(): CatalogItem[] {
  return [
    ...opEntries()
      .filter(e => !e.searchOnly)
      .map(opItem),
    ...nodeEntries().map(({ item }) => item),
    ...chainEntries().map(({ item }) => item),
  ];
}

export function referencePages(): ReferencePage[] {
  const text = bineyeHost.resource('reference.json');
  if (text === null) throw new Error('the program has no reference.json');
  return JSON.parse(text) as ReferencePage[];
}

/** The page of an op by its id, or of a kind of node; null for none */
export function referencePage(id: string): ReferencePage | null {
  const kind = id as EntryKind;
  const node = Object.prototype.hasOwnProperty.call(NODE_ENTRIES, kind)
    ? NODE_ENTRIES[kind].page
    : undefined;
  return (
    referencePages().find(page =>
      node === undefined
        ? page.id === id
        : page.kind === 'node' && page.address.endsWith(`/${node}`)
    ) ?? null
  );
}
