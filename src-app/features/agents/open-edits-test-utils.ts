/**
 * The two tools as the model test of the agents' edits uses them: what their user does, through the
 * stores as the sheets' controls do it, and their documents as plain lists of parts
 */
import { parseDocument, serializeDocument } from '@shared/format/words';
import type { ManifestDoc } from '@shared/format/bitsmixer';
import { createCalculatorSheet, createNumberSheet } from '@shared/tools/words/edit/sheets';
import '@/bitsmixer/features/document/open';
import { documents } from '@/bitsmixer/features/document/document';
import {
  applyHistoryStep,
  flushHistory,
  historyDirty,
  historySnapshot,
  historyTyping,
  markHistorySaved,
  onHistoryChange,
} from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { goTo, openInstance, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useParamDrafts } from '@/bitsmixer/stores/param-drafts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { emptyInlineSource, useSourceStore } from '@/bitsmixer/stores/source-store';
import {
  chainWith,
  instanceOf,
  parsed,
  sheetWith,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import * as words from '@/words/stores';
import { NODE_MODELS } from '@shared/tools/words/node-types/models';
import '@features/tools/words/open-document-source';

/** A document's parts by their keys: `sheet S`, `node S/N`, `value S/N`, `wire S/N` */
export type Parts = Map<string, string>;
export type Kind = 'source' | 'view';

export interface Side {
  tool: 'bitsmixer' | 'words';
  /** The first document, or one as it was saved */
  open(saved?: string): void;
  parts(saved: string): Parts;
  /** An input's value is a part of its own, not of its node */
  apart: boolean;
  kinds: Record<Kind, string>;
  shown(): string;
  add(kind: Kind, x: number, y: number): string;
  move(node: string, x: number, y: number): void;
  name(node: string, name: string): void;
  value(node: string, value: string): void;
  /** Typing under way, whose last key still waits to be written */
  type(node: string, value: string): void;
  remove(node: string): void;
  connect(from: string, to: string): void;
  disconnect(to: string): void;
  addSheet(): { id: string; name: string };
  renameSheet(id: string, name: string): void;
  select(id: string): void;
  look(x: number, y: number, node: string | null): void;
  step(direction: 'undo' | 'redo'): void;
  flush(): void;
  save(): void;
  view(): {
    shown: string;
    selected?: string[];
    levels?: (string | null)[];
    /** The nodes with a text that was refused */
    refused?: string[];
    [more: string]: unknown;
  };
  /** Types what the node's field refuses, where a tool keeps such a text */
  refuse?(node: string): void;
  /** Opens or leaves a chain's definition, where there is one */
  definition(): void;
}

interface Json {
  sheets: {
    id: string;
    displayName: string;
    int?: string;
    nodes?: Record<string, unknown>[];
    edges?: { from: { node: string }; to: { node: string } }[];
  }[];
  sources?: { id: string; value?: string }[];
}

const text = (value: unknown) => JSON.stringify(value);
const sheet = useSheetStore.getState;
const field = document.createElement('textarea');
document.body.append(field);

function firstManifest(): ManifestDoc {
  const data = { kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'constant' };
  const own = { id: 'k', type: 'input', x: 0, y: 0, source: 'src-1' };
  const chain = chainWith([own], { sources: [{ id: 'src-1', ...data }] } as never);
  const base = sheetWith([instanceOf(chain)], [], [chain]);
  const [one] = base.sheets;
  const two = { ...one, id: 'sheet-2', displayName: 'Two', nodes: [], edges: [] };
  return parsed({ ...base, sheets: [one, two] });
}

// As the document's start does, which a test of the stores alone has none of
onHistoryChange(() => useDocStore.getState().set({ dirty: historyDirty() }));

export const bitsMixerSide: Side = {
  tool: 'bitsmixer',
  apart: true,
  kinds: { source: 'input', view: 'monitor.hex' },
  open(saved) {
    const opened = documents as unknown as { show(m: ManifestDoc, resolve: boolean): void };
    opened.show(saved === undefined ? firstManifest() : parsed(JSON.parse(saved)), false);
    useDocStore
      .getState()
      .set({ path: null, name: 'a.bitsmixer.bineye', isNew: false, dirty: false });
  },
  parts(saved) {
    const { sheets, sources = [] } = JSON.parse(saved) as Json;
    const parts: Parts = new Map();
    for (const { id: on, displayName, nodes = [], edges = [] } of sheets) {
      parts.set(`sheet ${on}`, displayName);
      for (const { id, type, name, x, y, source } of nodes) {
        const kind = type === 'input' ? 'source' : type === 'monitor' ? 'view' : 'other';
        parts.set(`node ${on}/${String(id)}`, text([kind, name ?? '', x, y]));
        const held = sources.find(one => one.id === source);
        const value = source && !held ? '(lost)' : (held?.value ?? '');
        if (kind === 'source') parts.set(`value ${on}/${String(id)}`, value);
      }
      for (const { from, to } of edges) parts.set(`wire ${on}/${to.node}`, from.node);
    }
    return parts;
  },
  shown: () => useSheetsStore.getState().activeId,
  add: (kind, x, y) =>
    sheet().addNode(kind === 'source' ? { kind: 'input' } : { kind: 'monitor.hex' }, { x, y }),
  move: (node, x, y) => sheet().moveNode(node, x, y),
  name: (node, name) => sheet().setNodeName(node, name),
  value(node, value) {
    const input = sheet().nodes.find(one => one.id === node) as { source?: string | null };
    let { source } = input;
    if (!source) {
      source = emptyInlineSource('text');
      sheet().setSource(node, source);
    }
    const store = useSourceStore.getState();
    const ref = { ...store.sources[source].ref, form: 'text', value } as never;
    store.put(source, { ...store.sources[source], ref });
  },
  type: (node, value) => historyTyping(field, () => bitsMixerSide.value(node, value)),
  remove: node => sheet().removeNode(node),
  connect: (from, to) =>
    void sheet().connect({ node: from, port: 'out' }, { node: to, port: 'in' }),
  disconnect: to => sheet().disconnect({ node: to, port: 'in' }),
  addSheet() {
    const id = useSheetsStore.getState().add();
    const tab = useSheetsStore.getState().tabs.find(one => one.id === id);
    return { id, name: tab?.displayName ?? '' };
  },
  renameSheet: (id, name) => useSheetsStore.getState().rename(id, name),
  select: id => useSheetsStore.getState().select(id),
  look(x, y, node) {
    sheet().setViewport({ x, y, zoom: 1.5 });
    if (node !== null) sheet().select(node, false);
  },
  step: direction => void applyHistoryStep(direction),
  flush: flushHistory,
  save() {
    markHistorySaved(historySnapshot());
    useDocStore.getState().set({ dirty: false });
  },
  view() {
    const { viewport, selected } = sheet();
    const levels = useOpenChain.getState().levels.map(level => level.instance);
    const { texts } = useParamDrafts.getState();
    // One that the user's own removal left shows nowhere
    const { nodes } = sheet();
    const refused = Object.keys(texts).filter(id => nodes.some(node => node.id === id));
    return { shown: bitsMixerSide.shown(), viewport, selected: [...selected], levels, refused };
  },
  refuse: node => useParamDrafts.getState().setDraft(node, 'width', 'no number', 'abc'),
  definition() {
    if (useOpenChain.getState().levels.length) goTo(0);
    else if (sheet().nodes.some(node => node.id === 'use')) openInstance('use');
  },
};

const FILE = { name: 'n.bineye', path: '/elsewhere/n.bineye' };
const doc = words.useDocumentStore.getState;
const active = () => words.useViewStateStore.getState().activeSheetId ?? '';

function firstWords(): string {
  const wire = { from: { node: 'in', port: 'output' }, to: { node: 'view', port: 'input' } };
  const nodes = [
    { ...NODE_MODELS.number.create({ x: 0, y: 0 }, { refId: null }), id: 'in' },
    { ...NODE_MODELS['monitor.number'].create({ x: 300, y: 0 }), id: 'view' },
  ];
  return serializeDocument({
    tool: 'words',
    version: 2,
    sheets: [
      { ...createCalculatorSheet('ca', 'One'), nodes, edges: [wire] },
      createCalculatorSheet('cb', 'Two'),
      createNumberSheet('na', 'Value'),
    ],
  });
}

export const wordsSide: Side = {
  tool: 'words',
  apart: false,
  kinds: { source: 'number', view: 'monitor.number' },
  open(saved = firstWords()) {
    const read = parseDocument(saved);
    if (!read.success) throw new Error(text(read.error));
    words.closeDocument();
    words.openDocument(read.document, FILE);
  },
  parts(saved) {
    const { sheets } = JSON.parse(saved) as Json;
    const parts: Parts = new Map();
    for (const { id: on, displayName, nodes = [], edges = [] } of sheets) {
      parts.set(`sheet ${on}`, displayName);
      for (const { id, type, name, x, y, int, signed = true } of nodes) {
        const kind = type === 'number' ? 'source' : 'view';
        const value = typeof int === 'string' ? String(BigInt(int)) : '';
        parts.set(
          `node ${on}/${String(id)}`,
          text([kind, name ?? '', x, y, value, kind === 'view' && signed])
        );
      }
      for (const { from, to } of edges) parts.set(`wire ${on}/${to.node}`, from.node);
    }
    return parts;
  },
  shown: active,
  add(kind, x, y) {
    const node =
      kind === 'source'
        ? NODE_MODELS.number.create({ x, y }, { refId: null })
        : NODE_MODELS['monitor.number'].create({ x, y });
    doc().addNode(active(), node as never);
    return node.id;
  },
  move: (node, x, y) => doc().moveNode(active(), node, x, y),
  name: (node, name) => doc().setNodeName(active(), node, name),
  value: (node, value) => doc().setNumberNodeValue(active(), node, { int: BigInt(value) }),
  type: (node, value) => words.historyTyping(field, () => wordsSide.value(node, value)),
  remove: node => doc().removeNode(active(), node),
  connect: (from, to) =>
    doc().connect(active(), { node: from, port: 'output' }, { node: to, port: 'input' }),
  disconnect: to => doc().disconnectReceiver(active(), { node: to, port: 'input' }),
  addSheet() {
    const id = words.addSheet('calculator');
    // As the tool's surface does once it's drawn
    words.showActiveSheet();
    return { id, name: doc().sheets[id].displayName };
  },
  renameSheet: (id, name) => words.renameSheet(id, name),
  select: id => words.setActiveSheet(id),
  look(x, y, node) {
    doc().setViewport(active(), 1.5, { x, y });
    if (node !== null) words.useCalculatorStore.getState().select(node, false);
  },
  step: direction => void words.applyHistoryStep(direction),
  flush: words.flushHistory,
  save: () => words.markSaved(FILE),
  view() {
    const shown = doc().sheets[active()];
    return shown.type === 'calculator'
      ? {
          shown: shown.id,
          zoom: shown.zoom,
          pan: shown.pan,
          selected: [...words.useCalculatorStore.getState().selected],
        }
      : { shown: shown.id };
  },
  definition: () => undefined,
};
