/**
 * Pure functions on a calculator sheet (document v2 data): nodes, their data, the edges and the
 * viewport. Edge bookkeeping is the graph module's (features/calculator/graph/edges.ts); these
 * functions only call it. Each returns the sheet unchanged when nothing changes.
 * Spec: docs/en/architecture/sheets/calculator/GRAPH.md.
 */
import {
  CalculatorSheetV2,
  isKnownNode,
  maskInt,
  NodeV2,
  PortRef,
  Resolution,
  Selection,
} from '@shared/format/document';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Point } from '@shared/tools/words/domain/sheet';
import * as graph from '../../features/calculator/graph/edges';
import { getNodeConnectionDefinitions } from '../../features/calculator/helpers/connection-helpers';
import {
  integerWordsPortId,
  sameSelection,
} from '../../features/calculator/node-types/selector-integer-words/ports';
import { sameSigns, SignMapRecord } from './number-sheet';

/** A Number node's value, as stored (document v2) */
export interface NumberValue {
  int: bigint;
  intResolution: Resolution;
  signMap: SignMapRecord;
}

function withEdges(sheet: CalculatorSheetV2, edges: CalculatorSheetV2['edges']): CalculatorSheetV2 {
  return edges === sheet.edges ? sheet : { ...sheet, edges };
}

/** Replace one node with `update(node)`; the sheet unchanged when the node is missing or kept */
function updateNode(
  sheet: CalculatorSheetV2,
  nodeId: string,
  update: (node: NodeV2) => NodeV2
): CalculatorSheetV2 {
  const index = sheet.nodes.findIndex(node => node.id === nodeId);
  if (index === -1) {
    return sheet;
  }
  const node = sheet.nodes[index];
  const next = update(node);
  if (next === node) {
    return sheet;
  }
  const nodes = [...sheet.nodes];
  nodes[index] = next;
  return { ...sheet, nodes };
}

export function addNode(sheet: CalculatorSheetV2, node: NodeV2): CalculatorSheetV2 {
  return { ...sheet, nodes: [...sheet.nodes, node] };
}

export function moveNode(
  sheet: CalculatorSheetV2,
  nodeId: string,
  x: number,
  y: number
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node =>
    node.x === x && node.y === y ? node : { ...node, x, y }
  );
}

/** Remove a node and its edges */
export function removeNode(sheet: CalculatorSheetV2, nodeId: string): CalculatorSheetV2 {
  const nodes = sheet.nodes.filter(node => node.id !== nodeId);
  if (nodes.length === sheet.nodes.length) {
    return sheet;
  }
  return { ...sheet, nodes, edges: graph.removeNode(sheet.edges, nodeId) };
}

/** Connect a transmitter to a receiver, replacing the receiver's existing edge */
export function connect(sheet: CalculatorSheetV2, from: PortRef, to: PortRef): CalculatorSheetV2 {
  return withEdges(sheet, graph.connect(sheet.edges, from, to));
}

/** Remove the edge of a receiver */
export function disconnectReceiver(sheet: CalculatorSheetV2, to: PortRef): CalculatorSheetV2 {
  return withEdges(sheet, graph.disconnectReceiver(sheet.edges, to));
}

/** Remove every edge of a port, on either end */
export function disconnectPort(sheet: CalculatorSheetV2, port: PortRef): CalculatorSheetV2 {
  return withEdges(
    sheet,
    graph.removePorts(sheet.edges, port.node, id => id !== port.port)
  );
}

/** Set an operation's input count; the inputs it drops lose their edges */
export function setInputCount(
  sheet: CalculatorSheetV2,
  nodeId: string,
  inputCount: number
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId);
  if (node?.type !== 'operation' || node.inputCount === inputCount) {
    return sheet;
  }
  const updated = { ...node, inputCount };
  const ports = new Set(getNodeConnectionDefinitions(updated as CalculatorNode).map(def => def.id));
  const removed = getNodeConnectionDefinitions(node as CalculatorNode)
    .map(def => def.id)
    .filter(id => !ports.has(id));
  const next = updateNode(sheet, nodeId, () => updated);
  return withEdges(
    next,
    graph.removePorts(next.edges, nodeId, port => !removed.includes(port))
  );
}

/** Select an Integer Words word, or deselect it and remove the edges of its output port */
export function toggleSelection(
  sheet: CalculatorSheetV2,
  nodeId: string,
  selection: Selection
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId);
  if (node?.type !== 'selector' || !('selections' in node)) {
    return sheet;
  }
  const selections = node.selections as Selection[];
  const isSelected = selections.some(s => sameSelection(s, selection));
  const next = updateNode(sheet, nodeId, () => ({
    ...node,
    selections: isSelected
      ? selections.filter(s => !sameSelection(s, selection))
      : [...selections, { bits: selection.bits, index: selection.index }],
  }));
  if (!isSelected) {
    return next;
  }
  const portId = integerWordsPortId(selection);
  return withEdges(
    next,
    graph.removePorts(next.edges, nodeId, port => port !== portId)
  );
}

/**
 * Set a Number node's value (a Number, not a Number Link). Fields left out keep their current
 * value; the integer is masked to the resolution.
 */
export function setNumberNodeValue(
  sheet: CalculatorSheetV2,
  nodeId: string,
  value: Partial<NumberValue>
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node => {
    if (!isKnownNode(node) || node.type !== 'number' || node.refId !== null) {
      return node;
    }
    const intResolution = value.intResolution ?? node.intResolution;
    const int = maskInt(value.int ?? node.int, intResolution);
    const signMap = value.signMap ? { ...value.signMap } : node.signMap;
    if (
      int === node.int &&
      intResolution === node.intResolution &&
      (signMap === node.signMap || sameSigns(signMap, node.signMap))
    ) {
      return node;
    }
    return { ...node, int, intResolution, signMap };
  });
}

/** Make a Number node a Number Link to a number sheet (its own value is dropped) */
export function linkNumberNode(
  sheet: CalculatorSheetV2,
  nodeId: string,
  refId: string
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node => {
    if (node.type !== 'number' || node.refId === refId) {
      return node;
    }
    const { id, type, x, y } = node;
    return { id, type, x, y, refId };
  });
}

/** Make a Number Link a Number with its own value */
export function unlinkNumberNode(
  sheet: CalculatorSheetV2,
  nodeId: string,
  value: NumberValue
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node => {
    if (node.type !== 'number' || node.refId === null) {
      return node;
    }
    const { id, type, x, y } = node;
    return {
      id,
      type,
      x,
      y,
      refId: null,
      int: maskInt(value.int, value.intResolution),
      intResolution: value.intResolution,
      signMap: { ...value.signMap },
    };
  });
}

/** Set a monitor's formats (`converters`) */
export function setMonitorFormats(
  sheet: CalculatorSheetV2,
  nodeId: string,
  converters: readonly string[]
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node =>
    node.type !== 'monitor' ? node : { ...node, converters: [...converters] }
  );
}

export function setMonitorSigned(
  sheet: CalculatorSheetV2,
  nodeId: string,
  signed: boolean
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node =>
    node.type !== 'monitor' || node.signed === signed ? node : { ...node, signed }
  );
}

/** Set the persisted viewport */
export function setViewport(sheet: CalculatorSheetV2, zoom: number, pan: Point): CalculatorSheetV2 {
  if (sheet.zoom === zoom && sheet.pan.x === pan.x && sheet.pan.y === pan.y) {
    return sheet;
  }
  return { ...sheet, zoom, pan: { x: pan.x, y: pan.y } };
}

const nodesByIdCache = new WeakMap<readonly NodeV2[], ReadonlyMap<string, NodeV2>>();

/** The nodes by id; memoized on the node array */
export function nodesById(sheet: CalculatorSheetV2): ReadonlyMap<string, NodeV2> {
  let byId = nodesByIdCache.get(sheet.nodes);
  if (!byId) {
    byId = new Map(sheet.nodes.map(node => [node.id, node]));
    nodesByIdCache.set(sheet.nodes, byId);
  }
  return byId;
}
