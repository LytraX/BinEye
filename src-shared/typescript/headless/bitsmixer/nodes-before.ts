/** The nodes a value in the engine's graph is made from */
import { bypassPair, isBypassPair } from '../../tools/bitsmixer/op-spec';
import type { BmChain, BmGraph } from '../../tools/bitsmixer/client/types';
import type { OpLookup } from '../../tools/bitsmixer/projection/ports';

type GraphNode = BmChain['nodes'][string];
/** A node by its path: inside a chain, the chain's node first */
export type NodeBefore = [path: string, node: GraphNode];
interface Port {
  node: string;
  port: string;
}

function portOf(end: string): Port {
  const dot = end.lastIndexOf('.');
  return { node: end.slice(0, dot), port: end.slice(dot + 1) };
}

type Scope = Pick<BmGraph, 'nodes' | 'wires'> | BmChain;

const wiresInto = new WeakMap<Scope, Map<string, { from: Port; port: string }[]>>();

/** A scope's wires by the node they go into: a walk would read every wire for each node */
export function wiresOf(scope: Scope, node: string): readonly { from: Port; port: string }[] {
  let byNode = wiresInto.get(scope);
  if (!byNode) {
    byNode = new Map();
    for (const { from, to } of scope.wires ?? []) {
      const end = portOf(to);
      const list = byNode.get(end.node) ?? [];
      list.push({ from: portOf(from), port: end.port });
      byNode.set(end.node, list);
    }
    wiresInto.set(scope, byNode);
  }
  return byNode.get(node) ?? [];
}

/** Nearest first. Only what `start` needs: not what feeds a chain's other outputs alone */
export function nodesBefore(graph: BmGraph, specOf: OpLookup, start: Port): NodeBefore[] {
  const found = new Map<string, GraphNode>();
  walk(graph, '', [start]);
  return [...found];

  function walk(scope: Scope, prefix: string, starts: Port[]): Set<string> {
    const nodes: Record<string, GraphNode | undefined> = scope.nodes;
    const queue = [...starts];
    const seen = new Set<string>();
    const reached = new Set<string>();
    const add = (port: Port) => {
      const key = `${port.node}.${port.port}`;
      if (!seen.has(key)) queue.push(port);
      seen.add(key);
    };
    for (const { node: id, port } of queue) {
      const node = nodes[id];
      if (!node) continue;
      reached.add(id);
      found.set(prefix + id, node);
      if (node.type === 'chainInput' && node.defaultFrom) add(portOf(node.defaultFrom));
      const takes = inputsFor(node, prefix + id, port);
      for (const { from, port: into } of wiresOf(scope, id)) if (takes(into)) add(from);
    }
    return reached;
  }

  /** Which inputs of a node an output of it needs; a chain's inner nodes are found on the way */
  function inputsFor(node: GraphNode, path: string, port: string): (input: string) => boolean {
    const all = () => true;
    if (node.type !== 'op' && node.type !== 'chain') return all;
    const chain = node.type === 'chain' ? graph.chains?.[node.chain] : undefined;
    if (node.bypass) {
      const spec = node.type === 'op' ? specOf(node.op) : undefined;
      const own = spec && bypassPair(spec);
      const pair = own && isBypassPair(own) ? own : chain?.pair;
      return pair ? input => input === pair.from : all;
    }
    if (!chain) return all;
    // A pass starts from the output of the one before it, whichever output is asked for
    const ends = node.type === 'chain' && node.repeat ? [chain.pair?.to, port] : [port];
    const reached = walk(
      chain,
      `${path}/`,
      chain.outputs.flatMap(o => (o.from && ends.includes(o.port) ? [portOf(o.from)] : []))
    );
    const unused = new Set([
      ...Object.entries(chain.nodes).flatMap(([id, inner]) =>
        inner.type === 'chainInput' && !reached.has(id) ? [inner.port] : []
      ),
      ...chain.params.flatMap(({ id, targets }) =>
        targets.some(target => reached.has(portOf(target).node)) ? [] : [id]
      ),
    ]);
    return input => !unused.has(input);
  }
}
