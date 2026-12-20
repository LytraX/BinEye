/**
 * What a sheet can be built of, found as the app's palette finds it: BitsMixer's ops, its other
 * kinds of node (Input, the views, Check, Report…) and the chains of the library on this machine,
 * and the nodes of Words' calculator, which the reference pages are the list of. `ops` and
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
import type { FieldKey } from '../docs/body';
import type { Tool } from '../domain/tools';
import { say } from './texts';

export type CatalogKind = 'op' | 'node' | 'chain';

/** One thing found: what it is, the id to ask for its page by, and what it does in a line */
export interface CatalogItem {
  tool: Tool;
  kind: CatalogKind;
  id: string;
  name: string;
  /** An op's category, or the group of a calculator's node */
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
      key?: FieldKey;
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
  tool: 'bitsmixer',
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
      item: {
        ...{ tool: 'bitsmixer', kind: 'node', id: kind, name },
        line: firstSentence(description),
      },
    };
  });
}

/** Where the pages of Words' calculator are: a folder for each group of the sidebar */
const CALCULATOR = '/reference/words/calculator/';

const isCalculators = ({ address }: ReferencePage) => address.includes(CALCULATOR);

/** The calculator's nodes by their pages; a group's own line finds its nodes too ("gate") */
function wordsEntries(): Entry[] {
  const pages = readPages()?.filter(isCalculators) ?? [];
  const lines = new Map(pages.map(({ address, line }) => [address, line]));
  return pages.flatMap(({ id, kind, title, names, line, address }) => {
    if (id === undefined || kind !== 'node') return [];
    const group = address.slice(0, address.lastIndexOf('/'));
    return [
      {
        key: `words:${id}`,
        title,
        aliases: [...names],
        description: `${line} ${lines.get(group) ?? ''}`,
        searchId: id,
        item: {
          ...{ tool: 'words', kind: 'node', id, name: title },
          category: group.slice(group.lastIndexOf('/') + 1),
          line: firstSentence(line),
        },
      },
    ];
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
        item: {
          ...{ tool: 'bitsmixer', kind: 'chain', id: chain.id, name },
          line: firstSentence(description),
        },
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
  words: Entry[];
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
    words: searched?.words ?? wordsEntries(),
    own: new Map(ops.filter(e => !e.searchOnly).map(e => [e.spec.id, opItem(e)])),
  };
  return searched;
}

/** What words find, each once, best first; an operation's entry stands for its op */
export function catalogFound(words: string): CatalogItem[] {
  const { entries, words: calculators, own } = searchable();
  const found = searchSidebarEntries([...entries, ...calculators], words).map(entry =>
    'item' in entry ? entry.item : (own.get(entry.spec.id) as CatalogItem)
  );
  const seen = new Set<string>();
  return found.filter(item => {
    const key = `${item.tool}:${item.kind}:${item.id}`;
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

interface Ranked {
  item: RankedItem;
  /** How many of the words it has, and how many of those in its names */
  count: number;
  inNames: number;
}

/**
 * What any of the words finds of one tool, best first: by how many of them start a word of it, then by how many
 * of those are in its names rather than its text, then by how rare those words are, then as the
 * app's list ranks a name
 */
function ranked(
  entries: readonly (Entry | OpEntry)[],
  own: ReadonlyMap<string, CatalogItem>,
  ws: readonly string[]
): Ranked[] {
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
  const found: Ranked[] = [];
  for (const { entry, count, inNames, matched } of scored) {
    const item = 'item' in entry ? entry.item : (own.get(entry.spec.id) as CatalogItem);
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const some = count < ws.length ? { matched: ws.filter(w => matched.includes(w)) } : {};
    found.push({ item: { ...item, ...some }, count, inNames });
  }
  return found;
}

/** Each tool's best is among the first of these, whatever the other has */
const FIRST_OF_EACH = 5;

/**
 * Both tools' lists as one: what has more of the words first, and one of each tool in turn where
 * they have as many, so neither fills the start of it
 */
function inTurn(a: readonly Ranked[], b: readonly Ranked[], first: number): Ranked[] {
  const lists = [a, b];
  const at = [0, 0];
  const all: Ranked[] = [];
  let turn = (b[0]?.inNames ?? 0) > (a[0]?.inNames ?? 0) ? 1 : 0;
  while (at[0] < a.length || at[1] < b.length) {
    const [x, y] = [a[at[0]]?.count ?? -1, b[at[1]]?.count ?? -1];
    const side = x === y ? turn : x > y ? 0 : 1;
    all.push(lists[side][at[side]++]);
    turn = 1 - side;
  }
  for (const [best] of lists) {
    const place = best ? all.indexOf(best) : -1;
    if (place >= first) all.splice(first - 1, 0, ...all.splice(place, 1));
  }
  return all;
}

/**
 * What any of the words finds, of one tool or of both, best first. `every` says whether the first
 * has all the words. The MCP server's ranking: the app's lists keep their own search
 */
export function catalogRanked(
  words: string,
  tool?: Tool,
  limit = FIRST_OF_EACH
): { found: RankedItem[]; every: boolean } {
  const { entries, words: calculators, own } = searchable();
  const ws = searchWords(words);
  const listed = (items: readonly CatalogItem[]) =>
    items.map((item): Ranked => ({ item, count: 0, inNames: 0 }));
  const bits = tool === 'words' ? [] : ws.length ? ranked(entries, own, ws) : listed(catalogAll());
  const calc =
    tool === 'bitsmixer'
      ? []
      : ws.length
        ? ranked(calculators, own, ws)
        : listed(calculators.map(({ item }) => item));
  const found = inTurn(bits, calc, Math.min(limit, FIRST_OF_EACH)).map(({ item }) => item);
  return { found, every: !found.length || found[0].matched === undefined };
}

/** Every op of BitsMixer, then its other kinds of node, then the library's chains */
export function catalogAll(): CatalogItem[] {
  return [
    ...opEntries()
      .filter(e => !e.searchOnly)
      .map(opItem),
    ...nodeEntries().map(({ item }) => item),
    ...chainEntries().map(({ item }) => item),
  ];
}

function readPages(): ReferencePage[] | null {
  const text = bineyeHost.resource('reference.json');
  return text === null ? null : (JSON.parse(text) as ReferencePage[]);
}

export function referencePages(): ReferencePage[] {
  const pages = readPages();
  if (pages === null) throw new Error('the program has no reference.json');
  return pages;
}

export const toolOf = (page: ReferencePage): Tool => (isCalculators(page) ? 'words' : 'bitsmixer');

/**
 * The page of an op by its id, or of a kind of node; null for none. An id that both tools have is
 * BitsMixer's unless `tool` says which
 */
export function referencePage(id: string, tool?: Tool): ReferencePage | null {
  if (tool === 'words')
    return referencePages().find(page => page.id === id && isCalculators(page)) ?? null;
  // An Input in hex is a type of its own to add, with the Input's page
  const kind = (id === 'input.hex' ? 'input' : id) as EntryKind;
  const node = Object.prototype.hasOwnProperty.call(NODE_ENTRIES, kind)
    ? NODE_ENTRIES[kind].page
    : undefined;
  return (
    referencePages().find(page =>
      node === undefined
        ? page.id === id && (tool === undefined || !isCalculators(page))
        : page.kind === 'node' && !isCalculators(page) && page.address.endsWith(`/${node}`)
    ) ?? null
  );
}

/** Every id a page can be asked by, of one tool or of both */
export function catalogIds(tool?: Tool): string[] {
  const { own, words } = searchable();
  return [
    ...(tool === 'words' ? [] : [...own.keys(), ...Object.keys(NODE_ENTRIES)]),
    ...(tool === 'bitsmixer' ? [] : words.map(({ item }) => item.id)),
  ];
}
