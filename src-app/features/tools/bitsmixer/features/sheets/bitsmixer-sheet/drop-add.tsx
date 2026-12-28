/**
 * Candidates for the drop-to-add popover: when a wire is let go on empty canvas, the
 * popover offers what could take it — the picker's own entries, filtered by the port rules the
 * sheet actually uses (`inputTakes`, and the Decode text chip the canvas inserts). The shared
 * popover frame knows no tool; everything here is BitsMixer's.
 *
 * Two directions:
 * - a wire drawn **from an output** (or picked up off an input that has one): entries with an
 *   input that takes what the wire carries; its first accepting input is where the wire lands;
 * - a drag pulled **from an input port that has no wire**: entries whose output that port takes.
 *
 * Exact matches come first, then those taken per item (a lifted list), then the ones a converter
 * chip or an `any` port would stretch to take. Among equals, in a node and in the list, a port with the
 * name of the dragged one leads, in an op of the same category: Decode image's Orientation is made for
 * Turn's, and a wire from Turn's is for it, not for the Frames before it. In another category the same
 * name is another thing (a private key of another algorithm). The Reroute leads the list, pinned.
 */
import React from 'react';
import type { DropEntry } from '@features/node-canvas/picker/drop-add-popover';
import { howTaken, itemOf, takesListWhole } from '@shared/tools/bitsmixer/list-types';
import { opText } from '@shared/tools/bitsmixer/ops';
import { converterOpFor } from '@shared/tools/bitsmixer/projection/converters';
import { Glyph } from '@/bitsmixer/features/picker/glyph';
import { pickerOrder, type Entry } from '@/bitsmixer/features/picker/entry';
import { inputAcceptsWire } from '@/bitsmixer/stores/ports';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import { type BmPort } from '@shared/tools/bitsmixer/projection/ports';
import { newSheetNode, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { firstWireTypes } from '@shared/tools/bitsmixer/edit/sheet-edits';
import { type NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import type { Tr } from '@shared/tools/bitsmixer/tr';

/** One offer, with what the sheet does when it's chosen */
export interface DropCandidate {
  entry: DropEntry;
  /** The node to add (`{ kind: 'reroute' }` for the pinned dot) */
  node: NewNode;
  /** The new node's port the wire lands on: an input, or its output in the reversed direction */
  landing: string;
}

/**
 * The ports a picker entry's node has: the sheet's own ports of the node the entry makes
 * (`newSheetNode`, `portsOf`), so every kind the picker lists is offered by the same rules, with no
 * table of its own. None when the node can't be made here
 */
export function entryPorts(node: NewNode, direction: 'in' | 'out'): BmPort[] {
  const made = newSheetNode(node, {
    id: ENTRY_ID,
    at: { x: 0, y: 0 },
    nodes: useSheetStore.getState().nodes,
  });
  return made ? portsOf(made).filter(p => p.direction === direction) : [];
}

/** A node id no sheet uses: the node an entry would make, only asked its ports */
const ENTRY_ID = '~entry';

/**
 * How an Input made for `port` is edited: Hex for a port of bytes, Text for any other. A bytes port
 * also takes a text wire (as its bytes), so it is the port's own type that says it wants bytes
 */
export function inputModeFor(port: BmPort): 'hex' | 'text' {
  return port.type === 'bytes' ? 'hex' : 'text';
}

/** The id of the output a new node's wire leaves from (its first one), or null when it has none */
export function firstOutput(node: NewNode): string | null {
  return entryPorts(node, 'out')[0]?.id ?? null;
}

/** How an input takes `carried`: as it is, per item, or only with a converter chip; null: not */
export function takeTier(port: BmPort, carried: string): 0 | 1 | 2 | null {
  // From a Reroute with nothing on its input: anything may be offered, as any wire may enter it
  if (carried === 'any') return 2;
  // A new Chain output: its first wire gives it its type, so it takes the wire as it is
  if (port.firstWire) return firstWireTypes(carried) ? 0 : null;
  if (port.refuses?.includes(itemOf(carried) ?? carried)) return null;
  if (port.type === 'any') return 2;
  const how = howTaken(port, carried);
  if (how === 'each') return 1;
  if (how) return 0;
  // Bytes into a text port: the Decode text chip the canvas puts on the wire
  // inputTakes also says yes where the port's own rule is looser than howTaken (a Tree view's)
  return inputAcceptsWire(port, carried) ? 2 : null;
}

/** Whether the canvas puts a converter on a wire of `carried` into `port` */
function needsConverter(port: BmPort, carried: string): boolean {
  return converterOpFor(carried, port.type, port.accepts) !== null;
}

/**
 * Whether an entry's output can reach `port` (the same rule read from the other side). A new Chain
 * input's output takes the port's type from its first wire, so it gives what the port wants
 */
function feedsTier(port: BmPort, out: BmPort): 0 | 1 | 2 | null {
  if (out.firstWire) return firstWireTypes(port.type) ? 0 : port.type === 'any' ? 2 : null;
  return takeTier(port, out.type);
}

/** The landing port's label, in the op's own words where it has them */
function portLabel(node: NewNode, port: BmPort): string {
  if (node.kind === 'op') {
    const label = port.param
      ? opText(node.op, `params.${port.id}.label`)
      : opText(node.op, `ports.${port.id}.label`);
    // opText answers the dotted path when nothing is registered under it
    if (label && label !== `ports.${port.id}.label` && label !== `params.${port.id}.label`) {
      return label;
    }
  }
  return port.label ?? port.id;
}

/** The signature a candidate row shows: the entry's own glyphs ('s picker glyphs) */
function signature(entry: Entry): React.ReactNode {
  if (entry.inputs.length === 0 && entry.outputs.length === 0) return undefined;
  return (
    <>
      {entry.inputs.map((port, i) => (
        <Glyph key={`i${i}`} port={port} />
      ))}
      {entry.outputs.map((port, i) => (
        <Glyph key={`o${i}`} port={port} />
      ))}
    </>
  );
}

/** What the released drag is: a wire carrying a type, or the input port a drag was pulled from */
export type DropDrag =
  | { direction: 'output'; carried: string; port?: string; category?: string }
  | { direction: 'input'; port: BmPort; category?: string };

/**
 * The candidates for a released wire, popover-ready. `from output`: entries with an input that
 * takes `carried`; `from input`: entries whose output the dragged port takes (`inputTakes`).
 * `pickerEntries` is the picker's own list (`useEntries`).
 */
export function dropCandidates(
  pickerEntries: readonly Entry[],
  drag: DropDrag,
  t: Tr
): DropCandidate[] {
  const found: (DropCandidate & { tier: number; named: boolean; order: number })[] = [];
  const dragged = drag.direction === 'output' ? drag.port : drag.port.id;
  pickerEntries.forEach((entry, order) => {
    const named = (port: BmPort) =>
      port.id === dragged && !port.param && entry.group === drag.category;
    // An operation's own entry joins its op only while the picker searches; the
    // popover has its own search, so the base entries stand here
    if (entry.searchOnly) return;
    if (entry.node.kind === 'reroute') return; // added pinned below
    if (drag.direction === 'output') {
      let best: { port: BmPort; tier: 0 | 1 | 2 } | null = null;
      for (const port of entryPorts(entry.node, 'in')) {
        const tier = takeTier(port, drag.carried);
        if (tier === null) continue;
        if (!best || tier < best.tier || (tier === best.tier && named(port))) best = { port, tier };
      }
      if (!best) return;
      found.push({
        entry: {
          key: entry.key,
          title: entry.title,
          aliases: [...entry.aliases],
          converted: best.tier === 2 && needsConverter(best.port, drag.carried),
          icon: signature(entry),
          detail: t('ui.dropAdd.into', {
            port: portLabel(entry.node, best.port),
          }),
        },
        node: entry.node,
        landing: best.port.id,
        tier: best.tier,
        named: named(best.port),
        order,
      });
    } else {
      // read from the dragged port's side: which entries' outputs it takes, whole or per item
      let best: { port: BmPort; tier: 0 | 1 | 2 } | null = null;
      for (const port of entryPorts(entry.node, 'out')) {
        // A spec's list output comes untyped (its items follow its input's): the drag port would
        // take it once the items show, so it stands at the last tier rather than being refused
        const tier =
          feedsTier(drag.port, port) ??
          (port.type === 'list' && takesListWhole(drag.port) ? 2 : null);
        if (tier === null) continue;
        if (!best || tier < best.tier || (tier === best.tier && named(port))) best = { port, tier };
      }
      if (!best) return;
      found.push({
        entry: {
          key: entry.key,
          title: entry.title,
          aliases: [...entry.aliases],
          converted: best.tier === 2 && needsConverter(drag.port, best.port.type),
          icon: signature(entry),
          detail: t('ui.dropAdd.from', {
            port: portLabel(entry.node, best.port),
          }),
        },
        node:
          entry.node.kind === 'input'
            ? { kind: 'input', mode: inputModeFor(drag.port) }
            : entry.node,
        landing: best.port.id,
        tier: best.tier,
        named: named(best.port),
        order,
      });
    }
  });
  found.sort((a, b) => a.tier - b.tier || Number(b.named) - Number(a.named) || a.order - b.order);
  return found;
}

/**
 * Quick add from a right-click on the empty canvas: no wire, so every picker entry the picker
 * lists here (its own list: inside a definition, Chain input and Chain output, never File), in
 * the picker's order. The popover's search finds among them as it does for a wire
 */
export function everyCandidate(pickerEntries: readonly Entry[]): DropCandidate[] {
  return pickerOrder(pickerEntries).flatMap(entry =>
    // An operation's own entry joins its op only while the picker searches
    entry.searchOnly
      ? []
      : [
          {
            entry: {
              key: entry.key,
              title: entry.title,
              aliases: [...entry.aliases],
              icon: signature(entry),
            },
            node: entry.node,
            landing: '',
          },
        ]
  );
}
