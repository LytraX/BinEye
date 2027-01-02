/**
 * An example of a node that isn't an op, as its drawing and as the document *Open in BitsMixer*
 * opens: the same nodes and wires, at the sizes the app's own nodes have.
 */
import { hashChain } from '@shared/format/bitsmixer/chains';
import { createManifest } from '@shared/format/bitsmixer/new-document';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { layoutGraph, type NodeSize } from '@shared/docs/drawing-layout';
import {
  opNode,
  portRef,
  type Drawing,
  type DrawingWords,
  type DrawnNode,
  type DrawnOp,
  type DrawnPort,
  type DrawnWire,
} from '@shared/docs/drawing';
import {
  NODE_ENTRIES,
  type EntryKind,
  type NodeEntryPort,
} from '@shared/tools/bitsmixer/node-entries';
import { newRequest } from '@shared/tools/bitsmixer/projection/request';
import type { StoredReply } from '@shared/format/bitsmixer/stored-reply';
import type { ExampleNode, ExampleReply, ExampleView, NodeExample } from './examples';

/** What a drawing needs of the app: an op by its id, and the words */
export interface GraphTools {
  opOf: (id: string) => DrawnOp;
  words: DrawingWords;
  t: (key: NonNullable<NodeEntryPort['nameKey']>) => string;
}

type Json = Record<string, unknown>;

/** The page's own node, in every example that has one */
const SUBJECT = 'node';

const isOp = (node: ExampleNode): node is Extract<ExampleNode, { kind: 'op' }> =>
  node.kind === 'op';
const isViewKind = (kind: string) => kind.startsWith('monitor.');
const isView = (node: ExampleNode): node is ExampleView => isViewKind(node.kind);

/** A GET's reply as a document without entries has it: the bytes as its source's text, the body first */
function replySource({ address, body }: ExampleReply): Json {
  const size = new TextEncoder().encode(body).length;
  const headers = [
    { name: 'Content-Type', value: 'application/json' },
    { name: 'Content-Length', value: String(size) },
  ];
  const lines = ['HTTP/1.1 200 OK', ...headers.map(({ name, value }) => `${name}: ${value}`)];
  const head = `${lines.join('\r\n')}\r\n\r\n`;
  const reply: StoredReply = {
    version: 1,
    // No request's: it says nothing of a change of the node
    requestKey: 'example',
    ...{ http: '1.1', status: 200, reason: 'OK', headers, size },
    ...{ sentAt: Date.UTC(2026, 11, 15, 9), tookMs: 42 },
    times: { name: 3.1, connect: 8.4, tls: 11.2, send: 0.1, wait: 18.9, receive: 0.3 },
    address,
    request: {
      ...{ version: 1, method: 'GET', address },
      headers: [{ name: 'Host', value: [{ text: new URL(address).host }] }],
    },
    raw: { head: head.length },
  };
  return { form: 'text', value: `${body}${head}`, reply };
}

/** A node's own ports, and those it has because of what it holds */
function portsOf(
  id: string,
  kind: EntryKind,
  example: Pick<NodeExample, 'ports'>,
  { words, t }: GraphTools,
  wired: ReadonlySet<string>
): Pick<DrawnNode, 'inputs' | 'outputs'> {
  const entry = NODE_ENTRIES[kind];
  const own = example.ports?.[id] ?? [];
  const list = (side: 'in' | 'out'): DrawnPort[] => [
    ...(side === 'in' ? entry.inputs : entry.outputs)
      .filter(port => !own.some(({ id }) => id === port.id))
      .map(port => ({
        id: port.id,
        label: port.nameKey ? t(port.nameKey) : '',
        type: port.type,
        words: words.typeWords(port.type),
      })),
    ...own
      .filter(port => port.side === side)
      .map(({ id, label, type }) => ({ id, label, type, words: words.typeWords(type) })),
  ];
  const mark = (ports: DrawnPort[]) =>
    ports.map(port => (wired.has(port.id) ? { ...port, wired: true } : port));
  return { inputs: mark(list('in')), outputs: mark(list('out')) };
}

/** How a kind is drawn: what gives or shows one value is that value, the others have their rows */
function drawnKind(kind: EntryKind, ports: Pick<DrawnNode, 'inputs' | 'outputs'>) {
  if (kind === 'reroute') return 'dot';
  const { inputs, outputs } = ports;
  if (NODE_ENTRIES[kind].category === 'monitor')
    return inputs.length === 1 && !outputs.length ? 'result' : 'op';
  return inputs.length + outputs.length === 1 && kind !== 'tree'
    ? inputs.length
      ? 'result'
      : 'input'
    : 'op';
}

function valueOf(
  node: Exclude<ExampleNode, { kind: 'op' | 'reroute' | 'request.http' }>
): DrawnNode['value'] {
  switch (node.kind) {
    case 'input':
      return node.hex === undefined
        ? { form: 'text', text: node.text ?? '' }
        : { form: 'hex', text: node.hex };
    case 'input.number':
      return { form: 'text', text: String(node.value) };
    case 'input.list':
      return { form: 'text', text: node.items.join('\n') };
    default:
      return node.shows;
  }
}

interface DrawnAs {
  value?: DrawnNode['value'];
  /** Its title is a name somebody gave it */
  named?: boolean;
  wired?: ReadonlySet<string>;
}

/** A node of an entry's kind, drawn alone or in an example */
export function drawnEntry(
  id: string,
  kind: EntryKind,
  title: string,
  example: Pick<NodeExample, 'ports'>,
  tools: GraphTools,
  { value, named, wired = new Set() }: DrawnAs = {}
): DrawnNode {
  const entry = NODE_ENTRIES[kind];
  const ports = portsOf(id, kind, example, tools, wired);
  const drawn = value ? drawnKind(kind, ports) : kind === 'reroute' ? 'dot' : 'op';
  const bare = (port: DrawnPort) => ({ ...port, label: '' });
  return {
    id,
    kind: drawn,
    title,
    category: entry.category,
    // The app shows an input's icon beside a name of its own, and the others' always
    icon: named || entry.category !== 'input' ? kind : '',
    // A value's own port stands beside it
    inputs: drawn === 'result' ? ports.inputs.map(bare) : ports.inputs,
    params: [],
    outputs: drawn === 'input' ? ports.outputs.map(bare) : ports.outputs,
    ...(value ? { value } : {}),
  };
}

const wiresOf = ({ wires }: NodeExample): DrawnWire[] =>
  wires.map(([from, to]) => ({ from: portRef(from), to: portRef(to) }));

export function exampleDrawing(example: NodeExample, tools: GraphTools): Drawing {
  const wires = wiresOf(example);
  const wiredOn = (id: string) =>
    new Set(
      wires.flatMap(({ from, to }) => [
        ...(from.node === id ? [from.port] : []),
        ...(to.node === id ? [to.port] : []),
      ])
    );
  return {
    tool: 'bitsmixer',
    nodes: Object.entries(example.nodes).map(([id, node]) => {
      if (isOp(node))
        return opNode(id, tools.opOf(node.op), tools.words, node.params ?? {}, wiredOn(id));
      const name = 'name' in node ? node.name : undefined;
      const title = name ?? tools.t(NODE_ENTRIES[node.kind].titleKey);
      if (node.kind === 'request.http') {
        const wired = wiredOn(id);
        const drawn = drawnEntry(id, node.kind, title, example, tools, { wired });
        const label = tools.t('tools.bitsmixer.nodes.request.inputs.address');
        return {
          ...drawn,
          // As on the node, which shows the others once they are asked for
          inputs: drawn.inputs.filter(port => wired.has(port.id)),
          params: [{ id: 'address', label, value: node.address }],
        };
      }
      const value = node.kind === 'reroute' ? undefined : valueOf(node);
      const drawn = drawnEntry(id, node.kind, title, example, tools, {
        ...(value ? { value } : {}),
        named: name !== undefined,
        wired: wiredOn(id),
      });
      if (node.kind !== 'input.list') return drawn;
      const type = `list<${node.type}>`;
      const words = tools.words.typeWords(type);
      return { ...drawn, outputs: drawn.outputs.map(port => ({ ...port, type, words })) };
    }),
    wires,
  };
}

// ---- the document --------------------------------------------------------------------------------

const HEADER = 24;
const GAP = { x: 90, y: 40 };

/** A size whose ports are about where the app's are: the inputs at the top, the outputs below */
const sized = (width: number, height: number): NodeSize => ({
  width,
  height,
  portY: (_, side) => (side === 'in' ? HEADER + 16 : height - 21),
});

const VIEW_SIZES: Partial<Record<EntryKind, { width: number; height: number }>> = {
  'monitor.hex': { width: 600, height: 160 },
  'monitor.image': { width: 360, height: 300 },
  'monitor.diff': { width: 560, height: 260 },
  'monitor.report': { width: 760, height: 280 },
  'monitor.check': { width: 560, height: 260 },
};
const VIEW_SIZE = { width: 440, height: 200 };

/** A result's view is as low as a view can be */
const RESULT_SIZE = { width: 440, height: 160 };

function manifestNode(
  id: string,
  node: ExampleNode,
  tools: GraphTools,
  sources: Json[]
): { node: Json; size: NodeSize } {
  const name = 'name' in node && node.name ? { name: node.name } : {};
  const source = (form: string, value: string) => {
    const own = `src-${id}`;
    sources.push({ id: own, kind: 'data', kindVersion: 1, mode: 'inline', form, value });
    return own;
  };
  if (isOp(node)) {
    const { spec } = tools.opOf(node.op);
    return {
      node: {
        type: 'op',
        op: node.op,
        opVersion: spec.version,
        params: { ...node.params },
        forms: {},
      },
      size: sized(320, 96 + spec.inputs.length * 28 + spec.params.length * 34),
    };
  }
  if (isView(node)) {
    const [, monitorType] = node.kind.split('.');
    const own = { ...(id === SUBJECT ? (VIEW_SIZES[node.kind] ?? VIEW_SIZE) : RESULT_SIZE) };
    const size = { ...own, ...(node.fields as Partial<typeof own> | undefined) };
    const versioned = node.kind === 'monitor.hex' || node.kind === 'monitor.text';
    return {
      node: {
        type: 'monitor',
        monitorType,
        ...(versioned ? {} : { kindVersion: 1 }),
        ...own,
        ...node.fields,
        ...name,
      },
      size: sized(size.width, size.height + HEADER),
    };
  }
  switch (node.kind) {
    case 'input': {
      const [form, value] = node.hex === undefined ? ['text', node.text ?? ''] : ['hex', node.hex];
      return {
        node: { type: 'input', source: source(form, value), width: 440, ...name },
        size: sized(440, 170),
      };
    }
    case 'input.number':
      return {
        node: { type: 'numberInput', text: String(node.value), bits: 64, signed: false, ...name },
        size: sized(300, 150),
      };
    case 'input.list':
      return {
        node: {
          type: 'listInput',
          source: source('text', node.items.join('\n')),
          itemType: node.type,
          width: 360,
          ...name,
        },
        size: sized(360, 270),
      };
    case 'tree':
      return {
        node: { type: 'tree', kindVersion: 1, width: 480, height: 200, ...node.fields },
        size: sized(480, 224),
      };
    case 'request.http': {
      const own = `src-${id}`;
      const inline = { id: own, kind: 'data', kindVersion: 1, mode: 'inline' };
      sources.push({ ...inline, ...replySource(node.reply) });
      const request = { ...newRequest(), address: node.address };
      return {
        node: { type: 'request.http', kindVersion: 1, source: own, request },
        size: sized(380, 370),
      };
    }
    case 'reroute':
      return { node: { type: 'reroute' }, size: { width: 32, height: 32, portY: () => 16 } };
    default:
      throw new Error(`a ${node.kind} is only in a chain`);
  }
}

const manifestWires = (example: NodeExample) =>
  wiresOf(example).map(({ from, to }) => ({ from: { ...from }, to: { ...to } }));

/** The nodes of a sheet at their places */
function placed(nodes: ReadonlyMap<string, { node: Json; size: NodeSize }>, wires: DrawnWire[]) {
  const ids = [...nodes.keys()];
  const sizeOf = (id: string) => (nodes.get(id) as { size: NodeSize }).size;
  const { places } = layoutGraph(ids, wires, sizeOf, GAP);
  return [...nodes].map(([id, { node }]) => ({ id, ...places.get(id), ...node }));
}

/** The example as a document: its graph on a sheet, or the chain it shows used on one */
export function exampleDocument(title: string, example: NodeExample, tools: GraphTools): unknown {
  const manifest = createManifest('doc-example');
  const sources: Json[] = [];
  const isChain = Object.values(example.nodes).some(node => node.kind === 'chainInput');
  const chain = isChain ? chainOf(title, example, tools) : null;
  const used: NodeExample = chain ? usedChain(example) : example;
  const nodes = new Map(
    Object.entries(used.nodes).map(([id, node]) => [id, manifestNode(id, node, tools, sources)])
  );
  if (chain)
    nodes.set(CHAIN_NODE, {
      node: { type: 'chain', chain: chain.id, hash: chain.hash, params: {} },
      size: sized(300, 170),
    });
  return {
    ...manifest,
    sheets: [
      {
        ...manifest.sheets[0],
        displayName: title,
        nodes: placed(nodes, wiresOf(used)),
        edges: manifestWires(used),
      },
    ],
    sources,
    ...(chain ? { chains: [chain] } : {}),
  };
}

// ---- a chain -------------------------------------------------------------------------------------

const CHAIN_NODE = 'chain';
const CHAIN_ID = `ch-${'d0c'.padEnd(32, '0')}`;

/** A sheet that uses the chain once: what its input shows goes in, and a view has what comes out */
function usedChain({ nodes }: NodeExample): NodeExample {
  const shown = (kind: 'chainInput' | 'chainOutput') => {
    const node = Object.values(nodes).find(n => n.kind === kind);
    if (!node || !('shows' in node)) throw new Error(`the example has no ${kind}`);
    return node.shows;
  };
  return {
    id: 'used',
    nodes: {
      data: { kind: 'input', text: shown('chainInput').text },
      view: { kind: 'monitor.text', name: 'Hex', shows: shown('chainOutput') },
    },
    wires: [
      ['data.out', `${CHAIN_NODE}.i1`],
      [`${CHAIN_NODE}.o1`, 'view.in'],
    ],
  };
}

/** The example's graph as a chain of one input and one output, which its test value runs alone */
function chainOf(title: string, example: NodeExample, tools: GraphTools): ChainDoc {
  const nodes = new Map<string, { node: Json; size: NodeSize }>();
  const ports = { chainInput: '', chainOutput: '' };
  for (const [id, node] of Object.entries(example.nodes)) {
    if (node.kind !== 'chainInput' && node.kind !== 'chainOutput') {
      nodes.set(id, manifestNode(id, node, tools, []));
      continue;
    }
    ports[node.kind] = id;
    const input = node.kind === 'chainInput';
    nodes.set(id, {
      node: {
        type: node.kind,
        port: input ? 'i1' : 'o1',
        name: node.name,
        order: 0,
        valueType: input ? 'bytes' : 'text',
        ...(input ? { test: { form: 'text', value: node.shows.text } } : {}),
      },
      size: sized(300, 140),
    });
  }
  const chain = {
    id: CHAIN_ID,
    defVersion: 1,
    hash: `sha256:${'0'.repeat(64)}`,
    history: [],
    card: { name: title },
    inputs: [{ port: 'i1', node: ports.chainInput }],
    outputs: [{ port: 'o1', node: ports.chainOutput }],
    params: [],
    pair: null,
    sources: [],
    sheet: { nodes: placed(nodes, wiresOf(example)), edges: manifestWires(example) },
    view: { zoom: 1, pan: { x: 60, y: 60 } },
  } as unknown as ChainDoc;
  return { ...chain, hash: hashChain(chain) };
}
