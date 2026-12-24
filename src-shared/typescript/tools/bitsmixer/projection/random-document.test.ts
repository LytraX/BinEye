/**
 * Random documents with lists, chains in chains and wires that bring nothing: what the page says has
 * no value is what has none, and the engine takes every graph, whatever is missing
 */
import { opSpecs } from 'virtual:bitsmixer-ops';
import type { BmChain, BmGraph } from '../client/types';
import { isList } from '../list-types';
import { graphProjection } from './graph';
import { portRules } from './ports';
import { FAILED, NONE, randomDocument } from './random-document-test-utils';
import { manifestReader } from './read-manifest';

const specs = new Map(opSpecs.map(spec => [spec.id, spec]));
const specOf = (id: string) => specs.get(id);
const { fromManifest } = manifestReader(specOf);
const { projectGraph } = graphProjection(specOf);
const { missingInput, wireEmpty } = portRules(specOf);

/** The wires whose type the engine refuses: a single value where a list goes, or a list too many */
function refused(graph: BmGraph | BmChain, chains: Record<string, BmChain>): string[] {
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
      if (node.bypass && passed && port === inner.pair?.to) return passed.list;
      const lifted = wires.some(wire => wire.list && !takes(wire.port));
      return lifted || isList(inner.outputs.find(o => o.port === port)?.valueType ?? '');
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

it('says which outputs have no value, and gives the engine graphs it takes', () => {
  let without = 0;
  let given = 0;
  for (let seed = 1; seed <= 3000; seed++) {
    const { manifest, sources, outputs } = randomDocument(seed);
    const [sheet] = fromManifest(manifest).sheets;
    const facts = { source: (s: string | null) => !!s && sources.has(s) };
    const graph = projectGraph(sheet, source => {
      const text = source === null ? undefined : sources.get(source);
      return text === undefined ? null : { text };
    });
    const chains = sheet.chains?.graph ?? {};
    expect({ seed, refused: refused(graph, chains) }).toEqual({ seed, refused: [] });
    for (const [hash, chain] of Object.entries(chains))
      expect({ seed, hash, refused: refused(chain, chains) }).toEqual({
        ...{ seed, hash, refused: [] },
      });
    for (const { node, port, value } of outputs) {
      if (value === FAILED) continue;
      const wire = { from: { node, port }, to: { node: 'any', port: 'in' } };
      const missing = missingInput(sheet, node, facts, { output: port });
      const gives = missing === null && !wireEmpty(sheet, wire, facts);
      const end = { seed, node, port };
      expect({ ...end, gives }).toEqual({ ...end, gives: value !== NONE });
      if (value === NONE) without++;
      else given++;
    }
  }
  expect(Math.min(without, given)).toBeGreaterThan(3000);
});
