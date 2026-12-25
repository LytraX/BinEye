/**
 * Chain instances that repeat or are bypassed though their chain can't be: the sheet keeps them, and
 * they come to the engine again after an undo or as a file comes back. What the sync sends then is
 * the engine's own scenario, `src-shared/ops/graphs/edits-kept-instances.json`, which says that the
 * engine takes it and what it gives
 */
import { readFileSync } from 'node:fs';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer/schema';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { BmEdit, BmGraph } from '@shared/tools/bitsmixer/client/types';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { manifestReader } from '@shared/tools/bitsmixer/projection/read-manifest';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { projectGraph } from './graph-glue';
import { GraphSync } from './graph-sync';

const at = { x: 0, y: 0 };
const wire = (from: string, to: string) => {
  const end = (text: string) => ({ node: text.split('.')[0], port: text.split('.')[1] });
  return { from: end(from), to: end(to) };
};

function chainOf(id: string, inputs: string[], op: string, ports: string[], pair: boolean) {
  const nodeOf = (port: string) => `${port}n`;
  const doc = {
    id: `ch-${id.repeat(32)}`,
    hash: '',
    defVersion: 1,
    history: [],
    card: { name: id, description: '', aliases: [], category: 'chain', colour: null },
    inputs: inputs.map(port => ({ port, node: nodeOf(port) })),
    outputs: [{ port: 'o1', node: 'o1n' }],
    params: [],
    pair: pair ? { from: 'i1', to: 'o1' } : null,
    sheet: {
      nodes: [
        ...inputs.map((port, order) => ({
          ...{ type: 'chainInput', id: nodeOf(port), port, valueType: 'bytes', order, name: port },
          ...at,
        })),
        { id: 'op', type: 'op', ...at, op, opVersion: 1, params: {}, forms: {} },
        {
          ...{ type: 'chainOutput', id: 'o1n', port: 'o1', valueType: 'bytes', order: 2 },
          ...{ name: 'o1', ...at },
        },
      ],
      edges: [
        ...inputs.map((port, k) => wire(`${nodeOf(port)}.out`, `op.${ports[k]}`)),
        wire('op.out', 'o1n.in'),
      ],
    },
    sources: [],
    view: { zoom: 1, pan: at },
  } as unknown as ChainDoc;
  doc.hash = hashChain(doc);
  return doc;
}

/** Joins its two inputs, with no pair */
const TWO = chainOf('a', ['i1', 'i2'], 'bytes.join.concat', ['a', 'b'], false);
/** Reverses its input, which never fails */
const FLIP = chainOf('b', ['i1'], 'bytes.order.reverse', ['in'], true);

const instance = (id: string, doc: ChainDoc, more: object) => ({
  ...{ id, type: 'chain', ...at, chain: doc.id, hash: doc.hash, params: {}, forms: {} },
  ...more,
});
const INSTANCES = ['repeats', 'bypassed', 'untilFails'];
const manifest = {
  ...{ tool: 'bitsmixer', version: 1, id: `doc-${'0'.repeat(32)}` },
  sheets: [
    {
      ...{ id: 'sheet-1', displayName: 'Sheet 1', zoom: 1, pan: at },
      nodes: [
        { id: 'text', type: 'input', ...at, source: 'text' },
        { id: 'file', type: 'input', ...at, source: 'file' },
        instance('repeats', TWO, { repeat: { until: 'count', max: 2, pass: 'last' } }),
        instance('bypassed', TWO, { bypass: true }),
        instance('untilFails', FLIP, { repeat: { until: 'fails', max: 20, pass: 'last' } }),
        ...INSTANCES.map(id => ({
          ...{ id: `${id}Key`, type: 'op', ...at, op: 'bits.logic.xor', opVersion: 1 },
          ...{ params: { key: { hex: '07' } }, forms: {} },
        })),
      ],
      edges: [
        ...['repeats', 'bypassed'].flatMap(id => [
          wire('text.out', `${id}.i1`),
          wire('file.out', `${id}.i2`),
        ]),
        wire('file.out', 'untilFails.i1'),
        ...INSTANCES.flatMap(id => [
          wire('text.out', `${id}Key.in`),
          wire(`${id}.o1`, `${id}Key.key`),
        ]),
      ],
    },
  ],
  sources: ['text', 'file'].map(id => ({
    ...{ id, kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: '' },
  })),
  chains: [TWO, FLIP],
  masking: { algorithm: 'splitmix64-xor-v1', embedded: true },
} as unknown as ManifestDoc;

it('sends kept instances again as the engine scenario has them', async () => {
  const sheet = manifestReader(specOf).fromManifest(manifest).sheets[0] as BmSheet;
  const without: BmSheet = {
    nodes: sheet.nodes.filter(n => !INSTANCES.includes(n.id)),
    edges: sheet.edges.filter(e => ![e.from.node, e.to.node].some(id => INSTANCES.includes(id))),
  };
  const values = { text: '0123', file: '45' };
  const graphOf = (of: BmSheet, file = true) =>
    projectGraph(of, source =>
      source === 'text' || (source === 'file' && file) ? { text: values[source] } : null
    );
  const sent: BmEdit[][] = [];
  let loaded: BmGraph | undefined;
  let settled: () => void = () => undefined;
  const client = {
    load: (graph: BmGraph) => {
      loaded = graph;
      return Promise.resolve(1);
    },
    editAll: (edits: BmEdit[]) => Promise.resolve(sent.push(edits)),
  } as unknown as BmClient;
  const sync = new GraphSync(() => Promise.resolve(client), {
    synced: () => undefined,
    settled: () => settled(),
  });
  // Shown, deleted, undone, the file gone, the file back
  for (const graph of [
    graphOf(sheet),
    graphOf(without),
    graphOf(sheet),
    graphOf(sheet, false),
    graphOf(sheet),
  ])
    await new Promise<void>(done => {
      settled = done;
      sync.update(graph);
    });
  sync.dispose();
  const scenario = JSON.parse(
    readFileSync('src-shared/ops/graphs/edits-kept-instances.json', 'utf8')
  ) as { graph: BmGraph; steps: { edits?: BmEdit[] }[] };
  expect(loaded).toEqual(scenario.graph);
  expect(sent).toEqual(scenario.steps.flatMap(step => (step.edits ? [step.edits] : [])));
});
