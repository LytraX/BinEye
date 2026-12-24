/**
 * Random small sheets, some of whose nodes have no value: what a wire without a value feeds has none
 * either, in the sheet's own rule (`missingInput`) and in the graph the engine gets. The engine runs
 * a parameter with no wire on the value typed on it, so a wire left out of the graph unsaid would
 * give a value made from it.
 */
import { opSpecs } from 'virtual:bitsmixer-ops';
import type { BmChain, BmGraph } from '../client/types';
import { chainInputDefaultEnd } from './index';
import { graphProjection } from './graph';
import { portRules } from './ports';
import type { BmEdge, BmSheet, BmUiNode } from './sheet';

const specs = new Map(opSpecs.map(spec => [spec.id, spec]));
const specOf = (id: string) => specs.get(id);
const { projectGraph } = graphProjection(specOf);
const { missingInput } = portRules(specOf);

const at = { x: 0, y: 0 };
const hash = `sha256:${'0'.repeat(64)}`;
/** A chain of two inputs, the second with a default, and two outputs, the second with nothing in it */
const definition = {
  hash,
  params: [],
  pair: null,
  sheet: {
    nodes: [
      { type: 'chainInput', id: 'i1', port: 'i1', valueType: 'bytes', order: 0, name: 'A' },
      {
        ...{ type: 'chainInput', id: 'i2', port: 'i2', valueType: 'bytes', order: 1, name: 'B' },
        default: { form: 'hex', value: '01' },
      },
      { type: 'chainOutput', id: 'o1', port: 'o1', valueType: 'bytes', order: 0, name: 'Out' },
      { type: 'chainOutput', id: 'o2', port: 'o2', valueType: 'bytes', order: 1, name: 'None' },
    ],
    edges: [],
  },
};
const chains = {
  graph: {
    [hash]: {
      nodes: {},
      outputs: [
        { port: 'o1', from: 'x.out', valueType: 'bytes' },
        { port: 'o2', valueType: 'bytes' },
      ],
    } as unknown as BmChain,
  },
  names: {},
};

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
  sources: Map<string, boolean>;
}

/** Nodes from first to last, each port wired from one before it, or not at all */
function randomSheet(seed: number): Made {
  const random = randomOf(seed);
  const nodes: BmUiNode[] = [];
  const edges: BmEdge[] = [];
  const has = new Map<string, boolean>();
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
    switch (random(8)) {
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
        nodes.push({ kind: 'chain', id, definition, raw: {}, params: {}, ...at } as never);
        const main = wire(id, 'i1');
        const other = wire(id, 'i2');
        has.set(`${id}.o1`, main === true && other !== false);
        has.set(`${id}.o2`, false);
        break;
      }
      default:
        op('bytes.order.reverse');
        has.set(`${id}.out`, wire(id, 'in') === true);
    }
  }
  return { sheet: { nodes, edges, chains }, has, sources };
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
  if (n.noValue?.length || into.some(w => wired(w.to.slice(node.length + 1)) === false))
    return false;
  const output = n.type === 'chain' ? graph.chains?.[n.chain]?.outputs : undefined;
  if (output && !output.find(o => o.port === port)?.from) return false;
  return wired(n.type === 'chain' ? 'i1' : 'in') === true;
}

it('gives no value from a wire that has none, on 3000 random sheets', () => {
  expect(chainInputDefaultEnd(definition.sheet.nodes[1] as never, 'i2')).not.toBeNull();
  let without = 0;
  for (let seed = 1; seed <= 3000; seed++) {
    const { sheet, has, sources } = randomSheet(seed);
    const graph = projectGraph(sheet, source =>
      source && sources.get(source) ? { hex: '00' } : null
    );
    for (const [end, value] of has) {
      const [node, port] = end.split('.');
      const reroute = sheet.nodes.some(n => n.id === node && n.kind === 'reroute');
      // A chain's second output is asked of what reads it: the chain itself runs
      if (port !== 'o2') {
        const missing = missingInput(sheet, node, new Set(), s => !!s && sources.get(s) === true);
        expect({ seed, end, value: missing === null }).toEqual({ seed, end, value });
      }
      if (!reroute)
        expect({ seed, end, value: engineGives(graph, node, port) }).toEqual({ seed, end, value });
      if (!value) without++;
    }
  }
  expect(without).toBeGreaterThan(3000);
});
