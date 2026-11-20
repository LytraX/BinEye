/**
 * The glue between the sheet and the engine (docs/en/architecture/bitsmixer/UI.md, "The glue"):
 * what part of the sheet is the engine's graph, and the edits that turn one graph into the next.
 *
 * - An op node is an engine `op` node with its parameters; a file or input node whose source has
 *   data is an `input` node with the source's value (a file the host opened, an entry of the
 *   document's container, typed bytes). One without data, the monitors and the opaque nodes
 *   aren't in the engine's graph (a monitor only reads windows of the value wired into it).
 * - A text monitor whose value is in the graph adds a hidden op, its line index (`<id>~lines`),
 *   wired from the same value.
 * - A wire is the engine's when both its ends are; a wire into a parameter's port is a wired
 *   parameter (`aes.key`).
 * - `diffGraphs` gives the edits in an order the engine accepts: wires out first, then nodes out,
 *   nodes in, parameters and inputs, wires in. Pure, so the order is tested.
 */
import type { BmEdit, BmGraph, BmInputValue, BmNode, BmWire } from '@shared/bitsmixer/client/types';
import { encodingOf } from '@shared/bitsmixer/encodings/encodings';
import { specOf } from './ops';
import { portOf } from '@/bitsmixer/stores/ports';
import { MONITOR_IN } from '@/bitsmixer/stores/types';
import type { BmSheet } from '@/bitsmixer/stores/types';
import { sourceValue } from '@/bitsmixer/stores/source-store';

/** The engine's graph of a sheet; `valueOf` gives a source's engine value (the source store's) */
export function projectGraph(
  sheet: BmSheet,
  valueOf: (source: string | null) => BmInputValue | null = sourceValue
): BmGraph {
  const nodes: Record<string, BmNode> = {};
  for (const n of sheet.nodes) {
    if (n.kind === 'op') {
      const spec = specOf(n.op);
      nodes[n.id] = {
        type: 'op',
        op: n.op,
        ...(spec ? { opVersion: spec.version } : {}),
        params: { ...n.params },
      };
    } else if (n.kind === 'file' || n.kind === 'input') {
      const value = valueOf(n.source);
      if (value) nodes[n.id] = { type: 'input', value };
    }
  }
  const wires: BmWire[] = [];
  for (const e of sheet.edges) {
    if (nodes[e.from.node] && nodes[e.to.node]) {
      wires.push({ from: `${e.from.node}.${e.from.port}`, to: `${e.to.node}.${e.to.port}` });
    }
  }
  // A text monitor's line index (UI.md, "The text monitor's line index"): a hidden op reading the
  // value wired into the monitor
  for (const n of sheet.nodes) {
    if (n.kind !== 'monitor.text') continue;
    const e = sheet.edges.find(x => x.to.node === n.id && x.to.port === MONITOR_IN);
    const from = e && sheet.nodes.find(x => x.id === e.from.node);
    if (!e || !from || !nodes[e.from.node]) continue;
    const text = portOf(from, e.from.port)?.type === 'text';
    const op = text ? 'text.lines.index' : 'bytes.lines.index';
    const spec = specOf(op);
    const id = lineIndexId(n.id);
    nodes[id] = {
      type: 'op',
      op,
      ...(spec ? { opVersion: spec.version } : {}),
      params: { unit: lineUnit(text ? 'utf-8' : n.encoding) },
    };
    wires.push({ from: `${e.from.node}.${e.from.port}`, to: `${id}.in` });
  }
  wires.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  return { nodes, wires };
}

/** The engine's id of a Tree monitor's pin (task 120): the hidden op that gives the pin's value */
export function pinNodeId(tree: string, pin: string): string {
  return `${tree}~pin~${pin}`;
}

/**
 * Where the value on a sheet's output port is in the engine: the node's own port, or for a Tree
 * monitor's pin, its hidden op's
 */
export function engineEndOf(
  sheet: BmSheet,
  from: { node: string; port: string }
): { node: string; port: string } {
  const n = sheet.nodes.find(x => x.id === from.node);
  if (n?.kind === 'monitor.tree') return { node: pinNodeId(n.id, from.port), port: 'out' };
  return from;
}

/** The engine's id of a text monitor's line index (a sheet's ids never have a `~`) */
export function lineIndexId(monitor: string): string {
  return `${monitor}~lines`;
}

/** A node the page added to the engine's graph, not one of the sheet's */
export function isHiddenNode(id: string): boolean {
  return id.includes('~');
}

/** What a newline is for the line index, in an encoding */
export function lineUnit(encoding: string): string {
  switch (encodingOf(encoding)?.kind) {
    case 'utf-16le':
      return 'utf16le';
    case 'utf-16be':
      return 'utf16be';
    case 'utf-32le':
      return 'utf32le';
    case 'utf-32be':
      return 'utf32be';
    default:
      return 'byte';
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether a node changed in a way an edit can't express (another op, or kind): remove and add */
function replaced(a: BmNode, b: BmNode): boolean {
  if (a.type !== b.type) return true;
  if (a.type === 'op' && b.type === 'op') return a.op !== b.op || a.opVersion !== b.opVersion;
  return false;
}

/** The edits that turn `prev` into `next`, in an order the engine accepts */
export function diffGraphs(prev: BmGraph, next: BmGraph): BmEdit[] {
  const prevWires = new Map((prev.wires ?? []).map(w => [w.to, w]));
  const nextWires = new Map((next.wires ?? []).map(w => [w.to, w]));
  const gone = new Set<string>();
  const added = new Set<string>();
  for (const [id, a] of Object.entries(prev.nodes)) {
    const b = next.nodes[id];
    if (!b || replaced(a, b)) gone.add(id);
  }
  for (const id of Object.keys(next.nodes)) {
    if (!prev.nodes[id] || gone.has(id)) added.add(id);
  }
  const nodeOf = (end: string) => end.slice(0, end.indexOf('.'));
  const touches = (w: BmWire) => gone.has(nodeOf(w.from)) || gone.has(nodeOf(w.to));

  const edits: BmEdit[] = [];
  // Wires out: removed, changed, or on a node that goes (removing the node would take them, but
  // an explicit disconnect keeps the order plain)
  for (const [to, w] of prevWires) {
    const n = nextWires.get(to);
    if (touches(w)) continue;
    if (!n || n.from !== w.from) edits.push({ disconnect: { to } });
  }
  for (const id of gone) edits.push({ removeNode: id });
  for (const id of added) edits.push({ addNode: { id, ...next.nodes[id] } });
  // Parameters and inputs of the nodes that stay
  for (const [id, b] of Object.entries(next.nodes)) {
    const a = prev.nodes[id];
    if (!a || added.has(id)) continue;
    if (a.type === 'op' && b.type === 'op') {
      const ap = a.params ?? {};
      const bp = b.params ?? {};
      for (const [param, value] of Object.entries(bp)) {
        if (!sameJson(ap[param], value)) {
          edits.push({ setParam: { node: id, param, value } });
        }
      }
      for (const param of Object.keys(ap)) {
        if (!(param in bp)) edits.push({ resetParam: { node: id, param } });
      }
    } else if (a.type === 'input' && b.type === 'input' && !sameJson(a.value, b.value)) {
      edits.push({ setInput: { node: id, value: b.value } });
    }
  }
  // Wires in: new or changed, and every wire of a node that was added again
  for (const [to, w] of nextWires) {
    const p = prevWires.get(to);
    if (
      !p ||
      p.from !== w.from ||
      touches(p) ||
      added.has(nodeOf(w.from)) ||
      added.has(nodeOf(to))
    ) {
      edits.push({ connect: { from: w.from, to } });
    }
  }
  return edits;
}

/** Applies one edit to a graph, as the engine does (for the glue's own record of what it sent) */
export function applyEdit(graph: BmGraph, edit: BmEdit): BmGraph {
  const nodes = { ...graph.nodes };
  let wires = [...(graph.wires ?? [])];
  if ('disconnect' in edit) wires = wires.filter(w => w.to !== edit.disconnect.to);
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
    if (n?.type === 'op') {
      nodes[edit.setParam.node] = {
        ...n,
        params: { ...n.params, [edit.setParam.param]: edit.setParam.value },
      };
    }
  } else if ('resetParam' in edit) {
    const n = nodes[edit.resetParam.node];
    if (n?.type === 'op') {
      const params = { ...n.params };
      delete params[edit.resetParam.param];
      nodes[edit.resetParam.node] = { ...n, params };
    }
  } else if ('setInput' in edit) {
    const n = nodes[edit.setInput.node];
    if (n?.type === 'input') nodes[edit.setInput.node] = { ...n, value: edit.setInput.value };
  }
  wires.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  return { nodes, wires };
}
