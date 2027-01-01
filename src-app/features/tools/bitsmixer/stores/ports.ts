/**
 * The wire rules of `edit/wires.ts` with what the page decides: the canvas's setting for
 * converters, the engine's results and the sources the page holds.
 */
import type { PortRef } from '@shared/domain/edges';
import type { BmPort, ValueFacts } from '@shared/tools/bitsmixer/projection/ports';
import {
  FILE_OUT,
  type BmSheet,
  type NumberInputNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import { pinNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import {
  allWait,
  canWire,
  emptyPorts,
  missingInputIn,
  takesWire,
  waitsOn,
  wireRefusal,
  type DropRefusal,
} from '@shared/tools/bitsmixer/edit/wires';
import { sourceValue } from './source-store';
import { shownNumber } from './linked-values';
import { replyOf } from './replies';
import { useEngineStore } from './engine-store';
import { useBmSettings } from './bm-settings';

/** Whether new wires from bytes into a text port get a Decode text chip (the canvas's setting) */
export function insertingConverters(): boolean {
  return useBmSettings.getState().sheet.insertConverters;
}

export function inputAcceptsWire(inp: BmPort, type: string): boolean {
  return takesWire(inp, type, insertingConverters());
}

export function canConnect(sheet: BmSheet, from: PortRef, to: PortRef): boolean {
  return canWire(sheet, from, to, insertingConverters());
}

export function dropRefusal(sheet: BmSheet, from: PortRef, to: PortRef): DropRefusal | null {
  return wireRefusal(sheet, from, to, insertingConverters());
}

/** A pin's hidden op answered with a value (its strip, engine/runtime.ts) */
export function pinHasValue(tree: string, pin: string): boolean {
  const r = useEngineStore.getState().resultOf(pinNodeId(tree, pin));
  return !!r && !r.error;
}

/**
 * What an instance opened gives the sheet shown (open-chain.ts sets it): whether a Chain input has
 * a value, by its port's wire or its default, and a node's promoted parameters whose wire outside
 * brings none. On a tab nothing is missing
 */
type InstanceFacts = Required<Pick<ValueFacts, 'boundary' | 'promoted'>>;
let instanceFacts: InstanceFacts = { boundary: () => true, promoted: () => [] };

export function setInstanceFacts(facts: InstanceFacts): void {
  instanceFacts = facts;
}

const values = {
  source: (id: string | null) => sourceValue(id) !== null,
  number: (node: NumberInputNode) => shownNumber(node) !== null,
  reply: (request: string, port?: string) => {
    const reply = replyOf(request);
    if (!reply) return false;
    if (port === 'raw' || port === 'redirects') return reply[port] !== undefined;
    return (port !== undefined && port !== FILE_OUT) || reply.body !== undefined;
  },
};

const pageFacts = (): ValueFacts => ({
  ...values,
  pin: pinHasValue,
  ...instanceFacts,
});

/** The port a node of the sheet shown waits on; a chain's by its output, its first without one */
export function missingInput(
  sheet: BmSheet,
  nodeId: string,
  output?: string,
  facts: ValueFacts = {}
): string | null {
  return missingInputIn(sheet, nodeId, { ...pageFacts(), ...facts }, { output });
}

/** The first port a node waits on, whichever of its outputs needs it (a chain's) */
export function waitedInput(sheet: BmSheet, nodeId: string): string | null {
  return waitsOn(sheet, nodeId, pageFacts());
}

/** Nothing of a node runs: each of its outputs waits on a port */
export function nothingRuns(sheet: BmSheet, nodeId: string): boolean {
  return allWait(sheet, nodeId, pageFacts());
}

/** The ports of an instance with nothing in them, on the sheet that holds it (`facts`: its own) */
export function emptyInstancePorts(
  sheet: BmSheet,
  instance: string,
  facts: InstanceFacts
): readonly string[] {
  const node = sheet.nodes.find(n => n.id === instance);
  // A pin's answer is the sheet shown's: above it, the engine's error says what a pin lacks
  return node?.kind === 'chain' ? emptyPorts(sheet, node, { ...values, ...facts }) : [];
}

/** Whether the wire into a port brings no value (`wireEmpty`), or there's no wire */
export function wireIsEmpty(sheet: BmSheet, to: PortRef): boolean {
  return missingInputIn(sheet, to.node, pageFacts(), { port: to.port }) !== null;
}
