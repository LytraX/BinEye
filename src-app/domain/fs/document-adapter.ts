/**
 * TEMPORARY BRIDGE between document format v2 data and the current store classes. It is removed
 * in R5, when the stores hold v2 data directly; until then it is the only place that converts
 * between the two:
 * - `BitsSheet`/`CalculatorSheet` ↔ v2 sheets;
 * - `BitInt`/`SignMap` ↔ plain `bigint` and sign map records (number sheets and Number nodes).
 *
 * Calculator `edges` and Integer Words `selections` are the store's own shape and pass through
 * (copied). Nodes of a kind the codec doesn't know (an unknown type or subtype, D7) go into the
 * calculator store as their v2 object, and come back unchanged.
 */
import {
  CalculatorNode,
  CalculatorNodeMonitorTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import { DefaultIntConverters } from '@shared/tools/words/domain/blocks';
import { BitInt } from '@shared/data-access/bitint';
import { SignMap } from '@shared/data-access/signmap';
import {
  DocumentV2,
  DOCUMENT_V2_VERSION,
  Edge,
  hasUnknownKind,
  isKnownNode,
  KnownNodeV2,
  maskInt,
  NodeV2,
  OpaqueNodeV2,
  SheetV2,
} from '@shared/format/document';
import { BitsSheet } from '@data-access/bitssheet';
import { CalculatorSheet } from '@data-access/calculatorsheet';
import { WordsSheet } from '@data-access/types';

/** Whether a calculator store node is of a kind the codec doesn't know (kept opaque, D7) */
export function isOpaqueStoreNode(node: { type: string }): boolean {
  return hasUnknownKind(node);
}

function knownNodeFromDocument(node: KnownNodeV2): CalculatorNode {
  const { id, x, y } = node;

  switch (node.type) {
    case 'number':
      if (node.refId !== null) {
        return { id, type: CalculatorNodeTypes.Number, x, y, refId: node.refId };
      }
      return {
        id,
        type: CalculatorNodeTypes.Number,
        x,
        y,
        refId: null,
        data: {
          int: new BitInt(node.int, node.intResolution),
          signMap: new SignMap(new Map(Object.entries(node.signMap))),
        },
      };
    case 'operation':
      return {
        id,
        type: CalculatorNodeTypes.Operation,
        x,
        y,
        operation: node.operation,
        ...(node.inputCount !== undefined ? { inputCount: node.inputCount } : {}),
      };
    case 'mapper':
      return { id, type: CalculatorNodeTypes.Mapper, x, y, mapType: node.mapType };
    case 'selector':
      return {
        id,
        type: CalculatorNodeTypes.Selector,
        x,
        y,
        selectorType: node.selectorType,
        ...('selections' in node ? { selections: node.selections.map(s => ({ ...s })) } : {}),
      };
    case 'monitor': {
      const { converters, signed } = node;
      if (node.monitorType === CalculatorNodeMonitorTypes.Number) {
        // The store's Number monitor needs both; default as the monitor menu does
        return {
          id,
          type: CalculatorNodeTypes.Monitor,
          x,
          y,
          monitorType: node.monitorType,
          converters: converters ?? [...DefaultIntConverters],
          signed: signed ?? true,
        };
      }
      // Color and bits monitors keep converters/signed too (the menu writes them on every monitor)
      return {
        id,
        type: CalculatorNodeTypes.Monitor,
        x,
        y,
        monitorType: node.monitorType,
        ...(converters !== undefined ? { converters } : {}),
        ...(signed !== undefined ? { signed } : {}),
      };
    }
  }
}

/** Calculator store nodes from v2 nodes */
export function nodesFromDocument(nodes: readonly NodeV2[]): CalculatorNode[] {
  return nodes.map(node =>
    isKnownNode(node)
      ? knownNodeFromDocument(node)
      : (JSON.parse(JSON.stringify(node)) as CalculatorNode)
  );
}

function copyEdges(edges: readonly Edge[]): Edge[] {
  return edges.map(({ from, to }) => ({
    from: { node: from.node, port: from.port },
    to: { node: to.node, port: to.port },
  }));
}

function nodeToDocument(node: CalculatorNode): NodeV2 {
  if (isOpaqueStoreNode(node)) {
    return JSON.parse(JSON.stringify(node)) as OpaqueNodeV2;
  }

  const { id, x, y } = node;

  switch (node.type) {
    case CalculatorNodeTypes.Number: {
      if (typeof node.refId === 'string') {
        return { id, type: node.type, x, y, refId: node.refId };
      }
      const resolution = node.data?.int.getResolution() ?? 64;
      return {
        id,
        type: node.type,
        x,
        y,
        refId: null,
        int: maskInt(node.data?.int.getValue() ?? 0n, resolution),
        intResolution: resolution,
        signMap: node.data ? Object.fromEntries(node.data.signMap.getMap()) : {},
      };
    }
    case CalculatorNodeTypes.Operation:
      return {
        id,
        type: node.type,
        x,
        y,
        operation: node.operation,
        ...(node.inputCount !== undefined ? { inputCount: node.inputCount } : {}),
      };
    case CalculatorNodeTypes.Mapper:
      return { id, type: node.type, x, y, mapType: node.mapType };
    case CalculatorNodeTypes.Selector:
      if (node.selectorType !== 'integer-words') {
        return { id, type: node.type, x, y, selectorType: node.selectorType };
      }
      return {
        id,
        type: node.type,
        x,
        y,
        selectorType: node.selectorType,
        selections: (node.selections ?? []).map(s => ({ ...s })),
      };
    case CalculatorNodeTypes.Monitor: {
      // Every monitor type may carry converters/signed (the menu writes them on all)
      const { converters, signed } = node as { converters?: string[]; signed?: boolean };
      return {
        id,
        type: node.type,
        x,
        y,
        monitorType: node.monitorType,
        ...(converters !== undefined ? { converters: [...converters] } : {}),
        ...(signed !== undefined ? { signed } : {}),
      };
    }
  }
}

/** A store sheet (class instance) from a v2 sheet */
export function sheetFromDocument(sheet: SheetV2): WordsSheet {
  if (sheet.type === 'number') {
    return new BitsSheet(
      sheet.id,
      sheet.displayName,
      sheet.int,
      sheet.intResolution,
      undefined,
      new Map(Object.entries(sheet.signMap)),
      undefined,
      sheet.numberDefinitions.map(d => ({ ...d })),
      sheet.converters ? [...sheet.converters] : undefined
    );
  }

  return new CalculatorSheet(
    sheet.id,
    sheet.displayName,
    sheet.zoom,
    { x: sheet.pan.x, y: sheet.pan.y },
    nodesFromDocument(sheet.nodes),
    copyEdges(sheet.edges)
  );
}

/** A v2 sheet from a store sheet */
export function sheetToDocument(sheet: WordsSheet): SheetV2 {
  if (sheet.isNumberSheet()) {
    return {
      id: sheet.id,
      displayName: sheet.displayName,
      type: 'number',
      int: maskInt(sheet.int, sheet.intResolution),
      intResolution: sheet.intResolution,
      signMap: Object.fromEntries(sheet.signMap),
      numberDefinitions: sheet.numberDefinitions.map(d => ({ ...d })),
      ...(Array.isArray(sheet.converters) ? { converters: [...sheet.converters] } : {}),
    };
  }

  return {
    id: sheet.id,
    displayName: sheet.displayName,
    type: 'calculator',
    zoom: sheet.zoom,
    pan: { x: sheet.pan.x, y: sheet.pan.y },
    nodes: sheet.nodes.map(nodeToDocument),
    edges: copyEdges(sheet.edges),
  };
}

/** A v2 document from the store's sheets */
export function documentFromSheets(sheets: Iterable<WordsSheet>): DocumentV2 {
  return {
    tool: 'words',
    version: DOCUMENT_V2_VERSION,
    sheets: Array.from(sheets, sheetToDocument),
  };
}
