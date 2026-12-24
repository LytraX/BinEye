/** Page inputs to the shared graph projector and the edits that keep the engine in sync. */
import type {
  BmEdit,
  BmGraph,
  BmInputValue,
  BmNode,
  BmWire,
} from '@shared/tools/bitsmixer/client/types';
import type { Edge } from '@shared/domain/edges';
import { graphProjection } from '@shared/tools/bitsmixer/projection/graph';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { usePinDrafts, type VersionView } from '@/bitsmixer/stores/pin-drafts';
import { type PinDraft, type CopyProbe } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { sourcesWithValue, sourceValue, useSourceStore } from '@/bitsmixer/stores/source-store';
import type { PatchNames } from '@shared/tools/bitsmixer/projection/diff';
import type { CheckGraph } from '@shared/tools/bitsmixer/projection/check';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { inputDefault, listReadingParams } from '@shared/tools/bitsmixer/projection';
import { addListProducer, LIST_LINES_OP } from '@shared/tools/bitsmixer/projection/list-producer';
import { itemOf } from '@shared/tools/bitsmixer/list-types';

const projection = graphProjection(specOf);
export const { engineEndOf, wireSource } = projection;

export function projectGraph(
  sheet: BmSheet,
  valueOf: (source: string | null) => BmInputValue | null = sourceValue,
  drafts: Record<string, PinDraft> = usePinDrafts.getState().drafts,
  probes: Record<string, CopyProbe> = usePinDrafts.getState().probes,
  queries: Record<string, readonly string[]> = usePinDrafts.getState().queries,
  completes: Record<string, string> = usePinDrafts.getState().completes,
  steps: Record<string, number> = usePinDrafts.getState().steps,
  checks?: Map<string, CheckGraph>,
  detected: Record<string, string> = usePinDrafts.getState().detected,
  patches: Record<string, PatchNames> = usePinDrafts.getState().patches
): BmGraph {
  return projection.projectGraph(sheet, valueOf, {
    drafts,
    probes,
    queries,
    completes,
    steps,
    checks,
    detected,
    patches,
  });
}

/**
 * A chain's definition opened on its own (bitsmixer-chains.md 3.5): its graph as a sheet's, each
 * Chain input an input holding its test value, else its default. One with neither gives nothing:
 * what it feeds waits, as for an unplugged input
 */
export function projectAlone(
  sheet: BmSheet,
  valueOf?: (source: string | null) => BmInputValue | null,
  /**
   * The definition's own view, by node id: its Text views' items and encodings, a copy's probe, a
   * row menu's queries
   */
  view: Partial<VersionView> = {},
  withViews = true
): BmGraph {
  const drafts = usePinDrafts.getState();
  const graph = projectGraph(
    sheet,
    valueOf,
    withViews ? drafts.drafts : {},
    view.probes ?? {},
    view.queries ?? {},
    withViews ? drafts.completes : {},
    view.steps ?? {},
    undefined,
    view.detected ?? {},
    view.patches ?? {}
  );
  const nodes = { ...graph.nodes };
  let wires = [...(graph.wires ?? [])];
  for (const n of sheet.nodes) {
    if (n.kind !== 'chainInput') continue;
    const value = n.raw.test ?? n.raw.default;
    const item = itemOf(n.raw.valueType);
    const scalar = value ? inputDefault({ ...n.raw, default: value }) : undefined;
    if (item && value) {
      // The list's producer takes the Chain input's id, so every wire the projection made from
      // it (through reroutes, converters, monitors' hidden ops) reads the list as it is
      addListProducer(nodes, wires, {
        owner: n.id,
        producer: n.id,
        value: { text: String(value.value), valueType: 'text' },
        params: { itemType: item, ...listReadingParams(value) },
        version: specOf(LIST_LINES_OP)?.version,
      });
    } else if (scalar) {
      nodes[n.id] = { type: 'input', value: scalar };
    } else {
      const nothing = wires.filter(w => w.from.startsWith(`${n.id}.`));
      wires = wires.filter(w => !w.from.startsWith(`${n.id}.`));
      for (const { to } of nothing) {
        const dot = to.lastIndexOf('.');
        const id = to.slice(0, dot);
        const reader = nodes[id];
        if (reader && reader.type !== 'input')
          nodes[id] = {
            ...reader,
            noValue: [...(reader.noValue ?? []), to.slice(dot + 1)].sort(),
          };
      }
    }
  }
  wires.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  return { ...graph, nodes, wires };
}

const checksMemo = new WeakMap<
  readonly BmSheet['nodes'][number][],
  WeakMap<readonly Edge[], { withValue: string; graphs: Map<string, CheckGraph> }>
>();

/**
 * Each Check monitor's hidden graph, as projectGraph makes it for the sheet: which
 * hidden op is a row's result, its left and right values, its bools. Memoised per sheet and
 * which sources have a value: a linked file can get its own after the sheet is drawn, and a row on
 * it is checked only then
 */
export function checkGraphsOf(
  sheet: BmSheet,
  valueOf?: (source: string | null) => BmInputValue | null
): Map<string, CheckGraph> {
  // Another source of values (the tests'): not memoised
  if (valueOf) {
    const m = new Map<string, CheckGraph>();
    projectGraph(sheet, valueOf, {}, {}, {}, {}, {}, m);
    return m;
  }
  let byEdges = checksMemo.get(sheet.nodes);
  if (!byEdges) {
    byEdges = new WeakMap();
    checksMemo.set(sheet.nodes, byEdges);
  }
  const withValue = sourcesWithValue(useSourceStore.getState());
  const known = byEdges.get(sheet.edges);
  if (known?.withValue === withValue) return known.graphs;
  const graphs = new Map<string, CheckGraph>();
  projectGraph(sheet, sourceValue, {}, {}, {}, {}, {}, graphs);
  byEdges.set(sheet.edges, { withValue, graphs });
  return graphs;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Whether a node changed in a way an edit can't express (another op, or kind, or a wire that began
 * or stopped to bring nothing): remove and add
 */
function replaced(a: BmNode, b: BmNode): boolean {
  if (a.type !== b.type) return true;
  if (a.type !== 'input' && b.type !== 'input' && !sameJson(a.noValue, b.noValue)) return true;
  if (a.type === 'op' && b.type === 'op') return a.op !== b.op || a.opVersion !== b.opVersion;
  if (a.type === 'chain' && b.type === 'chain')
    return a.bypass !== b.bypass || !sameJson(a.repeat, b.repeat);
  return false;
}

/** The edits that turn `prev` into `next`, in an order the engine accepts */
export function diffGraphs(prev: BmGraph, next: BmGraph): BmEdit[] {
  const prevWires = new Map((prev.wires ?? []).map(w => [w.to, w]));
  const nextWires = new Map((next.wires ?? []).map(w => [w.to, w]));
  const gone = new Set<string>();
  const updated = new Set<string>();
  const added = new Set<string>();
  for (const [id, a] of Object.entries(prev.nodes)) {
    const b = next.nodes[id];
    if (!b || replaced(a, b)) gone.add(id);
    else if (a.type === 'chain' && b.type === 'chain' && a.chain !== b.chain) updated.add(id);
  }
  for (const id of Object.keys(next.nodes)) {
    if (!prev.nodes[id] || gone.has(id)) added.add(id);
  }
  const nodeOf = (end: string) => end.slice(0, end.indexOf('.'));
  // A wire whose source isn't a graph node came from a Reroute: the graph carries the
  // wire from the reroute's real source, named here, so the diff sees one wire in and out
  const graphFrom = (w: BmWire, graph: BmGraph): string | null =>
    graph.nodes[nodeOf(w.from)] ? w.from : null;
  const touches = (w: BmWire) => {
    const from = graphFrom(w, next) ?? graphFrom(w, prev);
    return (from !== null && gone.has(nodeOf(from))) || gone.has(nodeOf(w.to));
  };

  const usesUpdated = (w: BmWire) => updated.has(nodeOf(w.from)) || updated.has(nodeOf(w.to));
  // Wires in: new or changed, and every wire of a node that was added again
  const connects: BmWire[] = [];
  for (const [to, w] of nextWires) {
    const p = prevWires.get(to);
    if (
      !p ||
      p.from !== w.from ||
      touches(p) ||
      usesUpdated(w) ||
      added.has(nodeOf(w.from)) ||
      added.has(nodeOf(to))
    ) {
      connects.push(w);
    }
  }
  const inputs: { node: string; value: BmInputValue }[] = [];
  const retyped: string[] = [];
  for (const [node, b] of Object.entries(next.nodes)) {
    const a = prev.nodes[node];
    if (added.has(node) || a?.type !== 'input' || b.type !== 'input' || sameJson(a.value, b.value))
      continue;
    inputs.push({ node, value: b.value });
    if (a.value.valueType !== b.value.valueType) retyped.push(node);
  }
  // The engine checks the types after each edit, not once per batch: a node with one of its inputs
  // back and another still to come gives a single value where it will give a list. So no node keeps
  // a wire out while its own inputs change. An edit that is checked alone ends at `next`
  const cut = new Set<BmWire>();
  if (connects.length + inputs.length + updated.size > 1) {
    const kept = new Map<string, BmWire[]>();
    const again = new Set(connects);
    for (const w of nextWires.values()) {
      if (again.has(w)) continue;
      const from = nodeOf(w.from);
      const list = kept.get(from);
      if (list) list.push(w);
      else kept.set(from, [w]);
    }
    const changing = [...retyped, ...connects.map(w => nodeOf(w.to))];
    for (let node = changing.pop(); node !== undefined; node = changing.pop()) {
      for (const w of kept.get(node) ?? []) {
        cut.add(w);
        connects.push(w);
        changing.push(nodeOf(w.to));
      }
      kept.delete(node);
    }
  }

  const edits: BmEdit[] = [];
  for (const [hash, chain] of Object.entries(next.chains ?? {})) {
    if (!sameJson(chain, prev.chains?.[hash])) edits.push({ setChain: { hash, chain } });
  }
  // Wires out: removed, changed, or on a node that goes (removing the node would take them, but
  // an explicit disconnect keeps the order plain)
  for (const [to, w] of prevWires) {
    const n = nextWires.get(to);
    if (touches(w) || usesUpdated(w)) continue;
    if (!n || n.from !== w.from || cut.has(n)) edits.push({ disconnect: { to } });
  }
  for (const id of gone) edits.push({ removeNode: id });
  for (const id of added) edits.push({ addNode: { id, ...next.nodes[id] } });
  for (const id of updated) {
    const node = next.nodes[id];
    if (node.type === 'chain') {
      // Reconnect after every version change, so adjacent instances can both change port types.
      edits.push({ setNodeChain: { node: id, chain: node.chain, wires: [] } });
    }
  }
  // The nodes that stay: their parameters, then the inputs, whose types are checked with them
  for (const [id, b] of Object.entries(next.nodes)) {
    const a = prev.nodes[id];
    if (!a || added.has(id)) continue;
    if ((a.type === 'op' && b.type === 'op') || (a.type === 'chain' && b.type === 'chain')) {
      const ap = a.params ?? {};
      const bp = b.params ?? {};
      for (const [param, value] of Object.entries(bp)) {
        if (!sameJson(ap[param], value)) {
          edits.push({ setParam: { node: id, param, value } });
        }
      }
      for (const param of Object.keys(ap)) {
        if (param in bp) continue;
        if (
          updated.has(id) &&
          b.type === 'chain' &&
          !next.chains?.[b.chain]?.params.some(p => p.id === param)
        )
          continue;
        edits.push({ resetParam: { node: id, param } });
      }
      if (a.type === 'chain' && b.type === 'chain') {
        if (!sameJson(a.limits, b.limits))
          edits.push({ setLimits: { node: id, limits: b.limits ?? {} } });
        continue;
      }
      if (a.type !== 'op' || b.type !== 'op') continue;
      if ((a.bypass ?? false) !== (b.bypass ?? false)) {
        edits.push({ setBypass: { node: id, bypass: b.bypass ?? false } });
      }
      if (!sameJson(a.repeat ?? null, b.repeat ?? null)) {
        edits.push({ setRepeat: { node: id, repeat: b.repeat ?? null } });
      }
    }
  }
  for (const input of inputs) edits.push({ setInput: input });
  // Upstream first: a wire's type is checked against what its source gives now, so a
  // node's inputs are wired before what reads it (a test run per item on a Query's Values gives a
  // list only once its input is wired, and All after it takes a list)
  const into = new Map<string, BmWire[]>();
  for (const w of connects) {
    const n = nodeOf(w.to);
    const list = into.get(n);
    if (list) list.push(w);
    else into.set(n, [w]);
  }
  const done = new Set<string>();
  const visit = (node: string) => {
    if (done.has(node)) return;
    done.add(node);
    for (const w of into.get(node) ?? []) visit(nodeOf(w.from));
    for (const w of into.get(node) ?? []) {
      // A wire whose source is a Reroute names no graph node: it goes in below
      if (next.nodes[nodeOf(w.from)]) edits.push({ connect: { from: w.from, to: w.to } });
    }
  };
  for (const w of connects) visit(nodeOf(w.to));
  // A wire whose source is a Reroute names no graph node: connect it from the source
  // the graph carries now, after everything upstream of it
  for (const w of connects) {
    if (!next.nodes[nodeOf(w.from)]) edits.push({ connect: { from: w.from, to: w.to } });
  }
  for (const hash of Object.keys(prev.chains ?? {})) {
    if (!next.chains?.[hash]) edits.push({ dropChain: hash });
  }
  return edits;
}

/** Applies one edit to a graph, as the engine does (for the glue's own record of what it sent) */
export function applyEdit(graph: BmGraph, edit: BmEdit): BmGraph {
  const nodes = { ...graph.nodes };
  let wires = [...(graph.wires ?? [])];
  const chains = { ...graph.chains };
  if ('setChain' in edit) chains[edit.setChain.hash] = edit.setChain.chain;
  else if ('dropChain' in edit) delete chains[edit.dropChain];
  else if ('setNodeChain' in edit) {
    const { node, chain, wires: kept } = edit.setNodeChain;
    const n = nodes[node];
    if (n?.type === 'chain') {
      const valid = new Set(chains[chain]?.params.map(p => p.id));
      const params = Object.fromEntries(Object.entries(n.params).filter(([p]) => valid.has(p)));
      nodes[node] = { ...n, chain, params };
      wires = wires.filter(w => !w.from.startsWith(node + '.') && !w.to.startsWith(node + '.'));
      wires.push(...kept);
    }
  } else if ('setLimits' in edit) {
    const { node, limits } = edit.setLimits;
    const n = nodes[node];
    if (n && n.type !== 'input') {
      const { limits: _limits, ...rest } = n;
      nodes[node] = Object.keys(limits).length ? { ...rest, limits } : rest;
    }
  } else if ('disconnect' in edit) wires = wires.filter(w => w.to !== edit.disconnect.to);
  else if ('connect' in edit) {
    wires = wires.filter(w => w.to !== edit.connect.to);
    wires.push({ from: edit.connect.from, to: edit.connect.to });
  } else if ('removeNode' in edit) {
    const id = edit.removeNode;
    delete nodes[id];
    wires = wires.filter(w => !w.from.startsWith(id + '.') && !w.to.startsWith(id + '.'));
  } else if ('addNode' in edit) {
    const { id, wires: _ignored, ...node } = edit.addNode;
    void _ignored;
    nodes[id] = node as BmNode;
  } else if ('setParam' in edit) {
    const n = nodes[edit.setParam.node];
    if (n?.type === 'op' || n?.type === 'chain') {
      nodes[edit.setParam.node] = {
        ...n,
        params: { ...n.params, [edit.setParam.param]: edit.setParam.value },
      };
    }
  } else if ('resetParam' in edit) {
    const n = nodes[edit.resetParam.node];
    if (n?.type === 'op' || n?.type === 'chain') {
      const params = { ...n.params };
      delete params[edit.resetParam.param];
      nodes[edit.resetParam.node] = { ...n, params };
    }
  } else if ('setBypass' in edit) {
    const n = nodes[edit.setBypass.node];
    if (n?.type === 'op') {
      const { bypass: _old, ...rest } = n;
      void _old;
      nodes[edit.setBypass.node] = edit.setBypass.bypass ? { ...rest, bypass: true } : rest;
    }
  } else if ('setRepeat' in edit) {
    const n = nodes[edit.setRepeat.node];
    if (n?.type === 'op') {
      const { repeat: _old, ...rest } = n;
      void _old;
      const r = edit.setRepeat.repeat;
      nodes[edit.setRepeat.node] = r ? { ...rest, repeat: r } : rest;
    }
  } else if ('setInput' in edit) {
    const n = nodes[edit.setInput.node];
    if (n?.type === 'input') nodes[edit.setInput.node] = { ...n, value: edit.setInput.value };
  }
  wires.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  return { nodes, wires, ...(Object.keys(chains).length ? { chains } : {}) };
}
