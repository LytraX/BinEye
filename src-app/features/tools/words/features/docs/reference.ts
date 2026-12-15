/**
 * Words' reference in the documentation: a page for every entry of the calculator's sidebar, from
 * the list the sidebar itself reads, and one for the bits sheet. The build calls it
 * (scripts/docs/site.ts); the app doesn't load it. See docs/en/architecture/DOCS.md, "A tool's
 * reference".
 */
import type { DocLanguage } from '@shared/docs/address';
import type { DocNode, DocNodeGroup, NodesReference } from '@shared/docs/nodes-reference';
import {
  PALETTE_GROUPS,
  paletteEntries,
  type PaletteEntry,
} from '../calculator/node-types/palette';
import { bitsSheetPage, type Picture } from './bits-sheet-page';
import { categoryOf, exampleDrawing, nodeDrawing } from './drawn-node';
import { exampleDocument, exampleGraph, exampleNode, portsOf } from './example-graph';
import { EXAMPLES, type EntryKey, type NodeExample } from './examples';
import { docPorts, portName } from './ports';
import { nodeSettings } from './settings';
import { wordsTexts, type WordsTexts } from './words-of';

/** The last part of an entry's key: `bit-range`, `shift-left`; a kind without parts is its own */
const nameOf = (key: string) => key.slice(key.lastIndexOf('.') + 1);

function docNode(entry: PaletteEntry, words: WordsTexts): DocNode {
  const { t, docs } = words;
  const key = entry.key as EntryKey;
  const label = t(entry.labelKey);
  const title = entry.nameKey ? t(entry.nameKey) : label;
  // The header has what the node itself says: an operation's symbol
  const node = exampleNode(entry, { id: 'new' });
  const examples: readonly NodeExample[] = EXAMPLES[key];
  const captions: Record<string, string> = docs.captions[key];
  return {
    key,
    name: nameOf(key),
    title,
    ...(entry.nameKey ? { symbol: label } : {}),
    description: t(entry.descriptionKey),
    category: categoryOf(entry.colorToken),
    aliases: entry.aliasesKey ? t(entry.aliasesKey).split(', ') : [],
    ...docPorts(key, node, words),
    settings: nodeSettings(key, node, words).map(({ row: _, ...setting }) => setting),
    drawing: nodeDrawing(entry, node, label, words),
    examples: examples.map(example => {
      const graph = exampleGraph(exampleNode(entry, example), example);
      const ports = portsOf(graph.node);
      return {
        id: example.id,
        caption: captions[example.id],
        drawing: exampleDrawing(entry, graph, example, label, words),
        document: exampleDocument(title, graph, example, id => {
          const port = ports.find(p => p.id === id);
          if (!port) throw new Error(`${key}: there is no port "${id}"`);
          return portName(key, graph.node, port, words);
        }),
      };
    }),
  };
}

export function wordsReference(language: DocLanguage, picture: Picture): NodesReference {
  const words = wordsTexts(language);
  const { t, docs } = words;
  const entries = paletteEntries();
  const groups = PALETTE_GROUPS.map(({ group, nameKey }): DocNodeGroup => {
    const own = entries.filter(entry => entry.group === group);
    return {
      name: group.replace(/^operation-/, ''),
      title: t(nameKey),
      line: docs.groups[group],
      category: categoryOf(own[0].colorToken),
      nodes: own.map(entry => docNode(entry, words)),
    };
  });
  return {
    tool: 'words',
    sheets: [
      {
        name: 'calculator',
        ...docs.calculator,
        search: { aliases: [], words: [] },
        groups,
        body: [],
      },
      bitsSheetPage(words, picture),
    ],
  };
}
