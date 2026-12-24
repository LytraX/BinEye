/**
 * The wire rules of `edit/wires.ts` with what the page decides: the canvas's setting for
 * converters, the engine's results and the sources the page holds.
 */
import type { PortRef } from '@shared/domain/edges';
import type { BmPort } from '@shared/tools/bitsmixer/projection/ports';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { pinNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import {
  canWire,
  missingInputIn,
  takesWire,
  wireRefusal,
  type DropRefusal,
} from '@shared/tools/bitsmixer/edit/wires';
import { sourceValue } from './source-store';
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
  const r = useEngineStore.getState().results[pinNodeId(tree, pin)];
  return !!r && !r.error;
}

/**
 * Whether a Chain input of the sheet shown has a value (open-chain.ts sets it: inside an instance,
 * its port's wire or its default); on a tab every one has
 */
let boundaryHasValue: (node: string) => boolean = () => true;

export function setBoundaryHasValue(fn: (node: string) => boolean): void {
  boundaryHasValue = fn;
}

export function missingInput(
  sheet: BmSheet,
  nodeId: string,
  seen = new Set<string>(),
  hasValue: (source: string | null) => boolean = s => sourceValue(s) !== null,
  onlyPort?: string
): string | null {
  return missingInputIn(sheet, nodeId, seen, hasValue, pinHasValue, boundaryHasValue, onlyPort);
}

/** Whether the wire into a port brings no value (`missingInput`, of that port alone) */
export function wireIsEmpty(sheet: BmSheet, to: PortRef): boolean {
  return missingInput(sheet, to.node, undefined, undefined, to.port) !== null;
}
