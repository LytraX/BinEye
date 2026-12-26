/**
 * Which nodes are cancelled, as one rule (UI.md, "Cancel"). Cancel and what takes it back say it of the
 * nodes that work and have a strip with Run: an input, an op, a chain. A view and the hidden ops that work
 * for it (projection/hidden-ids.ts) have none, so their mark follows what they read: they're cancelled
 * while one of the nodes they read is, and no longer. A mark of their own that outlived it would leave
 * the view waiting, with nothing on the sheet to press. The one view with a ring and a Run, a Diff, can
 * also be cancelled for itself.
 */
import type { BmNodeStatus, BmWire } from '@shared/tools/bitsmixer/client/types';
import type { BmSheet, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { hiddenOwner, isHiddenNode } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { engineEndOf } from './graph-glue';

export type Marks = Readonly<Record<string, true>>;

/** Whether a node runs, or waits for one before it that does */
export const isWorking = (status: BmNodeStatus | undefined): boolean =>
  status?.state === 'running' || status?.state === 'waiting';

/** The engine's nodes and wires as the shown sheet names them */
export interface ShownGraph {
  nodes: Readonly<Record<string, unknown>>;
  wires: readonly BmWire[];
}

/** A node whose mark is what it reads: every monitor, and a Reroute, which only passes a wire on */
const follows = (node: BmUiNode) => node.kind.startsWith('monitor.') || node.kind === 'reroute';

/**
 * The marks as the rule has them, from those there are: `given` counts for the nodes with a strip,
 * `alone` are the views cancelled for themselves
 */
export function cancellations(
  given: Marks,
  alone: ReadonlySet<string>,
  sheet: BmSheet,
  graph: ShownGraph | null
): Record<string, true> {
  const nodes = new Map(sheet.nodes.map(node => [node.id, node]));
  const into = new Map<string, string[]>();
  const reads = (to: string, from: string) => {
    const list = into.get(to);
    if (list) list.push(from);
    else into.set(to, [from]);
  };
  for (const edge of sheet.edges) {
    const to = nodes.get(edge.to.node);
    const from = to && follows(to) && engineEndOf(sheet, edge.from);
    if (from) reads(to.id, from.node);
  }
  for (const wire of graph?.wires ?? []) {
    const to = wire.to.slice(0, wire.to.lastIndexOf('.'));
    if (isHiddenNode(to)) reads(to, wire.from.slice(0, wire.from.lastIndexOf('.')));
  }
  const known = new Map<string, boolean>();
  const marked = (id: string): boolean => {
    const is = known.get(id);
    if (is !== undefined) return is;
    // A loop of wires ends here
    known.set(id, false);
    const owner = nodes.get(hiddenOwner(id));
    const node = nodes.get(id);
    let on: boolean;
    if (isHiddenNode(id) && (!owner || !follows(owner))) on = !!owner && marked(owner.id);
    else if (!isHiddenNode(id) && (!node || !follows(node))) on = id in given;
    else on = alone.has(owner?.id ?? id) || !!into.get(id)?.some(marked);
    known.set(id, on);
    return on;
  };
  const out: Record<string, true> = {};
  const hidden = Object.keys(graph?.nodes ?? {}).filter(isHiddenNode);
  for (const id of [...Object.keys(given), ...nodes.keys(), ...hidden])
    if ((!isHiddenNode(id) || graph?.nodes[id]) && marked(id)) out[id] = true;
  return out;
}

/**
 * The cancelled nodes that work all the same, for one behind them that isn't cancelled and is at work:
 * they show their run, and keep their mark. Any other cancelled node that the engine says runs has a
 * message from before its Cancel
 */
export function workingCancelled(
  cancelled: Marks,
  status: (id: string) => BmNodeStatus | undefined,
  wires: readonly BmWire[]
): Set<string> {
  const out = new Set<string>();
  const before = new Map<string, string[]>();
  const nodeOf = (end: string) => end.slice(0, end.lastIndexOf('.'));
  for (const wire of wires) {
    const from = nodeOf(wire.from);
    if (!cancelled[from]) continue;
    const list = before.get(nodeOf(wire.to));
    if (list) list.push(from);
    else before.set(nodeOf(wire.to), [from]);
  }
  const left = [...before.keys()].filter(id => !cancelled[id] && isWorking(status(id)));
  for (let id = left.pop(); id !== undefined; id = left.pop())
    for (const from of before.get(id) ?? []) {
      if (out.has(from)) continue;
      out.add(from);
      // A Diff's ring is its hidden diffs'
      if (cancelled[hiddenOwner(from)]) out.add(hiddenOwner(from));
      left.push(from);
    }
  return out;
}
