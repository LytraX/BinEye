/**
 * Random small sheets, some of whose nodes have no value: what a wire without a value feeds has none
 * either, in the sheet's own rule (`missingInput`) and in the graph the engine gets. The engine runs
 * a parameter with no wire on the value typed on it, so a wire left out of the graph unsaid would
 * give a value made from it.
 */
import { opSpecs } from 'virtual:bitsmixer-ops';
import type { BmChain, BmGraph } from '../client/types';
import { graphProjection } from './graph';
import { hiddenOwner } from './hidden-ids';
import { portRules } from './ports';
import { DEFAULT_REPEAT } from './repeat-form';
import { reportPortId } from './report-markdown';
import type { BmEdge, BmSheet, BmUiNode } from './sheet';

const specs = new Map(opSpecs.map(spec => [spec.id, spec]));
const specOf = (id: string) => specs.get(id);
const { projectGraph } = graphProjection(specOf);
const { missingInput, wireEmpty } = portRules(specOf);

const at = { x: 0, y: 0 };
const hashOf = (n: number) => `sha256:${String(n).repeat(64)}`;

/**
 * Chains of two inputs, the second with a default. In the first, o1 is made from A, o2 from A and
 * the promoted key, o3 from B, and o4 from nothing. The others hold it, run once or repeated: A
 * goes to its A, B to its key
 */
const PARTS = hashOf(0);
const HOLDS = hashOf(1);
const REPEATS = hashOf(2);
const definitionOf = (hash: string) => ({
  hash,
  params: hash === PARTS ? [{ id: 'k', order: 0, targets: [{ node: 'x', param: 'key' }] }] : [],
  pair: { from: 'i1', to: 'o1' },
  sheet: {
    nodes: [
      { type: 'chainInput', id: 'i1', port: 'i1', valueType: 'bytes', order: 0, name: 'A' },
      {
        ...{ type: 'chainInput', id: 'i2', port: 'i2', valueType: 'bytes', order: 1, name: 'B' },
        default: { form: 'hex', value: '01' },
      },
      { type: 'op', id: 'x', op: 'bits.logic.xor', params: { key: { hex: '01' } } },
      ...[1, 2, 3, 4].map(n => ({
        ...{ type: 'chainOutput', id: `o${n}`, port: `o${n}`, valueType: 'bytes', order: n },
        name: `Out ${n}`,
      })),
    ],
    edges: [],
  },
});

const boundary = {
  i1: { type: 'chainInput', port: 'i1', valueType: 'bytes' },
  i2: { type: 'chainInput', port: 'i2', valueType: 'bytes', default: { hex: '01' } },
};
const outputs = (from: (n: number) => string | undefined) =>
  [1, 2, 3, 4].map(n => ({ port: `o${n}`, from: from(n), valueType: 'bytes' }));
const holding = (runs: object) => ({
  nodes: { ...boundary, c: { type: 'chain', chain: PARTS, params: {}, ...runs } },
  wires: [
    { from: 'i1.out', to: 'c.i1' },
    { from: 'i2.out', to: 'c.k' },
  ],
  outputs: outputs(n => `c.o${n}`),
  params: [],
  pair: { from: 'i1', to: 'o1' },
});
const repeat = DEFAULT_REPEAT;
const chains = {
  graph: {
    [PARTS]: {
      nodes: {
        ...boundary,
        r: { type: 'op', op: 'bytes.order.reverse' },
        x: { type: 'op', op: 'bits.logic.xor', params: { key: { hex: '01' } } },
        d: { type: 'op', op: 'bytes.order.reverse' },
      },
      wires: [
        { from: 'i1.out', to: 'r.in' },
        { from: 'i1.out', to: 'x.in' },
        { from: 'i2.out', to: 'd.in' },
      ],
      outputs: outputs(n => ['r.out', 'x.out', 'd.out'][n - 1]),
      params: [{ id: 'k', targets: ['x.key'] }],
      pair: { from: 'i1', to: 'o1' },
    },
    [HOLDS]: holding({}),
    [REPEATS]: holding({ repeat }),
  } as unknown as Record<string, BmChain>,
  names: {},
};

/** An instance: its definition, how it runs, and what comes into its ports (null: no wire) */
interface Instance {
  hash: string;
  runs: 'once' | 'repeated' | 'bypassed';
  a: boolean | null;
  b: boolean | null;
  key: boolean | null;
}

/** Whether an instance's output has a value */
function instanceGives({ hash, runs, a, b, key }: Instance, port: string): boolean {
  const main = a === true;
  if (runs === 'bypassed') return port === 'o1' && main;
  if ((runs === 'repeated' || hash === REPEATS) && !main) return false;
  // What the first definition gets, in the instance or inside it
  const [fixed, ownKey] = hash === PARTS ? [b, key] : [true, b];
  switch (port) {
    case 'o1':
      return main;
    case 'o2':
      return main && ownKey !== false;
    case 'o3':
      return fixed !== false;
    default:
      return false;
  }
}

function randomOf(seed: number) {
  let state = seed;
  return (n: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 16) % n;
  };
}

interface Made {
  sheet: BmSheet;
  /** Every output of the sheet, `node.port`, and whether it has a value */
  has: Map<string, boolean>;
  /** The wired letters of the Checks and slots of the Reports, and whether they get a value */
  read: Map<string, boolean>;
  sources: Map<string, boolean>;
}

/** Nodes from first to last, each port wired from one before it, or not at all */
function randomSheet(seed: number): Made {
  const random = randomOf(seed);
  const nodes: BmUiNode[] = [];
  const edges: BmEdge[] = [];
  const has = new Map<string, boolean>();
  const read = new Map<string, boolean>();
  const sources = new Map<string, boolean>();
  /** Wires a port, two times of three: `true`, `false` for one without a value, null for no wire */
  const wire = (node: string, port: string): boolean | null => {
    const from = [...has.keys()];
    if (!from.length || random(3) === 0) return null;
    const end = from[random(from.length)];
    const dot = end.indexOf('.');
    const raw = random(8) === 0;
    edges.push({
      from: { node: end.slice(0, dot), port: end.slice(dot + 1) },
      to: { node, port },
      ...(raw ? { converter: { op: 'a.newer.op', params: {}, raw: { op: 'a.newer.op' } } } : {}),
    });
    return !raw && has.get(end) === true;
  };
  const count = 4 + random(9);
  for (let k = 0; k < count; k++) {
    const id = `n${k}`;
    const op = (name: string, params: object = {}, more: object = {}) =>
      nodes.push({ kind: 'op', id, op: name, params, ...at, ...more } as unknown as BmUiNode);
    switch (random(10)) {
      case 0: {
        const value = random(3) > 0;
        sources.set(`s${k}`, value);
        const kind = random(2) ? 'file' : 'input';
        nodes.push({ kind, id, source: `s${k}`, ...at } as unknown as BmUiNode);
        has.set(`${id}.out`, value);
        break;
      }
      case 1:
        nodes.push({ kind: 'opaque', id, raw: {}, ...at } as unknown as BmUiNode);
        has.set(`${id}.out`, false);
        break;
      case 2:
        nodes.push({ kind: 'reroute', id, ...at } as unknown as BmUiNode);
        has.set(`${id}.out`, wire(id, 'in') === true);
        break;
      case 3: {
        op('bits.logic.xor', { key: { hex: '01' } });
        const main = wire(id, 'in');
        const key = wire(id, 'key');
        has.set(`${id}.out`, main === true && key !== false);
        break;
      }
      case 4: {
        op('bits.logic.xor', { key: { hex: '01' } }, { bypass: true });
        const main = wire(id, 'in');
        wire(id, 'key');
        has.set(`${id}.out`, main === true);
        break;
      }
      case 5: {
        // Its password can be left out
        op('compress.archive.extract', { path: 'a' });
        const main = wire(id, 'in');
        const password = wire(id, 'password');
        const path = wire(id, 'path');
        has.set(`${id}.out`, main === true && password !== false && path !== false);
        break;
      }
      case 6: {
        const hash = [PARTS, PARTS, HOLDS, REPEATS][random(4)];
        const runs = (['once', 'repeated', 'bypassed'] as const)[random(3)];
        nodes.push({
          ...{ kind: 'chain', id, definition: definitionOf(hash), params: {}, ...at },
          raw: runs === 'bypassed' ? { bypass: true } : {},
          ...(runs === 'repeated' ? { repeat } : {}),
        } as never);
        const a = wire(id, 'i1');
        const b = wire(id, 'i2');
        const key = hash === PARTS ? wire(id, 'k') : null;
        for (const port of ['o1', 'o2', 'o3', 'o4'])
          has.set(`${id}.${port}`, instanceGives({ hash, runs, a, b, key }, port));
        break;
      }
      case 7: {
        const row = { id: 'r1', what: { input: 'a', prop: 'size' }, test: 'gt' };
        nodes.push({
          ...{ kind: 'monitor.check', id, inputs: ['a'], width: 1, height: 1, ...at },
          rows: [{ ...row, against: { kind: 'typed', text: '0' } }],
        } as unknown as BmUiNode);
        const letter = wire(id, 'a');
        if (letter !== null) read.set(`${id}.a`, letter);
        break;
      }
      case 8: {
        const slot = { text: '${x}', syntax: 'dollar', slots: [{ name: 'x' }], images: [] };
        nodes.push({
          ...{ kind: 'monitor.report', id, mode: 'preview', width: 1, height: 1, ...at },
          ...slot,
        } as unknown as BmUiNode);
        const port = reportPortId('x');
        const value = wire(id, port);
        if (value !== null) read.set(`${id}.${port}`, value);
        break;
      }
      default:
        op('bytes.order.reverse');
        has.set(`${id}.out`, wire(id, 'in') === true);
    }
  }
  return { sheet: { nodes, edges, chains }, has, read, sources };
}

/** Whether the engine gives a node's output a value: what it says it does with `noValue` */
function engineGives(graph: BmGraph, node: string, port: string): boolean {
  const n = graph.nodes[node];
  if (!n) return false;
  if (n.type === 'input') return true;
  const into = (graph.wires ?? []).filter(w => w.to.startsWith(`${node}.`));
  const wired = (id: string) => {
    const from = into.find(w => w.to === `${node}.${id}`)?.from;
    if (!from) return null;
    const dot = from.lastIndexOf('.');
    return engineGives(graph, from.slice(0, dot), from.slice(dot + 1));
  };
  if (n.type === 'op' && n.bypass) return wired('in') === true;
  const stopped = (id: string) => (n.noValue?.includes(id) ? false : wired(id));
  if (n.type === 'chain')
    return instanceGives(
      {
        hash: n.chain,
        runs: n.bypass ? 'bypassed' : n.repeat ? 'repeated' : 'once',
        a: stopped('i1'),
        b: stopped('i2'),
        key: stopped('k'),
      },
      port
    );
  if (n.noValue?.length || into.some(w => wired(w.to.slice(node.length + 1)) === false))
    return false;
  return wired('in') === true;
}

it('gives no value from a wire that has none, on 3000 random sheets', () => {
  let without = 0;
  for (let seed = 1; seed <= 3000; seed++) {
    const { sheet, has, read, sources } = randomSheet(seed);
    const graph = projectGraph(sheet, source =>
      source && sources.get(source) ? { hex: '00' } : null
    );
    const facts = { source: (s: string | null) => !!s && sources.get(s) === true };
    for (const [end, value] of has) {
      const [node, port] = end.split('.');
      const missing = missingInput(sheet, node, facts, { output: port });
      const wire = { from: { node, port }, to: { node: 'any', port: 'in' } };
      const gives = missing === null && !wireEmpty(sheet, wire, facts);
      expect({ seed, end, value: gives }).toEqual({ seed, end, value });
      const reroute = sheet.nodes.some(n => n.id === node && n.kind === 'reroute');
      if (!reroute)
        expect({ seed, end, value: engineGives(graph, node, port) }).toEqual({ seed, end, value });
      if (!value) without++;
    }
    // A chain may read its ports' values first: a wire without one isn't the engine's
    const instances = Object.keys(graph.nodes).filter(id => graph.nodes[id].type === 'chain');
    for (const { from, to } of graph.wires ?? []) {
      if (!instances.includes(to.split('.')[0])) continue;
      const [node, port] = from.split('.');
      expect({ seed, to, value: engineGives(graph, node, port) }).toEqual({
        seed,
        to,
        value: true,
      });
    }
    for (const [end, value] of read) {
      const [node, port] = end.split('.');
      const given = missingInput(sheet, node, facts, { port }) === null;
      expect({ seed, end, value: given }).toEqual({ seed, end, value });
      // A row whose letter has no value is counted, and none of its ops is in the graph
      if (port !== 'a') continue;
      const ops = Object.keys(graph.nodes).filter(id => hiddenOwner(id) === node);
      expect({ seed, end, value: ops.length > 1 }).toEqual({ seed, end, value });
    }
  }
  expect(without).toBeGreaterThan(3000);
});
