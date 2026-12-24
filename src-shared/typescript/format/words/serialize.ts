/**
 * Writing v2 documents. Only the current version is written; there are no downgrade writers. The
 * fields this build doesn't know (`extra`) come after its own, on each object.
 */
import { intToHex } from '../common/int-value';
import { edgeSockets } from '../common/edge-sockets';
import { framesToDoc } from '../common/frames';
import {
  CalculatorSheetV2,
  DocumentV2,
  DocumentV2Json,
  DOCUMENT_V2_VERSION,
  isKnownNode,
  KnownNodeV2,
  NodeV2,
  NodeV2Json,
  normalizeNumberDefinitions,
  NumberSheetV2,
  SheetV2Json,
} from './schema';

function numberSheetToJson(sheet: NumberSheetV2): SheetV2Json {
  return {
    id: sheet.id,
    displayName: sheet.displayName,
    type: sheet.type,
    int: intToHex(sheet.int, sheet.intResolution),
    intResolution: sheet.intResolution,
    signMap: { ...sheet.signMap },
    numberDefinitions: normalizeNumberDefinitions(sheet.intResolution, sheet.numberDefinitions),
    ...(sheet.converters ? { converters: [...sheet.converters] } : {}),
    ...sheet.extra,
  };
}

function knownNodeToJson(node: KnownNodeV2): NodeV2Json {
  const { id, x, y } = node;

  switch (node.type) {
    case 'number': {
      const formats = node.converters ? { converters: [...node.converters] } : {};
      if (node.refId !== null) {
        return { id, type: node.type, x, y, refId: node.refId, ...formats };
      }
      return {
        id,
        type: node.type,
        x,
        y,
        refId: null,
        int: intToHex(node.int, node.intResolution),
        intResolution: node.intResolution,
        signMap: { ...node.signMap },
        ...formats,
      };
    }
    case 'operation':
      return {
        id,
        type: node.type,
        x,
        y,
        operation: node.operation,
        ...(node.inputCount !== undefined ? { inputCount: node.inputCount } : {}),
        ...(node.flags !== undefined ? { flags: [...node.flags] } : {}),
        ...(node.wrap === true ? { wrap: true } : {}),
        ...(node.amount !== undefined ? { amount: node.amount } : {}),
        ...(node.targetBits !== undefined ? { targetBits: node.targetBits } : {}),
        // The float fields (FLOAT_OPERATION.md, "Format"): `format` only when not on Auto,
        // `rounding` only when not `nearest-even`, `unsigned` only when true
        ...(node.format !== undefined ? { format: node.format } : {}),
        ...(node.targetFormat !== undefined ? { targetFormat: node.targetFormat } : {}),
        ...(node.rounding !== undefined && node.rounding !== 'nearest-even'
          ? { rounding: node.rounding }
          : {}),
        ...(node.unsigned === true ? { unsigned: true } : {}),
      };
    case 'mapper':
      return { id, type: node.type, x, y, mapType: node.mapType };
    case 'selector':
      return {
        id,
        type: node.type,
        x,
        y,
        selectorType: node.selectorType,
        ...('selections' in node ? { selections: node.selections.map(s => ({ ...s })) } : {}),
        ...('ranges' in node
          ? { ranges: node.ranges.map(({ id, start, length }) => ({ id, start, length })) }
          : {}),
      };
    case 'composer':
      return {
        id,
        type: node.type,
        x,
        y,
        composerType: node.composerType,
        ...('wordBits' in node ? { wordBits: node.wordBits } : {}),
        ...('wordCount' in node ? { wordCount: node.wordCount } : {}),
      };
    case 'converter':
      return { id, type: node.type, x, y, converterType: node.converterType };
    case 'monitor':
      return {
        id,
        type: node.type,
        x,
        y,
        monitorType: node.monitorType,
        ...(node.converters !== undefined ? { converters: [...node.converters] } : {}),
        ...(node.signed !== undefined ? { signed: node.signed } : {}),
        ...('ledColor' in node && node.ledColor !== undefined ? { ledColor: node.ledColor } : {}),
      };
    case 'switch':
      return { id, type: node.type, x, y, on: node.on };
    case 'reroute':
      return { id, type: node.type, x, y, angleIn: node.angleIn, angleOut: node.angleOut };
  }
}

function nodeToJson(node: NodeV2): NodeV2Json {
  // Opaque nodes (D7) are written back as read (they hold JSON values only)
  if (!isKnownNode(node)) return JSON.parse(JSON.stringify(node)) as NodeV2Json;
  const json = knownNodeToJson(node);
  return { ...json, ...(node.name === undefined ? {} : { name: node.name }), ...node.extra };
}

function calculatorSheetToJson(sheet: CalculatorSheetV2): SheetV2Json {
  return {
    id: sheet.id,
    displayName: sheet.displayName,
    type: sheet.type,
    zoom: sheet.zoom,
    pan: { x: sheet.pan.x, y: sheet.pan.y },
    nodes: sheet.nodes.map(nodeToJson),
    edges: sheet.edges.map(edge => ({
      from: { ...edge.from },
      to: { ...edge.to },
      ...edgeSockets(edge),
      ...edge.extra,
    })),
    ...framesToDoc(sheet.frames),
    ...sheet.extra,
  };
}

/** The document as JSON data (what a session stores) */
export function toDocumentJson(document: DocumentV2): DocumentV2Json {
  return {
    tool: 'words',
    version: DOCUMENT_V2_VERSION,
    sheets: document.sheets.map(sheet =>
      sheet.type === 'number' ? numberSheetToJson(sheet) : calculatorSheetToJson(sheet)
    ),
    ...document.extra,
  };
}

/** The document's file text: `JSON.stringify(…, null, 2)`, no trailing newline */
export function serializeDocument(document: DocumentV2): string {
  return JSON.stringify(toDocumentJson(document), null, 2);
}
