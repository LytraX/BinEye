/**
 * What a sheet's nodes compute, for tests: each engine end's recipe, the chains inlined as the
 * engine inlines an instance (promoted values on their targets, a wired promoted parameter into
 * each target's port, a Chain input reading its instance's wire, else its default). Two ends with
 * the same recipe give the same value.
 */
import type { BmGraph, BmInputValue } from '@shared/tools/bitsmixer/client/types';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { defaultParams } from '@shared/tools/bitsmixer/projection/op-defaults';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { projectGraph, wireSource } from '@/bitsmixer/engine/graph-glue';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { catalogueOf } from './chains';
import { sourceValue } from './source-store';

interface Sheet {
  nodes: BmUiNode[];
  edges: BmEdge[];
}

export function project(sheet: Sheet, versions: ChainDoc[] = []): BmGraph {
  return projectGraph(
    { ...sheet, chains: catalogueOf(versions) },
    sourceValue,
    {},
    {},
    {},
    {},
    {},
    undefined,
    {}
  );
}

function valueHex(v: BmInputValue): string {
  if ('hex' in v && typeof v.hex === 'string') return v.hex;
  const text = (v as { text?: string }).text ?? '';
  return [...new TextEncoder().encode(text)].map(b => b.toString(16).padStart(2, '0')).join('');
}

interface Scope {
  nodes: Record<string, unknown>;
  wires: { from: string; to: string }[];
  parent?: { scope: Scope; instance: string; params: Record<string, unknown> };
  promoted: Map<string, Map<string, unknown>>;
}

/** What each end computes, as a string: two ends with the same recipe give the same value */
export function recipes(graph: BmGraph) {
  const top: Scope = {
    nodes: graph.nodes,
    wires: graph.wires ?? [],
    promoted: new Map(),
  };
  const split = (end: string) => {
    const at = end.lastIndexOf('.');
    return { node: end.slice(0, at), port: end.slice(at + 1) };
  };
  const into = (scope: Scope, node: string) =>
    scope.wires.filter(w => split(w.to).node === node).map(w => ({ ...w, port: split(w.to).port }));
  const recipe = (scope: Scope, end: string): string => {
    const { node: id, port } = split(end);
    const node = scope.nodes[id] as Record<string, unknown> | undefined;
    if (!node) return `none`;
    const given = (value: unknown) => {
      const hex = valueHex(value as BmInputValue);
      return `in(${hex})`;
    };
    if (node.type === 'input') return given(node.value);
    if (node.type === 'chainInput') {
      const parent = scope.parent;
      const w =
        parent && into(parent.scope, parent.instance).find(x => x.port === (node.port as string));
      if (w && parent) return recipe(parent.scope, w.from);
      if (node.defaultFrom) return recipe(scope, node.defaultFrom as string);
      if (node.default) return given(node.default);
      return 'none';
    }
    if (node.type === 'chain') {
      const definition = graph.chains?.[node.chain as string];
      if (!definition) return 'none';
      const promoted = new Map<string, Map<string, unknown>>();
      for (const p of definition.params) {
        const v = (node.params as Record<string, unknown>)[p.id];
        for (const t of p.targets) {
          const { node: n, port: param } = split(t);
          const m = promoted.get(n) ?? new Map();
          if (v !== undefined) m.set(param, v);
          promoted.set(n, m);
        }
      }
      const child: Scope = {
        nodes: definition.nodes,
        wires: [...definition.wires],
        parent: { scope, instance: id, params: node.params as Record<string, unknown> },
        promoted,
      };
      // A wire into a promoted parameter reaches each target's port
      for (const p of definition.params) {
        const w = into(scope, id).find(x => x.port === p.id);
        if (!w) continue;
        for (const t of p.targets) child.wires.push({ from: `~outer~${w.from}`, to: t });
        child.nodes = {
          ...child.nodes,
          [`~outer~${split(w.from).node}`]: { type: 'outer', end: w.from },
        };
      }
      const out = definition.outputs.find(o => o.port === port);
      return out?.from ? recipe(child, out.from) : 'none';
    }
    if (node.type === 'outer' && scope.parent)
      return recipe(scope.parent.scope, node.end as string);
    const spec = specOf(node.op as string);
    const params = {
      ...(spec ? defaultParams(spec) : {}),
      ...((node.params as object) ?? {}),
      ...Object.fromEntries(scope.promoted.get(id) ?? []),
    };
    const inputs = into(scope, id)
      .map(w => `${w.port}=${recipe(scope, w.from)}${'chip' in w ? JSON.stringify(w.chip) : ''}`)
      .sort();
    for (const p of Object.keys(params))
      if (inputs.some(i => i.startsWith(`${p}=`))) delete params[p as never];
    const sorted = Object.fromEntries(Object.entries(params).sort(([a], [b]) => (a < b ? -1 : 1)));
    return `${String(node.op)}${JSON.stringify(sorted)}(${inputs.join(',')}).${port}`;
  };
  return (end: string) => recipe(top, end);
}

/** The recipe of what each of these nodes reads on its inputs (a monitor's value) */
export function readsOf(sheet: Sheet, versions: ChainDoc[], ids: string[]) {
  const chains = catalogueOf(versions);
  const graph = project(sheet, versions);
  const of = recipes(graph);
  return Object.fromEntries(
    ids.map(id => {
      const ends = sheet.edges
        .filter(e => e.to.node === id)
        .map(e => wireSource({ ...sheet, chains }, e))
        .map(end => (end ? of(`${end.node}.${end.port}`) : 'none'));
      return [id, ends.sort()];
    })
  );
}
