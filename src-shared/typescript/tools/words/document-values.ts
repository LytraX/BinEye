/**
 * The values a Words document has, each with an address that outlives its name: its sheet, its node
 * and the node's output. What a list of a document's values and a link to one read them through.
 */
import type { CalculatorSheetV2, NumberSheetV2, SheetV2 } from '@shared/format/words';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { givenName } from '@shared/tools/words/domain/node-names';
import { isKind, modelOf } from '@shared/tools/words/node-types/models';
import { isReferencedNumberNode, isTopSigned } from '@shared/tools/words/node-types/number/model';
import { unnamedTitle } from '@shared/tools/words/node-titles';
import {
  computeNodeValues,
  getNodeValue,
  type ComputedValue,
  type PortValues,
} from '@shared/tools/words/node-values';
import { sameItems } from '@shared/utils/same-items';

export interface ValueAddress {
  sheet: string;
  /** None: the sheet's own number, of a number sheet */
  node?: string;
  /** None: the value the node shows, of one that sends none (a monitor) */
  port?: string;
}

export interface DocumentValue extends ValueAddress {
  label: string;
  /** What the node is, beside a name it was given */
  kind?: string;
  value: ComputedValue;
}

export interface SheetValues {
  id: string;
  name: string;
  values: DocumentValue[];
}

/** The value a node shows. A Number monitor reads the bits by its own sign, whatever the wire's is */
export function shownValue(node: CalculatorNode, ports: PortValues | undefined): ComputedValue {
  const value = getNodeValue(node, ports);
  return value && isKind(node, 'monitor.number')
    ? { ...value, signed: node.signed ?? true }
    : value;
}

function sheetNumber({ int, intResolution: bits, signMap }: NumberSheetV2): ComputedValue {
  return { value: int, bits, signed: isTopSigned(signMap, bits) };
}

interface Computed {
  edges: CalculatorSheetV2['edges'];
  numbers: readonly NumberSheetV2[];
  ports: ReturnType<typeof computeNodeValues>['ports'];
}

/** By a sheet's nodes: an open document is read again at every change, mostly of another sheet */
const computed = new WeakMap<CalculatorSheetV2['nodes'], Computed>();

/** A Reroute's value is its source's, a Number Link's its number sheet's: both are listed there */
const isAnothers = (node: CalculatorNode) =>
  isKind(node, 'reroute') || isReferencedNumberNode(node);

/** A document's values, each sheet's computed only when it's asked for */
export function documentValues(sheets: readonly SheetV2[]) {
  const numbers = new Map(
    sheets.flatMap(sheet => (sheet.type === 'number' ? [[sheet.id, sheet] as const] : []))
  );
  const numberSheets = [...numbers.values()];
  const nodesOf = (sheet: CalculatorSheetV2) => sheet.nodes as CalculatorNode[];
  const portsOf = (sheet: CalculatorSheetV2, node: string) => {
    const { nodes, edges } = sheet;
    let had = computed.get(nodes);
    if (had?.edges !== edges || !sameItems(had.numbers, numberSheets)) {
      const { ports } = computeNodeValues(nodesOf(sheet), edges, numbers);
      computed.set(nodes, (had = { edges, numbers: numberSheets, ports }));
    }
    return had.ports.get(node);
  };

  function valuesOf(sheet: CalculatorSheetV2, node: CalculatorNode): DocumentValue[] {
    const model = modelOf(node);
    if (!model) return [];
    const name = givenName(node);
    const title = unnamedTitle(node);
    const at = { sheet: sheet.id, node: node.id };
    const named = { label: name ?? title, ...(name === undefined ? {} : { kind: title }) };
    if (node.type === 'monitor')
      return [{ ...at, ...named, value: shownValue(node, portsOf(sheet, node.id)) }];
    // A mapper's output is the node's own value again
    const ports = model
      .ports(node)
      .filter(
        ({ type, dataType }) =>
          type === 'transmitter' && (dataType === 'number' || isKind(node, 'reroute'))
      );
    return ports.map(({ id }, k) => ({
      ...at,
      port: id,
      ...named,
      ...(k === 0 ? {} : { label: `${named.label}: ${id}` }),
      value: portsOf(sheet, node.id)?.get(id) ?? null,
    }));
  }

  return {
    list(): SheetValues[] {
      return sheets.map(sheet => ({
        id: sheet.id,
        name: sheet.displayName,
        values:
          sheet.type === 'number'
            ? [{ sheet: sheet.id, label: sheet.displayName, value: sheetNumber(sheet) }]
            : nodesOf(sheet)
                .filter(node => !isAnothers(node))
                .flatMap(node => valuesOf(sheet, node)),
      }));
    },
    hasSheet: (id: string) => sheets.some(sheet => sheet.id === id),
    /** One value by its address; undefined when the document has no such sheet, node or output */
    at({ sheet: sheetId, node: nodeId, port }: ValueAddress): DocumentValue | undefined {
      const sheet = sheets.find(({ id }) => id === sheetId);
      if (!sheet) return undefined;
      if (sheet.type === 'number')
        return nodeId === undefined
          ? { sheet: sheet.id, label: sheet.displayName, value: sheetNumber(sheet) }
          : undefined;
      const node = nodesOf(sheet).find(({ id }) => id === nodeId);
      return node && valuesOf(sheet, node).find(value => value.port === port);
    },
  };
}

export type DocumentValues = ReturnType<typeof documentValues>;

/** Whether a value is a whole number of a width a Number holds, and why not */
export function wholeNumber(
  value: ComputedValue
): { ok: true; text: string; bits: number; signed: boolean } | { ok: false; why: NotWhole } {
  if (!value) return { ok: false, why: 'none' };
  if (value.float) return { ok: false, why: 'float' };
  if (value.bits < 8) return { ok: false, why: 'narrow' };
  const { bits, signed } = value;
  const read = signed ? BigInt.asIntN(bits, value.value) : BigInt.asUintN(bits, value.value);
  return { ok: true, text: read.toString(), bits, signed };
}

/** No value (a division by zero, an input with no wire), a float, or a single bit */
export type NotWhole = 'none' | 'float' | 'narrow';
