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
 * chip or an `any` port would stretch to take. The Reroute leads the list, pinned.
 */
import React from 'react';
import type { DropEntry } from '@features/node-canvas/picker/drop-add-popover';
import { JUNCTION_IN, JUNCTION_OUT } from '@features/node-canvas/nodes/junction';
import { howTaken, takesListWhole } from '@shared/tools/bitsmixer/list-types';
import { opText, specOf } from '@/bitsmixer/engine/ops';
import { Glyph, type Entry } from '@/bitsmixer/features/picker/picker';
import { converterOpFor, DECODE_TEXT } from '@shared/tools/bitsmixer/projection/converters';
import { inputTakes, insertingConverters } from '@/bitsmixer/stores/ports';
import { type BmPort } from '@shared/tools/bitsmixer/projection/ports';
import type { NewNode } from '@/bitsmixer/stores/sheet-store';
import { FILE_OUT, MONITOR_IN } from '@shared/tools/bitsmixer/projection/sheet';

/** One offer, with what the sheet does when it's chosen */
export interface DropCandidate {
  entry: DropEntry;
  /** The node to add (`{ kind: 'reroute' }` for the pinned dot) */
  node: NewNode;
  /** The new node's port the wire lands on: an input, or its output in the reversed direction */
  landing: string;
}

/** The inputs a picker entry's node has, as the port rules see them (views and sources fixed) */
function entryInputs(node: NewNode): BmPort[] {
  switch (node.kind) {
    case 'reroute':
      return [{ id: JUNCTION_IN, direction: 'in', type: 'any' }];
    case 'op': {
      const spec = specOf(node.op);
      if (!spec) return [];
      return [
        ...spec.inputs.map(p => ({
          id: p.id,
          direction: 'in' as const,
          type: p.type,
          ...(p.accepts ? { accepts: p.accepts } : {}),
          ...(p.items ? { items: p.items } : {}),
        })),
        ...spec.params
          .filter(p => p.port)
          .map(p => ({
            id: p.id,
            direction: 'in' as const,
            type: p.port?.type ?? 'bytes',
            param: true,
          })),
      ];
    }
    case 'monitor.hex':
    case 'monitor.text':
    case 'monitor.check':
      // A view's port takes any value; a Check letter too (its first, `a`)
      return [
        { id: node.kind === 'monitor.check' ? 'a' : MONITOR_IN, direction: 'in', type: 'any' },
      ];
    case 'monitor.tree':
      return [{ id: MONITOR_IN, direction: 'in', type: 'record' }];
    case 'monitor.entropy':
      return [{ id: MONITOR_IN, direction: 'in', type: 'bytes' }];
    default:
      return []; // the sources have no input
  }
}

/** The outputs a picker entry's node gives (unwired: the types its spec shows) */
function entryOutputs(node: NewNode): BmPort[] {
  switch (node.kind) {
    case 'reroute':
      return [{ id: JUNCTION_OUT, direction: 'out', type: 'any' }];
    case 'file':
    case 'input':
      return [{ id: FILE_OUT, direction: 'out', type: 'bytes' }];
    case 'input.number':
      return [{ id: FILE_OUT, direction: 'out', type: 'number' }];
    case 'input.list':
      return [{ id: FILE_OUT, direction: 'out', type: 'list<text>' }];
    case 'op': {
      const spec = specOf(node.op);
      if (!spec) return [];
      return spec.outputs
        .filter(p => !p.internal)
        .map(p => ({ id: p.id, direction: 'out' as const, type: p.type }));
    }
    default:
      return []; // the views have no output
  }
}

/** The id of the output a new node's wire leaves from (its first one), or null when it has none */
export function firstOutput(node: NewNode): string | null {
  return entryOutputs(node)[0]?.id ?? null;
}

/** How an input takes `carried`: as it is, per item, or only with a converter chip; null: not */
function takeTier(port: BmPort, carried: string): 0 | 1 | 2 | null {
  // From a Reroute with nothing on its input: anything may be offered, as any wire may enter it
  if (carried === 'any') return 2;
  if (port.type === 'any') return 2;
  const how = howTaken(port, carried);
  if (how === 'each') return 1;
  if (how) return 0;
  // Bytes into a text port: the Decode text chip the canvas puts on the wire
  if (insertingConverters() && converterOpFor(carried, port.type) === DECODE_TEXT) return 2;
  // inputTakes also says yes where the port's own rule is looser than howTaken (a Tree view's)
  return inputTakes(port, carried) ? 2 : null;
}

/** Whether an output's type can reach `port` (the same rule read from the other side) */
function feedsTier(port: BmPort, outType: string): 0 | 1 | 2 | null {
  return takeTier(port, outType);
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
  return port.id;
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

type Tr = (key: string, values?: Record<string, unknown>) => string;

/** What the released drag is: a wire carrying a type, or the input port a drag was pulled from */
export type DropDrag =
  | { direction: 'output'; carried: string }
  | { direction: 'input'; port: BmPort };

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
  const found: (DropCandidate & { tier: number; order: number })[] = [];
  pickerEntries.forEach((entry, order) => {
    // An operation's own entry joins its op only while the picker searches; the
    // popover has its own search, so the base entries stand here
    if (entry.searchOnly) return;
    if (entry.node.kind === 'reroute') return; // added pinned below
    if (drag.direction === 'output') {
      let best: { port: BmPort; tier: 0 | 1 | 2 } | null = null;
      for (const port of entryInputs(entry.node)) {
        const tier = takeTier(port, drag.carried);
        if (tier !== null && (!best || tier < best.tier)) best = { port, tier };
      }
      if (!best) return;
      found.push({
        entry: {
          key: entry.key,
          title: entry.title,
          aliases: [...entry.aliases],
          icon: signature(entry),
          detail: t('tools.bitsmixer.sheet.dropAdd.into', {
            port: portLabel(entry.node, best.port),
          }),
        },
        node: entry.node,
        landing: best.port.id,
        tier: best.tier,
        order,
      });
    } else {
      // read from the dragged port's side: which entries' outputs it takes, whole or per item
      let best: { port: BmPort; tier: 0 | 1 | 2 } | null = null;
      for (const port of entryOutputs(entry.node)) {
        // A spec's list output comes untyped (its items follow its input's): the drag port would
        // take it once the items show, so it stands at the last tier rather than being refused
        const tier =
          feedsTier(drag.port, port.type) ??
          (port.type === 'list' && takesListWhole(drag.port) ? 2 : null);
        if (tier === null) continue;
        if (!best || tier < best.tier) best = { port, tier };
      }
      if (!best) return;
      found.push({
        entry: {
          key: entry.key,
          title: entry.title,
          aliases: [...entry.aliases],
          icon: signature(entry),
          detail: t('tools.bitsmixer.sheet.dropAdd.from', {
            port: portLabel(entry.node, best.port),
          }),
        },
        node: entry.node,
        landing: best.port.id,
        tier: best.tier,
        order,
      });
    }
  });
  found.sort((a, b) => a.tier - b.tier || a.order - b.order);
  return found;
}
