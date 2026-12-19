/**
 * The reference of a tool that works with nodes on sheets, from the tool's own description of them
 * (`NodesReference`): a page for each node, each group and each kind of sheet. A tool makes its own in
 * src-app/features/tools/<tool>/features/docs/.
 */
import type { Tool } from '../domain/tools';
import { referenceAddress, type DocLanguage } from './address';
import type { KeyNames } from './keys';
import { shortcutNamed } from './shortcuts-page';
import {
  fieldsPart,
  heading,
  opTextRun,
  type Block,
  type Field,
  type FieldKey,
  type Inline,
} from './body';
import type { DocComponentData, PageLink } from './components';
import type { Drawing } from './drawing';
import type { DocPage, DocSearchWords } from './page';
import { firstSentence, type ToolReference, type Trail } from './reference';
import { fill, type DocsPageTexts } from './texts';

export interface DocNodePort {
  id: string;
  /** What an edit calls it, where `id` isn't that: ports whose ids follow the node's settings */
  key?: string;
  name: string;
  /** What it carries, in words */
  type: string;
  text: string;
  /** The setting it's there with: "Carry (CY) is on" */
  when?: string;
}

/** Something to set or to press on a node */
export interface DocNodeSetting {
  id: string;
  name: string;
  /** What it's chosen from, or where it is on the node */
  type: string;
  text: string;
  /** The values it's chosen from, in words */
  values?: string[];
  default?: string;
  /** What an edit calls it and its values; none for one that is a part of another */
  key?: FieldKey;
}

export interface DocNodeExample {
  id: string;
  caption: string;
  drawing: Drawing;
  /** The document it opens as */
  document: unknown;
}

export interface DocNode {
  /** The tool's own name for it: `operation.shift-left` */
  key: string;
  /** The last part of its address */
  name: string;
  title: string;
  symbol?: string;
  description: string;
  /** By which it has its colour */
  category: string;
  aliases: string[];
  inputs: DocNodePort[];
  outputs: DocNodePort[];
  settings: DocNodeSetting[];
  /** What it's for, after its description, a paragraph each */
  about?: string[];
  /** What it takes and shows at most */
  limits?: string[];
  /** The node alone */
  drawing: Drawing;
  examples: DocNodeExample[];
  /** What it does needs the reader's own files, so no example can show it */
  withoutExample?: boolean;
}

export interface DocNodeGroup {
  name: string;
  title: string;
  line: string;
  category: string;
  nodes: DocNode[];
}

/** A kind of sheet: one with nodes in groups, or one whose page says all of it */
export interface DocSheet {
  name: string;
  title: string;
  line: string;
  search: DocSearchWords;
  groups: DocNodeGroup[];
  /** Its nodes' addresses are right below its own, without their group's */
  flat?: boolean;
  /** What its page says before the groups */
  body: Block[];
}

export interface NodesReference {
  tool: Tool;
  /** The heading over what a node has to set, where it isn't *Settings* */
  settingsTitle?: string;
  sheets: DocSheet[];
}

/** What a node's example is called among all examples: `words/operation.add#wrap` */
const exampleName = (tool: Tool, node: DocNode, example: DocNodeExample) =>
  `${tool}/${node.key}#${example.id}`;

/** A node with where it is */
interface Placed {
  sheet: DocSheet;
  group: DocNodeGroup;
  node: DocNode;
}

const placedNodes = ({ sheets }: NodesReference): Placed[] =>
  sheets.flatMap(sheet =>
    sheet.groups.flatMap(group => group.nodes.map(node => ({ sheet, group, node })))
  );

const linkOf = (tool: Tool, language: DocLanguage, { sheet, group, node }: Placed): PageLink => ({
  title: node.title,
  address: referenceAddress(
    language,
    tool,
    sheet.name,
    ...(sheet.flat ? [] : [group.name]),
    node.name
  ),
  category: node.category,
});

export const hasNode = (reference: NodesReference, key: string): boolean =>
  placedNodes(reference).some(({ node }) => node.key === key);

/** A node by its key, as a guide names it */
export function nodeCard(
  reference: NodesReference,
  language: DocLanguage,
  key: string
): DocComponentData['NodeCard'] {
  const placed = placedNodes(reference).find(({ node }) => node.key === key);
  if (!placed) throw new Error(`there is no node "${key}"`);
  const page = linkOf(reference.tool, language, placed);
  const { description, drawing } = placed.node;
  return {
    page,
    line: opTextRun(description),
    drawing: {
      ...drawing,
      nodes: drawing.nodes.map(node => ({ ...node, address: page.address })),
    },
  };
}

/** Every example's document, by the name its page opens it with */
export const nodeDocuments = (reference: NodesReference): Record<string, unknown> =>
  Object.fromEntries(
    placedNodes(reference).flatMap(({ node }) =>
      node.examples.map(example => [exampleName(reference.tool, node, example), example.document])
    )
  );

/** A node's text as a run; `{{keys:tree.up}}` is a shortcut by its id, as the reader's system has it */
const nodeTextRun = (text: string, names: KeyNames): Inline[] =>
  text
    .split(/\{\{keys:([\w.]+)\}\}/)
    .flatMap((part, i): Inline[] =>
      i % 2
        ? [{ kind: 'component', name: 'Keys', data: shortcutNamed(part, names) }]
        : opTextRun(part)
    );

function nodeBody(
  { tool, settingsTitle }: NodesReference,
  page: PageLink,
  node: DocNode,
  texts: DocsPageTexts
): Block[] {
  const { facts } = texts;
  const run = (text: string) => nodeTextRun(text, texts.keyNames);
  const ports = (side: 'in' | 'out', list: readonly DocNodePort[]) =>
    list.map(
      ({ id, key = id, name, type, text, when }): Field => ({
        id: `${side}-${id}`,
        key: { id: key },
        name,
        type,
        text: run(text),
        facts: when ? [{ name: facts.shownWhen, text: [when] }] : [],
      })
    );
  const settings = node.settings.map(
    ({ id, name, type, text, values, default: usual, key }): Field => ({
      id: `setting-${id}`,
      ...(key ? { key } : {}),
      name,
      type,
      text: run(text),
      ...(values ? { values } : {}),
      facts: usual === undefined ? [] : [{ name: facts.default, text: [usual] }],
    })
  );
  return [
    { kind: 'component', name: 'NodeCard', data: { page, line: null, drawing: node.drawing } },
    ...(node.about ?? []).map((text): Block => ({ kind: 'paragraph', children: run(text) })),
    ...fieldsPart('inputs', texts.op.inputs, ports('in', node.inputs)),
    ...fieldsPart('outputs', texts.op.outputs, ports('out', node.outputs)),
    ...fieldsPart('settings', settingsTitle ?? texts.settings, settings),
    ...(node.limits?.length
      ? [
          heading('limits', texts.limits),
          {
            kind: 'list' as const,
            items: node.limits.map((text): Block[] => [{ kind: 'paragraph', children: run(text) }]),
          },
        ]
      : []),
    ...(node.examples.length ? [heading('examples', texts.op.examples)] : []),
    ...node.examples.map(
      (example): Block => ({
        kind: 'component',
        name: 'Example',
        data: {
          caption: run(example.caption),
          drawing: example.drawing,
          open: exampleName(tool, node, example),
        },
      })
    ),
    ...(node.aliases.length
      ? [
          heading('more', texts.op.more),
          {
            kind: 'table' as const,
            head: [],
            rows: [[[texts.op.alsoFoundAs], [node.aliases.join(', ')]]],
          },
        ]
      : []),
  ];
}

export function nodesReference(
  reference: NodesReference,
  { language, texts }: { language: DocLanguage; texts: DocsPageTexts },
  trail: Trail
): ToolReference {
  const { tool, sheets } = reference;
  const addressOf = (...parts: string[]) => referenceAddress(language, tool, ...parts);
  const countWords = (count: number) =>
    fill(count === 1 ? texts.nodesCountOne : texts.nodesCount, { count });
  const cards = (sheet: DocSheet): Block[] =>
    sheet.groups.length
      ? [
          {
            kind: 'index',
            look: 'cards',
            items: sheet.groups.map(group => ({
              title: group.title,
              address: addressOf(sheet.name, group.name),
              line: group.line,
              category: group.category,
              note: countWords(group.nodes.length),
            })),
          },
        ]
      : [];

  const groupPage = (sheet: DocSheet, above: Trail, group: DocNodeGroup): DocPage => ({
    address: addressOf(sheet.name, group.name),
    kind: 'category',
    section: tool,
    title: group.title,
    description: [group.line],
    trail: above,
    category: group.category,
    search: { aliases: [], words: [] },
    body: [
      {
        kind: 'index',
        look: 'rows',
        items: group.nodes.map(node => ({
          ...linkOf(tool, language, { sheet, group, node }),
          ...(node.symbol ? { symbol: node.symbol } : {}),
          line: firstSentence(node.description),
        })),
      },
    ],
  });

  const nodePage = (above: Trail, placed: Placed): DocPage => {
    const { sheet, group, node } = placed;
    const link = linkOf(tool, language, placed);
    const parts = [...node.inputs, ...node.outputs, ...node.settings];
    return {
      address: link.address,
      kind: 'node',
      section: tool,
      title: node.title,
      ...(node.symbol ? { symbol: node.symbol } : {}),
      description: opTextRun(node.description),
      trail: [...above, { title: group.title, address: addressOf(sheet.name, group.name) }],
      category: node.category,
      search: {
        aliases: [...(node.symbol ? [node.symbol] : []), ...node.aliases],
        id: node.key,
        words: [...new Set(parts.map(part => part.name))],
      },
      body: nodeBody(reference, link, node, texts),
    };
  };

  const pagesOf = (sheet: DocSheet): DocPage[] => {
    const above = [...trail, { title: sheet.title, address: addressOf(sheet.name) }];
    return [
      {
        address: addressOf(sheet.name),
        kind: 'sheet',
        section: tool,
        title: sheet.title,
        description: [sheet.line],
        trail,
        search: sheet.search,
        body: [...sheet.body, ...cards(sheet)],
      },
      ...sheet.groups.map(group => groupPage(sheet, above, group)),
      ...sheet.groups.flatMap(group =>
        group.nodes.map(node => nodePage(above, { sheet, group, node }))
      ),
    ];
  };

  const sheetItem = ({ name, title, line }: DocSheet): Block => ({
    kind: 'index',
    look: 'rows',
    items: [{ title, address: addressOf(name), line }],
  });

  return {
    summary: sheets.flatMap(sheet => [
      heading(sheet.name, sheet.title),
      ...(sheet.groups.length
        ? [{ kind: 'paragraph' as const, children: [sheet.line] }, ...cards(sheet)]
        : [sheetItem(sheet)]),
    ]),
    pages: sheets.flatMap(pagesOf),
    entries: sheets.map(sheet => ({
      title: sheet.title,
      address: addressOf(sheet.name),
      ...(sheet.groups.length
        ? {
            entries: sheet.groups.map(group => ({
              title: group.title,
              address: addressOf(sheet.name, group.name),
              category: group.category,
              entries: group.nodes.map(node => {
                const { title, address } = linkOf(tool, language, { sheet, group, node });
                return { title, address };
              }),
            })),
          }
        : {}),
    })),
  };
}
