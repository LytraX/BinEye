/**
 * The documentation's pages for BitsMixer's nodes that aren't ops: one for every entry of
 * `NODE_ENTRIES`, which the picker reads too. The build calls it (scripts/docs/site.ts) and hands it
 * the ops its examples use; the app doesn't load it. See docs/en/architecture/DOCS.md,
 * "BitsMixer's nodes".
 */
import type { DocLanguage } from '@shared/docs/address';
import type {
  DocNode,
  DocNodeGroup,
  DocNodePort,
  NodesReference,
} from '@shared/docs/nodes-reference';
import { textAt } from '@shared/docs/texts';
import type { TranslationKey } from '@i18n';
import docsEn, { type BitsmixerDocsTexts } from '@i18n/languages/en/docs-bitsmixer';
import bitsmixerEn from '@shared/i18n/languages/en/tools/bitsmixer';
import uiEn from '@shared/i18n/languages/en/ui';
import {
  NODE_ENTRIES,
  NODE_PAGES,
  type EntryKind,
  type NodeEntry,
  type NodeEntryPort,
} from '@shared/tools/bitsmixer/node-entries';
import { CONTROLS, type ControlName, type ControlPlace } from './controls';
import { drawnEntry, exampleDocument, exampleDrawing, type GraphTools } from './example-graph';
import { EXAMPLES, type NodeExample } from './examples';

const TEXTS: Record<DocLanguage, { docs: BitsmixerDocsTexts; app: unknown }> = {
  en: { docs: docsEn, app: { ui: uiEn, tools: { bitsmixer: bitsmixerEn } } },
};

/** The picker's groups: their names there, and here */
const GROUPS: Record<NodeEntry['group'], { name: string; titleKey: TranslationKey }> = {
  inputs: { name: 'inputs', titleKey: 'tools.bitsmixer.picker.groups.inputs' },
  requests: { name: 'requests', titleKey: 'tools.bitsmixer.picker.groups.requests' },
  wiring: { name: 'wiring', titleKey: 'tools.bitsmixer.picker.groups.wiring' },
  monitors: { name: 'monitors', titleKey: 'tools.bitsmixer.picker.groups.monitors' },
  record: { name: 'records', titleKey: 'tools.bitsmixer.picker.categories.record' },
};

/** The op a List is in the engine: the names of its settings are that op's parameters' */
const LIST_OP = 'list.make.lines';

/** The kinds whose example would need a file of the reader's, or a value that no document holds */
const WITHOUT_EXAMPLE: readonly EntryKind[] = ['file', 'secret', 'request.http', 'monitor.save'];

const kinds = Object.keys(NODE_ENTRIES) as EntryKind[];

interface Words extends GraphTools {
  docs: BitsmixerDocsTexts;
}

const nameOf = (name: ControlName, { opOf, t }: Words) =>
  name.startsWith('param:')
    ? opOf(LIST_OP).texts.params[name.slice('param:'.length)].label
    : t(name as TranslationKey);

function docPorts(
  kind: EntryKind,
  side: 'inputs' | 'outputs',
  { docs, words }: Words
): DocNodePort[] {
  const own: readonly NodeEntryPort[] = NODE_ENTRIES[kind][side];
  const said = docs.kinds[kind][side];
  const unsaid = own.find(port => !said.some(({ id }) => id === port.id));
  if (unsaid) throw new Error(`${kind}: nothing says what the port "${unsaid.id}" is`);
  return said.map(({ id, name, type, text }) => {
    const port = own.find(p => p.id === id);
    const types = port && (port.takes ?? [port.type]);
    if (!types && !type) throw new Error(`${kind}: nothing says what the port "${id}" carries`);
    const carries = types?.map(each =>
      words.typeWords(each, kind === 'input.list' ? [] : undefined)
    );
    return { id, name, type: type ?? (carries ?? []).join(', '), text };
  });
}

function docNode(kind: EntryKind, words: Words): DocNode {
  const { t, docs } = words;
  const entry = NODE_ENTRIES[kind];
  const title = t(entry.titleKey);
  const { about, controls, limits, captions } = docs.kinds[kind];
  const examples: readonly NodeExample[] = EXAMPLES[kind];
  // The chain ports' example is a chain: the sheet that uses it has its name
  const sheetTitle = entry.only === 'definition' ? docs.chain : title;
  const inputs = docPorts(kind, 'inputs', words);
  const outputs = docPorts(kind, 'outputs', words);
  return {
    key: kind,
    name: entry.page,
    title,
    description: t(entry.descriptionKey),
    category: entry.category,
    aliases: [...entry.aliases],
    inputs,
    outputs,
    settings: Object.entries(
      CONTROLS[kind] as Record<string, readonly [ControlPlace, ControlName]>
    ).map(([id, [place, name]]) => ({
      id,
      name: nameOf(name, words),
      type: docs.places[place],
      text: (controls as Record<string, string>)[id],
    })),
    about,
    limits,
    drawing: {
      tool: 'bitsmixer',
      nodes: [drawnAlone(kind, title, { inputs, outputs }, words)],
      wires: [],
    },
    ...(WITHOUT_EXAMPLE.includes(kind) ? { withoutExample: true } : {}),
    examples: examples.map(example => ({
      id: example.id,
      caption: (captions as Record<string, string>)[example.id],
      drawing: exampleDrawing(example, words),
      document: exampleDocument(sheetTitle, example, words),
    })),
  };
}

/** The node alone: every port with its name from the page, as nothing beside it says what it is */
function drawnAlone(
  kind: EntryKind,
  title: string,
  named: Record<'inputs' | 'outputs', DocNodePort[]>,
  words: Words
) {
  const node = drawnEntry(kind, kind, title, {}, words);
  if (node.kind === 'dot') return node;
  for (const side of ['inputs', 'outputs'] as const)
    node[side] = node[side].map(port => ({
      ...port,
      label: named[side].find(({ id }) => id === port.id)?.name ?? port.label,
    }));
  return node;
}

export function bitsmixerReference(
  language: DocLanguage,
  tools: Pick<GraphTools, 'opOf' | 'words'>
): NodesReference {
  const { docs, app } = TEXTS[language];
  const words: Words = { ...tools, docs, t: key => textAt(app, key) };
  const groups = (Object.keys(GROUPS) as NodeEntry['group'][]).map((group): DocNodeGroup => {
    const own = kinds.filter(kind => NODE_ENTRIES[kind].group === group);
    return {
      name: GROUPS[group].name,
      title: words.t(GROUPS[group].titleKey),
      line: docs.groups[group],
      category: NODE_ENTRIES[own[0]].category,
      nodes: own.map(kind => docNode(kind, words)),
    };
  });
  const { title, line, body } = docs.nodes;
  return {
    tool: 'bitsmixer',
    settingsTitle: docs.controls,
    sheets: [
      {
        name: NODE_PAGES,
        title,
        line,
        flat: true,
        search: { aliases: [], words: [] },
        groups,
        body: body.map(text => ({ kind: 'paragraph', children: [text] })),
      },
    ],
  };
}
