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
import { searchSidebarEntries, type SidebarSearchEntry } from '../utils/sidebar-search';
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
