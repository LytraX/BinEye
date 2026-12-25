import type { BmChain, BmGraph } from '../client/types';
import { isList } from '../list-types';
import type { OpLookup } from './ports';

/** The wires whose type the engine refuses: a single value where a list goes, or a list too many */
export function refusedWires(
  graph: BmGraph | BmChain,
  chains: Record<string, BmChain>,
  specOf: OpLookup
): string[] {
  const outputs = 'outputs' in graph ? graph.outputs : [];
  const into = (node: string) => (graph.wires ?? []).filter(w => w.to.startsWith(`${node}.`));
  const bad = new Set<string>();
  const known = new Map<string, boolean>();
  const hasList = (from: string): boolean => {
    const list = known.get(from) ?? listFrom(from);
    known.set(from, list);
    return list;
  };
  const listFrom = (from: string): boolean => {
    const dot = from.lastIndexOf('.');
    const [id, port] = [from.slice(0, dot), from.slice(dot + 1)];
    const node = graph.nodes[id];
    const wires = into(id).map(({ from: start, to }) => ({
      ...{ to, list: hasList(start) },
      port: to.slice(id.length + 1),
    }));
    if (node.type === 'input') return false;
    if (node.type === 'chainInput') return isList(node.valueType);
    if (node.type === 'chain') {
      const inner = chains[node.chain];
      const takes = (name: string) =>
        Object.values(inner.nodes).some(
          n => n.type === 'chainInput' && n.port === name && isList(n.valueType)
        );
      const lists = inner.outputs.some(o => isList(o.valueType));
      for (const wire of wires)
        if (takes(wire.port) ? !wire.list : wire.list && lists) bad.add(wire.to);
      const passed = wires.find(wire => wire.port === inner.pair?.from);
      const declared = isList(inner.outputs.find(o => o.port === port)?.valueType ?? '');
      if (node.bypass && port === inner.pair?.to) return passed?.list ?? declared;
      return declared || wires.some(wire => wire.list && !takes(wire.port));
    }
    const spec = specOf(node.op);
    const takes = (name: string) =>
      spec?.inputs.some(p => p.id === name && p.type === 'list') ?? false;
    const gives = spec?.outputs.some(p => p.id === port && p.type === 'list') ?? false;
    for (const wire of wires)
      if (takes(wire.port) ? !wire.list : wire.list && gives) bad.add(wire.to);
    return gives || wires.some(wire => wire.list && !takes(wire.port));
  };
  for (const { from } of graph.wires ?? []) hasList(from);
  for (const id of Object.keys(graph.nodes)) hasList(`${id}.out`);
  for (const { port, from, valueType } of outputs)
    if (from && hasList(from) !== isList(valueType)) bad.add(port);
  return [...bad];
}
