/**
 * TEMPORARY BRIDGE between document format v2 data and the current store classes and calculator
 * store shapes. It is removed in R3/R5, when the stores hold v2 data directly; until then it is
 * the only place that converts between the two:
 * - `BitsSheet`/`CalculatorSheet` ↔ v2 sheets;
 * - node `connections` (both sides of every connection) ↔ v2 `edges` (each connection once);
 * - Integer Words `output-<bits>-<index>` connection keys ↔ v2 `selections`;
 * - `BitInt`/`SignMap` ↔ plain `bigint` and sign map records.
 *
 * Nodes of a type the codec doesn't know (D7) go into the calculator store as their v2 object
 * plus `connections`, and come back without them.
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
  isKnownNode,
  KNOWN_NODE_TYPES,
  KnownNodeV2,
  maskInt,
  NodeV2,
  OpaqueNodeV2,
  SheetV2,
} from '@shared/format/document';
import { BitsSheet } from '@data-access/bitssheet';
import { CalculatorSheet } from '@data-access/calculatorsheet';
import { WordsSheet } from '@data-access/types';

type Connections = CalculatorNode['connections'];

const INTEGER_WORDS_PORT = /^output-(\d+)-(\d+)$/;

/** Whether a calculator store node is of a type the codec doesn't know (kept opaque, D7) */
export function isOpaqueStoreNode(node: { type: string }): boolean {
  return !KNOWN_NODE_TYPES.includes(node.type);
}

function knownNodeFromDocument(node: KnownNodeV2, connections: Connections): CalculatorNode {
  const { id, x, y } = node;

  switch (node.type) {
    case 'number':
      if (node.refId !== null) {
        return { id, type: CalculatorNodeTypes.Number, x, y, refId: node.refId, connections };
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
        connections,
      };
    case 'operation':
      return {
        id,
        type: CalculatorNodeTypes.Operation,
        x,
        y,
        operation: node.operation,
        ...(node.inputCount !== undefined ? { inputCount: node.inputCount } : {}),
        connections,
      };
    case 'mapper':
      return { id, type: CalculatorNodeTypes.Mapper, x, y, mapType: node.mapType, connections };
    case 'selector':
      return {
        id,
        type: CalculatorNodeTypes.Selector,
        x,
        y,
        selectorType: node.selectorType,
        connections,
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
          connections,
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
        connections,
      };
    }
  }
}

/** Calculator store nodes from v2 nodes and edges */
export function nodesFromDocument(
  nodes: readonly NodeV2[],
  edges: readonly Edge[]
): CalculatorNode[] {
  const connections = new Map<string, Connections>(nodes.map(node => [node.id, {}]));

  // An Integer Words selection is a port key, null until it is connected
  for (const node of nodes) {
    if (isKnownNode(node) && node.type === 'selector' && 'selections' in node) {
      const own = connections.get(node.id) as Connections;
      for (const { bits, index } of node.selections) {
        own[`output-${bits}-${index}`] = null;
      }
    }
  }

  for (const { from, to } of edges) {
    const transmitter = connections.get(from.node);
    const receiver = connections.get(to.node);
    if (!transmitter || !receiver) continue;
    const targets = transmitter[from.port];
    transmitter[from.port] = [...(Array.isArray(targets) ? targets : []), `${to.node}:${to.port}`];
    receiver[to.port] = `${from.node}:${from.port}`;
  }

  return nodes.map(node => {
    const own = connections.get(node.id) as Connections;
    if (isKnownNode(node)) {
      return knownNodeFromDocument(node, own);
    }
    return { ...JSON.parse(JSON.stringify(node)), connections: own } as CalculatorNode;
  });
}

function nodeToDocument(node: CalculatorNode): NodeV2 {
  if (isOpaqueStoreNode(node)) {
    const { connections: _, ...rest } = node as CalculatorNode & Record<string, unknown>;
    return JSON.parse(JSON.stringify(rest)) as OpaqueNodeV2;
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
        selections: Object.keys(node.connections).flatMap(port => {
          const match = INTEGER_WORDS_PORT.exec(port);
          return match ? [{ bits: Number(match[1]), index: Number(match[2]) }] : [];
        }),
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

/**
 * v2 edges from calculator store nodes: one per receiver port that holds a "<nodeId>:<portId>"
 * string (transmitter arrays repeat the same connections), skipping refs to missing nodes.
 */
function edgesFromNodes(nodes: readonly CalculatorNode[]): Edge[] {
  const ids = new Set(nodes.map(node => node.id));
  return nodes.flatMap(node =>
    Object.entries(node.connections).flatMap(([port, ref]): Edge[] => {
      if (typeof ref !== 'string') return [];
      const parts = ref.split(':');
      if (parts.length !== 2 || !ids.has(parts[0])) return [];
      return [{ from: { node: parts[0], port: parts[1] }, to: { node: node.id, port } }];
    })
  );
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
    nodesFromDocument(sheet.nodes, sheet.edges)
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
    edges: edgesFromNodes(sheet.nodes),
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
