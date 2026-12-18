/**
 * The reference pages as plain text, for a command line to carry: the static pages' reference.json,
 * and the command-line program's own copy (scripts/cli/build-script.mjs)
 */
import type { Block, Field } from '../../src-shared/typescript/docs/body';
import type { DocPage } from '../../src-shared/typescript/docs/page';
import { blocksText, renderText, runText, TEXT_WIDTH } from '../../src-shared/typescript/docs/text';

export interface ReferenceText {
  address: string;
  title: string;
  id?: string;
  names: readonly string[];
  text: string;
}

/** A field of a page: a port or a parameter, with its type, its values and its facts */
export interface ReferenceField {
  name: string;
  type: string;
  text: string;
  values?: readonly string[];
  facts?: Record<string, string>;
  /** A port's or a parameter's id, and its values' in their order */
  key?: Field['key'];
}

/** A part of a page under its heading: its fields as data, the rest as text */
export interface ReferenceSection {
  title: string;
  fields?: ReferenceField[];
  text?: string;
}

/** A page as data, for a program to read: what the text has, in its parts */
export interface ReferenceData extends ReferenceText {
  kind: DocPage['kind'];
  line: string;
  sections: ReferenceSection[];
}

function sectionsOf(body: readonly Block[]): ReferenceSection[] {
  const sections: { title: string; fields: ReferenceField[]; blocks: Block[] }[] = [];
  let current = { title: '', fields: [] as ReferenceField[], blocks: [] as Block[] };
  sections.push(current);
  for (const block of body) {
    if (block.kind === 'heading' && block.level === 2) {
      current = { title: runText(block.children), fields: [], blocks: [] };
      sections.push(current);
    } else if (block.kind === 'fields')
      current.fields.push(
        ...block.items.map(({ name, type, text, values, facts, key }) => ({
          name,
          type,
          text: runText(text),
          ...(values?.length ? { values } : {}),
          ...(facts.length
            ? {
                facts: Object.fromEntries(
                  facts.map((fact, i) => [fact.name || String(i), runText(fact.text)])
                ),
              }
            : {}),
          ...(key ? { key } : {}),
        }))
      );
    else current.blocks.push(block);
  }
  return sections
    .map(({ title, fields, blocks }) => {
      const text = blocksText(blocks, TEXT_WIDTH)
        .map(line => line.trimEnd())
        .join('\n')
        .trim();
      return { title, ...(fields.length ? { fields } : {}), ...(text ? { text } : {}) };
    })
    .filter(section => section.fields || section.text);
}

/** The reference pages as data: their text, and its parts */
export function referenceData(pages: readonly DocPage[]): ReferenceData[] {
  const texts = new Map(referenceTexts(pages).map(page => [page.address, page]));
  return pages.flatMap(page => {
    const text = texts.get(page.address);
    return text
      ? [
          {
            ...text,
            kind: page.kind,
            line: runText(page.description),
            sections: sectionsOf(page.body),
          },
        ]
      : [];
  });
}

/** A guide of the documentation, as text */
export interface GuideText {
  address: string;
  title: string;
  line: string;
  text: string;
}

export function guideTexts(pages: readonly DocPage[]): GuideText[] {
  return pages
    .filter(page => page.kind === 'guide')
    .map(page => ({
      address: page.address,
      title: page.title,
      line: runText(page.description),
      text: renderText(page),
    }));
}

export function referenceTexts(pages: readonly DocPage[]): ReferenceText[] {
  return pages
    .filter(page => page.address.includes('/reference/'))
    .map(page => ({
      address: page.address,
      title: page.title,
      ...(page.search.id ? { id: page.search.id } : {}),
      names: page.search.aliases,
      text: renderText(page),
    }));
}
