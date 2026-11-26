/**
 * Document v1 → v2 (pure). Structural only: the result is v2 JSON that still holds the v1
 * integers as they were written. The v2 reader then converts, masks and normalizes them, and
 * refuses a value it can't read (naming the sheet and node).
 *
 * Covers 1.5.4, the VS Code extension's template and the unreleased feature/calculator variant
 * (D10). See docs/en/architecture/formats/DOCUMENT_V2.md, "Upgrading v1".
 */
import type {
  CalculatorSheetV1,
  DocumentV1,
  NodeV1,
  NumberSheetV1,
} from '../__frozen__/document-v1';
import { DOCUMENT_V2_VERSION } from './schema';
import type { DocumentV2Json, NodeV2Json, SheetV2Json } from './schema';

type EdgeJson = Extract<SheetV2Json, { type: 'calculator' }>['edges'][number];

const KNOWN_NODE_TYPES_V1: readonly string[] = [
  'number',
  'operation',
  'mapper',
  'selector',
  'monitor',
];

type KnownNodeV1 = Extract<
  NodeV1,
  { type: 'number' | 'operation' | 'mapper' | 'selector' | 'monitor' }
>;

function isKnownNodeV1(node: NodeV1): node is KnownNodeV1 {
  return KNOWN_NODE_TYPES_V1.includes(node.type);
}

const INTEGER_WORDS_PORT = /^output-(\d+)-(\d+)$/;

function upgradeNumberSheet(sheet: NumberSheetV1): SheetV2Json {
  return {
    id: sheet.id,
    displayName: sheet.displayName,
    type: 'number',
    int: sheet.int,
    intResolution: sheet.intResolution,
    signMap: sheet.signMap ?? {},
    numberDefinitions: sheet.numberDefinitions,
    ...(sheet.converters ? { converters: sheet.converters } : {}),
  };
}

function upgradeNode(node: NodeV1): NodeV2Json {
  if (!isKnownNodeV1(node)) {
    // Opaque (D7): everything but the v1 connections, which become edges
    const { connections: _, ...rest } = node;
    return rest as NodeV2Json;
  }

  const { id, x, y } = node;

  switch (node.type) {
    case 'number':
      if (typeof node.refId === 'string') {
        return { id, type: node.type, x, y, refId: node.refId };
      }
      // A Number without data never comes from the UI; read it as 0 at 64 bits
      return {
        id,
        type: node.type,
        x,
        y,
        refId: null,
        int: node.data?.int.value ?? '0x0',
        intResolution: node.data?.int.resolution ?? 64,
        signMap: node.data?.signMap ?? {},
      };
    case 'operation':
      return {
        id,
        type: node.type,
        x,
        y,
        operation: node.operation,
        ...(node.inputCount !== undefined ? { inputCount: node.inputCount } : {}),
      };
    case 'mapper':
      return { id, type: node.type, x, y, mapType: node.mapType };
    case 'selector':
      if (node.selectorType !== 'integer-words') {
        return { id, type: node.type, x, y, selectorType: node.selectorType };
      }
      // v1 keeps the selections as the output port keys themselves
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
    case 'monitor':
      return {
        id,
        type: node.type,
        x,
        y,
        monitorType: node.monitorType,
        ...(node.converters !== undefined ? { converters: node.converters } : {}),
        ...(node.signed !== undefined ? { signed: node.signed } : {}),
      };
  }
}

/**
 * One edge per connection, from the receiver side ("<nodeId>:<portId>" strings). Transmitter
 * arrays repeat the same connections and are not read (the app draws edges from receivers too).
 */
function edgesFromConnections(nodes: readonly NodeV1[]): EdgeJson[] {
  return nodes.flatMap(node =>
    Object.entries(node.connections ?? {}).flatMap(([port, ref]): EdgeJson[] => {
      if (typeof ref !== 'string') return [];
      const parts = ref.split(':');
      if (parts.length !== 2) return [];
      return [{ from: { node: parts[0], port: parts[1] }, to: { node: node.id, port } }];
    })
  );
}

function upgradeCalculatorSheet(sheet: CalculatorSheetV1): SheetV2Json {
  return {
    id: sheet.id,
    displayName: sheet.displayName,
    type: 'calculator',
    zoom: sheet.zoom,
    pan: { x: sheet.pan.x, y: sheet.pan.y },
    nodes: sheet.nodes.map(upgradeNode),
    edges: edgesFromConnections(sheet.nodes),
  };
}

export function upgradeV1ToV2(document: DocumentV1): DocumentV2Json {
  return {
    tool: 'words',
    version: DOCUMENT_V2_VERSION,
    sheets: document.sheets.map(sheet =>
      sheet.type === 'calculator' ? upgradeCalculatorSheet(sheet) : upgradeNumberSheet(sheet)
    ),
  };
}
