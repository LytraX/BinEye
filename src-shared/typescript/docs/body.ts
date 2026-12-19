/**
 * What a page of the documentation says, as data: the app draws it with React, and `renderText`
 * writes it as plain text. It is JSON, so the build makes a page once and the app only shows it.
 */
import type { DocComponentName, DocComponentData } from './components';
import type { SectionId } from './sections';

/** A component in a page: the guides write its name and properties, the build adds its data */
export type ComponentUse<Children> = {
  [Name in DocComponentName]: {
    kind: 'component';
    name: Name;
    data: DocComponentData[Name];
    children?: Children;
  };
}[DocComponentName];

/** A run of text; plain text is the string itself, as most of it is */
export type Inline =
  | string
  | { kind: 'strong' | 'em' | 'code'; children: Inline[] }
  | { kind: 'link'; href: string; children: Inline[] }
  /** A value that an error's text fills in when it happens, by a readable name */
  | { kind: 'slot'; name: string }
  | { kind: 'break' }
  | ComponentUse<Inline[]>;

/** What an edit calls a port, or a setting and its values, in their order */
export interface FieldKey {
  id: string;
  /** The last of a run of ports */
  to?: string;
  values?: readonly (string | number | boolean)[];
}

/** A port or a parameter: its name, what it is, what it does, and its facts by name */
export interface Field {
  /** Its anchor on the page */
  id: string;
  name: string;
  type: string;
  text: Inline[];
  facts: { name: string; text: Inline[] }[];
  /** The values it's chosen from, in words */
  values?: string[];
  /** Its own id where the tool has one: a port's, a parameter's */
  key?: FieldKey;
}

/** A page another page lists */
export interface IndexItem {
  title: string;
  /** The mark its subject goes by in the app */
  symbol?: string;
  address: string;
  line: string;
  /** What it's of: an op's category or a node's group, by which it has its colour */
  category?: string;
  /** The section it opens, by which it has its icon */
  section?: SectionId;
  /** Beside the title, quiet: how many pages it leads to */
  note?: string;
}

export type Block =
  | { kind: 'heading'; level: 2 | 3; id: string; children: Inline[] }
  | { kind: 'paragraph'; children: Inline[] }
  /** `start`: the first number of an ordered list. `fold`: how many items show before *Show all* */
  | { kind: 'list'; start?: number; fold?: number; items: Block[][] }
  | { kind: 'code'; text: string }
  | { kind: 'quote'; children: Block[] }
  /** `rowIds`: each row's anchor on the page */
  | { kind: 'table'; head: Inline[][]; rows: Inline[][][]; rowIds?: string[] }
  | { kind: 'rule' }
  | { kind: 'fields'; items: Field[] }
  | { kind: 'index'; look: 'cards' | 'rows'; items: IndexItem[] }
  | ComponentUse<Block[]>;

/** A heading of the second level, for the parts of a page that the build makes */
export const heading = (id: string, text: string): Block => ({
  kind: 'heading',
  level: 2,
  id,
  children: [text],
});

/** A part of fields under its heading, or nothing when it has none */
export const fieldsPart = (id: string, title: string, items: Field[]): Block[] =>
  items.length ? [heading(id, title), { kind: 'fields', items }] : [];

/** The words of a run of text, without its markup */
export function plainText(children: readonly Inline[]): string {
  return children
    .map(child => {
      if (typeof child === 'string') return child;
      switch (child.kind) {
        case 'slot':
          return child.name;
        case 'break':
          return ' ';
        case 'component':
          return 'title' in child.data ? child.data.title : plainText(child.children ?? []);
        default:
          return plainText(child.children);
      }
    })
    .join('');
}

/** An op's text as a run: what stands between backticks is code, `{{name}}` is a value's place */
export function opTextRun(text: string, slotName: (name: string) => string = n => n): Inline[] {
  const slots = (part: string): Inline[] =>
    part
      .split(/\{\{(\w+)\}\}/)
      .map((piece, i): Inline => (i % 2 ? { kind: 'slot', name: slotName(piece) } : piece))
      .filter(piece => piece !== '');
  const parts = text.split('`');
  // An odd backtick is a character of the text
  if (parts.length % 2 === 0) return slots(text);
  return parts.flatMap((part, i): Inline[] => {
    if (i % 2 === 0) return slots(part);
    return part ? [{ kind: 'code', children: slots(part) }] : [];
  });
}

/** A heading's words as an anchor: letters and digits, with dashes between them */
export function headingId(text: string, taken: Set<string>): string {
  const base =
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '') || 'section';
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** Every component of a page with its blocks' and lists' children, in reading order */
export function* blocksIn(blocks: readonly Block[]): Generator<Block> {
  for (const block of blocks) {
    yield block;
    if (block.kind === 'quote') yield* blocksIn(block.children);
    else if (block.kind === 'list') for (const item of block.items) yield* blocksIn(item);
    else if (block.kind === 'component' && block.children) yield* blocksIn(block.children);
  }
}

/** The runs of text a block holds itself (its inner blocks are `blocksIn`'s) */
export function runsOf(block: Block): Inline[][] {
  switch (block.kind) {
    case 'heading':
    case 'paragraph':
      return [block.children];
    case 'table':
      return [...block.head, ...block.rows.flat()];
    case 'fields':
      return block.items.flatMap(item => [item.text, ...item.facts.map(fact => fact.text)]);
    default:
      return [];
  }
}
