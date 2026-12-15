/** A page of the documentation, the contents that lead to it, and how the search finds it */
import { plainText, type Block, type Inline } from './body';
import type { SectionId } from './sections';

export interface DocHeading {
  id: string;
  text: string;
  headings?: DocHeading[];
}

export type DocPageKind =
  | 'home'
  | 'section'
  | 'install'
  | 'guide'
  | 'reference'
  | 'category'
  | 'op'
  | 'node'
  | 'sheet'
  /** Made from one of the app's lists: the shortcuts, the settings */
  | 'list';

export interface DocPage {
  /** Its whole path: `/help/en/install/windows` */
  address: string;
  kind: DocPageKind;
  /** The first page is in none */
  section: SectionId | null;
  title: string;
  /** The mark its subject goes by in the app, beside the title: `FDIV`, `<<` */
  symbol?: string;
  /** In one or two sentences, under the title */
  description: Inline[];
  /** The pages above it, from its section down */
  trail: { title: string; address: string }[];
  /** An op's category or a node's group, by which its page has its colour */
  category?: string;
  /** What else it's found by */
  search: DocSearchWords;
  body: Block[];
}

export interface DocSearchWords {
  /** Other names of what the page is about */
  aliases: string[];
  /** An op's id */
  id?: string;
  /** Names of its parts: ports, parameters, settings */
  words: string[];
}

/** An entry of the contents: a page, and the pages under it */
export interface DocEntry {
  title: string;
  address?: string;
  category?: string;
  entries?: DocEntry[];
}

export interface DocSectionEntry extends DocEntry {
  section: SectionId;
}

/** What the search knows of a page, or of a heading in one */
export interface DocSearchEntry {
  title: string;
  symbol?: string;
  address: string;
  /** Where it is: "BitsMixer · Encode" */
  place: string;
  category?: string;
  aliases: string[];
  id?: string;
  words: string[];
}

/** The headings beside a page: those of the second level, each with its own */
export function pageHeadings(body: readonly Block[]): DocHeading[] {
  const out: DocHeading[] = [];
  for (const block of body) {
    if (block.kind !== 'heading') continue;
    const heading = { id: block.id, text: plainText(block.children) };
    const above = out.at(-1);
    if (block.level === 3 && above) (above.headings ??= []).push(heading);
    else out.push(heading);
  }
  return out;
}
