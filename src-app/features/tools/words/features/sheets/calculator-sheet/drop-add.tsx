/**
 * What the calculator's popover offers on empty canvas: the sidebar's entries, all of them for a
 * right-click, and for a wire let go there those with a port that takes it. The rule is the drop's
 * own (`droppedWire`), asked with the node an entry would make, so a wire offered is a wire made.
 */
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { dropDirection } from '@features/node-canvas/canvas/drop-place';
import type { DropOnEmpty } from '@features/node-canvas/canvas/node-canvas';
import { samePort, type Edge, type PortRef } from '@features/node-canvas/graph/edges';
import type { DropEntry } from '@features/node-canvas/picker/drop-add-popover';
import type { SidebarSearchEntry } from '@features/node-canvas/picker/ops-sidebar-search';
import { getNodeConnectionDefinitions } from '@/words/features/calculator/helpers/connection-helpers';
import { droppedWire } from './connection-drop';
import { entryTrail, type CalculatorEntry } from './sidebar-entries';

/** A row of the popover: a sidebar's entry, found by the sidebar's search */
export type CalculatorDropEntry = DropEntry & SidebarSearchEntry;

/** One offer, with what choosing it adds */
export interface DropCandidate {
  entry: CalculatorDropEntry;
  palette: CalculatorEntry['palette'];
}

function rowOf(entry: CalculatorEntry): CalculatorDropEntry {
  const { key, searchId, title, aliases, description } = entry;
  return { key, searchId, title, aliases, description, icon: entryTrail(entry) };
}

/** Every entry, in the sidebar's order: a right-click has no wire to fit */
export function everyCandidate(entries: readonly CalculatorEntry[]): DropCandidate[] {
  return entries.map(entry => ({ entry: rowOf(entry), palette: entry.palette }));
}

/** Both ends of a wire made by a drop; `landing` is the one on the new node */
export interface LandedWire {
  from: PortRef;
  to: PortRef;
  landing: PortRef;
}

/**
 * The wires a drop can make to `made`, a node not on the sheet yet: one per port of it that takes
 * the wire, in the ports' order.
 */
export function wiresTo(
  nodes: readonly CalculatorNode[],
  edges: readonly Edge[],
  drop: DropOnEmpty,
  made: CalculatorNode
): LandedWire[] {
  const dragged = { node: drop.port.node, port: drop.port.port };
  const forward = dropDirection(drop) === 'output';
  const all = [...nodes, made];
  const wires: LandedWire[] = [];
  for (const port of getNodeConnectionDefinitions(made)) {
    if (port.type !== (forward ? 'receiver' : 'transmitter')) continue;
    const own = { node: made.id, port: port.id };
    const to = forward ? own : dragged;
    const from = droppedWire(all, edges, forward ? dragged : own, to, null);
    if (!from) continue;
    // Backwards onto a mapper, a Number's round port goes by its Mapper port: one wire, not two
    const landing = forward ? to : from;
    if (wires.some(wire => samePort(wire.landing, landing))) continue;
    wires.push({ from, to, landing });
  }
  return wires;
}

/** The name a port goes by on its node; a node's own result has none */
function portLabel(node: CalculatorNode, port: string): string | undefined {
  return getNodeConnectionDefinitions(node).find(def => def.id === port)?.label;
}

/**
 * The offers for a wire let go on empty canvas, in the sidebar's order: the Reroute first, pinned,
 * and after the rest the ones the wire reaches only by another port of its node (a Number's round
 * port to the mappers). A node with several ports that fit says the one the wire lands on.
 */
export function dropCandidates(
  entries: readonly CalculatorEntry[],
  nodes: readonly CalculatorNode[],
  edges: readonly Edge[],
  drop: DropOnEmpty,
  t: (key: 'ui.dropAdd.into' | 'ui.dropAdd.from', values: { port: string }) => string
): DropCandidate[] {
  const forward = dropDirection(drop) === 'output';
  const pinned: DropCandidate[] = [];
  const direct: DropCandidate[] = [];
  const byOtherPort: DropCandidate[] = [];
  for (const entry of entries) {
    const made = entry.palette.create({ x: 0, y: 0 }, null);
    const wires = wiresTo(nodes, edges, drop, made);
    if (wires.length === 0) continue;
    const [{ from, landing }] = wires;
    const row = rowOf(entry);
    if (made.type === 'reroute') {
      pinned.push({ entry: { ...row, pinned: true }, palette: entry.palette });
      continue;
    }
    const port = portLabel(made, landing.port);
    if (wires.length > 1 && port) {
      row.detail = t(forward ? 'ui.dropAdd.into' : 'ui.dropAdd.from', { port });
    }
    const other = forward && from.port !== drop.port.port;
    (other ? byOtherPort : direct).push({ entry: row, palette: entry.palette });
  }
  return [...pinned, ...direct, ...byOtherPort];
}
