/**
 * Pure functions on a calculator sheet (document v2 data): nodes, their data, the edges and the
 * viewport. Edge bookkeeping is the graph module's (domain/edges.ts); these
 * functions only call it. Each returns the sheet unchanged when nothing changes.
 * Spec: docs/en/architecture/sheets/calculator/GRAPH.md.
 */
import {
  type BitRange,
  CalculatorSheetV2,
  isKnownNode,
  isOperationFlag,
  LED_COLORS,
  LedColor,
  NodeV2,
  OPERATION_FLAGS,
  OperationFlag,
  PortRef,
  Resolution,
  Selection,
  StoredFloatFormat,
  StoredFloatRounding,
} from '@shared/format/words';
import { NO_FRAMES, type SheetFrame } from '@shared/format/common/frames';
import { maskInt } from '@shared/format/common/int-value';
import { normalizeAngle, type JunctionDirections } from '@shared/format/common/junction';
import { BitOperations } from '@shared/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { movedTo, samePlace, wholePlace, type Point } from '@shared/domain/geometry';
import * as graph from '@shared/domain/edges';
import { dissolveNodeEdges, splitEdgeAt } from '@shared/domain/junction-edges';
import { getNodeConnectionDefinitions } from './connection-helpers';
import {
  ComposerWords,
  composerWords,
  composerWordsInputs,
  isComposerWordsValid,
} from '@shared/tools/words/node-types/composer-integer-words/words';
import { isKind } from '@shared/tools/words/node-types/models';
import { LED_DEFAULT_COLOR } from '@shared/tools/words/node-types/monitor-led/model';
import {
  amountFamilyOf,
  flagsFor,
  hasTargetWidthPicker,
  isWrappingOperation,
  raisableFlags,
  targetWidthOf,
} from '@shared/tools/words/node-types/operation/operations';
import {
  hasRoundingRow,
  isFloatOperation,
} from '@shared/tools/words/node-types/operation/float-operations';
import { bitRanges } from '@shared/tools/words/node-types/selector-bit-range/model';
import {
  BitRangeBits,
  clampBitRange,
  nextBitRange,
} from '@shared/tools/words/node-types/selector-bit-range/ranges';
import {
  integerWordsPortId,
  sameSelection,
} from '@shared/tools/words/node-types/selector-integer-words/ports';
import { sameData } from '@shared/utils/same-data';
import { sameSigns, SignMapRecord } from '@shared/tools/words/edit/number-sheet';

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

/** A wire a new node comes with */
export interface NewWire {
  from: PortRef;
  to: PortRef;
  sockets?: graph.EdgeSockets;
}

export function addNode(sheet: CalculatorSheetV2, node: NodeV2): CalculatorSheetV2 {
  const at = wholePlace(node);
  const placed = samePlace(node, at) ? node : { ...node, ...at };
  return { ...sheet, nodes: [...sheet.nodes, placed] };
}

/** Add a node and its wire to a node of the sheet, in one change */
export function addWiredNode(
  sheet: CalculatorSheetV2,
  node: NodeV2,
  { from, to, sockets }: NewWire
): CalculatorSheetV2 {
  return connect(addNode(sheet, node), from, to, sockets);
}

/** Run the wire into `to` through a new Reroute; both its far ends keep their sockets */
export function splitEdge(
  sheet: CalculatorSheetV2,
  to: PortRef,
  reroute: NodeV2
): CalculatorSheetV2 {
  const edge = graph.edgeTo(sheet.edges, to);
  if (!edge) return sheet;
  return {
    ...sheet,
    nodes: [...sheet.nodes, reroute],
    edges: splitEdgeAt(sheet.edges, edge, reroute.id),
  };
}

/** Turn a Reroute's sockets; the angles are kept in one turn (`normalizeAngle`) */
export function setRerouteDirections(
  sheet: CalculatorSheetV2,
  nodeId: string,
  directions: Partial<JunctionDirections>
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'reroute')) return sheet;
  const angleIn = normalizeAngle(directions.angleIn ?? node.angleIn);
  const angleOut = normalizeAngle(directions.angleOut ?? node.angleOut);
  if (angleIn === node.angleIn && angleOut === node.angleOut) return sheet;
  return updateNode(sheet, nodeId, () => ({ ...node, angleIn, angleOut }));
}

/** Turn both of a Reroute's sockets a quarter, clockwise */
export function turnReroute(sheet: CalculatorSheetV2, nodeId: string): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'reroute')) return sheet;
  return setRerouteDirections(sheet, nodeId, {
    angleIn: node.angleIn + 90,
    angleOut: node.angleOut + 90,
  });
}

export function moveNode(
  sheet: CalculatorSheetV2,
  nodeId: string,
  x: number,
  y: number
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node => {
    const at = movedTo(node, { x, y });
    return samePlace(node, at) ? node : { ...node, ...at };
  });
}

/** Where a node goes */
export interface NodePlace extends Point {
  id: string;
}

/** The sheet with its frames changed, and nodes moved with them; its list goes with the last one */
export function changeFrames(
  sheet: CalculatorSheetV2,
  change: (frames: readonly SheetFrame[]) => readonly SheetFrame[],
  moves: readonly NodePlace[] = []
): CalculatorSheetV2 {
  const before = sheet.frames ?? NO_FRAMES;
  const next = change(before);
  if (next === before) return sheet;
  const { frames: _was, ...rest } = moveNodes(sheet, moves);
  void _was;
  return next.length ? { ...rest, frames: next } : rest;
}

/** Move several nodes, as `moveNode` does each */
export const moveNodes = (sheet: CalculatorSheetV2, places: readonly NodePlace[]) =>
  places.reduce((moved, { id, x, y }) => moveNode(moved, id, x, y), sheet);

/** Turn several Reroutes, as `turnReroute` does each */
export const turnReroutes = (sheet: CalculatorSheetV2, ids: readonly string[]) =>
  ids.reduce(turnReroute, sheet);

/** Remove a node and its edges; a Reroute is only a bend, so its wires carry on without it */
export function removeNode(sheet: CalculatorSheetV2, nodeId: string): CalculatorSheetV2 {
  const nodes = sheet.nodes.filter(node => node.id !== nodeId);
  if (nodes.length === sheet.nodes.length) {
    return sheet;
  }
  const gone = sheet.nodes.find(node => node.id === nodeId) as CalculatorNode;
  const edges = isKind(gone, 'reroute')
    ? dissolveNodeEdges(sheet.edges, nodeId)
    : graph.removeNode(sheet.edges, nodeId);
  return { ...sheet, nodes, edges };
}

/** Remove several nodes, as `removeNode` does each */
export const removeNodes = (sheet: CalculatorSheetV2, ids: readonly string[]) =>
  ids.reduce(removeNode, sheet);

/**
 * Connect a transmitter to a receiver, replacing the receiver's existing edge; the same edge again
 * moves to `sockets`
 */
export function connect(
  sheet: CalculatorSheetV2,
  from: PortRef,
  to: PortRef,
  sockets?: graph.EdgeSockets
): CalculatorSheetV2 {
  return withEdges(sheet, graph.connect(sheet.edges, from, to, sockets));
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
  if (!node || !isKnownNode(node) || node.type !== 'operation' || node.inputCount === inputCount) {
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

/**
 * Set an operation's displayed flags: what the operation can raise, in canonical order; the field
 * is dropped when none remain. A flag whose dot disappears loses its edges. A later build's flags stay
 * after them: nothing here shows them, so nothing here switches them off.
 */
export function setOperationFlags(
  sheet: CalculatorSheetV2,
  nodeId: string,
  flags: readonly OperationFlag[]
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'operation')) {
    return sheet;
  }
  const raisable = raisableFlags(node.operation);
  const nextFlags = OPERATION_FLAGS.filter(f => flags.includes(f) && raisable.includes(f));
  const stored = (node.flags ?? []).filter(isOperationFlag);
  if (nextFlags.length === stored.length && nextFlags.every((f, i) => f === stored[i])) {
    return sheet;
  }
  const { flags: before = [], ...rest } = node;
  const written = [...nextFlags, ...before.filter(flag => !isOperationFlag(flag))];
  const updated: CalculatorNode = written.length > 0 ? { ...rest, flags: written } : rest;
  const removed: string[] = flagsFor(node).filter(f => !nextFlags.includes(f));
  const next = updateNode(sheet, nodeId, () => updated);
  return withEdges(
    next,
    graph.removePorts(next.edges, nodeId, port => !removed.includes(port))
  );
}

/**
 * The "Wrap at input width" switch (OPERATION.md, "Width"). Only the six wrapping operations
 * carry it. Turning Wrap off also removes the stored flags and their edges — Grow mode has no
 * flag ports — through the same path as unticking a flag (`setOperationFlags`).
 */
export function setOperationWrap(
  sheet: CalculatorSheetV2,
  nodeId: string,
  wrap: boolean
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'operation') || !isWrappingOperation(node.operation)) {
    return sheet;
  }
  if ((node.wrap === true) === wrap) {
    return sheet;
  }
  if (!wrap) {
    // Untick every flag first, so its edges leave through the untick path, then drop `wrap`
    const cleared = setOperationFlags(sheet, nodeId, []);
    const current = cleared.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
    if (!isKind(current, 'operation')) return cleared;
    const { wrap: _dropped, ...rest } = current;
    return updateNode(cleared, nodeId, () => rest);
  }
  return updateNode(sheet, nodeId, () => ({ ...node, wrap: true }));
}

/**
 * The body's amount control (OPERATION.md, "Amounts"). Only the six amount operations carry
 * `amount`. The store keeps the number as written: a clamp is the compute's reading of it, never
 * a rewrite of the stored field.
 */
export function setOperationAmount(
  sheet: CalculatorSheetV2,
  nodeId: string,
  amount: number
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'operation') || amountFamilyOf(node.operation) === null) {
    return sheet;
  }
  if (node.amount === amount) {
    return sheet;
  }
  return updateNode(sheet, nodeId, () => ({ ...node, amount }));
}

/**
 * The body's target-width control (OPERATION.md, "Width and sign"). Only the four width
 * operations carry `targetBits`, and only a stored width (8 to 1024) is ever written.
 */
export function setOperationTargetBits(
  sheet: CalculatorSheetV2,
  nodeId: string,
  targetBits: Resolution
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'operation') || !hasTargetWidthPicker(node.operation)) {
    return sheet;
  }
  if (node.targetBits === targetBits || targetWidthOf(targetBits) === null) {
    return sheet;
  }
  return updateNode(sheet, nodeId, () => ({ ...node, targetBits }));
}

/**
 * The body's format control of a float operation (FLOAT_OPERATION.md, "Format and width"): a
 * stored format, or `null` for Auto, which drops the field. A stored format stays as stored when
 * A's width changes; it never converts.
 */
export function setOperationFormat(
  sheet: CalculatorSheetV2,
  nodeId: string,
  format: StoredFloatFormat | null
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'operation') || !isFloatOperation(node.operation)) {
    return sheet;
  }
  if ((node.format ?? null) === format) {
    return sheet;
  }
  const { format: _dropped, ...rest } = node;
  return updateNode(sheet, nodeId, () => (format === null ? rest : { ...rest, format }));
}

/**
 * The body's rounding row (FLOAT_OPERATION.md, "Rounding"): only the rounding operations carry
 * `rounding`, and `nearest-even` - the meaning when absent - drops the field
 */
export function setOperationRounding(
  sheet: CalculatorSheetV2,
  nodeId: string,
  rounding: StoredFloatRounding
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'operation') || !hasRoundingRow(node.operation)) {
    return sheet;
  }
  if ((node.rounding ?? 'nearest-even') === rounding) {
    return sheet;
  }
  const { rounding: _dropped, ...rest } = node;
  return updateNode(sheet, nodeId, () =>
    rounding === 'nearest-even' ? rest : { ...rest, rounding }
  );
}

/**
 * `FCVT`'s "To" picker (FLOAT_OPERATION.md, "Conversions"): the format it writes. There is no
 * unset choice; a node without the field (a hand-edited file) shows unset until one is picked
 */
export function setOperationTargetFormat(
  sheet: CalculatorSheetV2,
  nodeId: string,
  targetFormat: StoredFloatFormat
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'operation') || node.operation !== BitOperations.FloatConvert) {
    return sheet;
  }
  if (node.targetFormat === targetFormat) {
    return sheet;
  }
  return updateNode(sheet, nodeId, () => ({ ...node, targetFormat }));
}

/**
 * `FTOI`'s "Unsigned result" row (FLOAT_OPERATION.md, "Conversions", question 3): stored only
 * when true, so clearing it drops the field and the integer is signed again
 */
export function setOperationUnsigned(
  sheet: CalculatorSheetV2,
  nodeId: string,
  unsigned: boolean
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'operation') || node.operation !== BitOperations.FloatToInt) {
    return sheet;
  }
  if ((node.unsigned === true) === unsigned) {
    return sheet;
  }
  const { unsigned: _dropped, ...rest } = node;
  return updateNode(sheet, nodeId, () => (unsigned ? { ...rest, unsigned: true } : rest));
}

/** Select an Integer Words word, or deselect it and remove the edges of its output port */
export function toggleSelection(
  sheet: CalculatorSheetV2,
  nodeId: string,
  selection: Selection
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId);
  if (!node || !isKnownNode(node) || node.type !== 'selector' || !('selections' in node)) {
    return sheet;
  }
  const { selections } = node;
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

/** The Bit Range selector `nodeId` and its ranges; `null` for any other node */
function bitRangeNode(sheet: CalculatorSheetV2, nodeId: string) {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  return isKind(node, 'selector.bit-range') ? { node, ranges: bitRanges(node) } : null;
}

/** Add a range `id` to a Bit Range selector, right after its last range (`nextBitRange`) */
export function addBitRange(
  sheet: CalculatorSheetV2,
  nodeId: string,
  id: string
): CalculatorSheetV2 {
  const selector = bitRangeNode(sheet, nodeId);
  if (!selector || id === 'input' || selector.ranges.some(range => range.id === id)) {
    return sheet;
  }
  const { node, ranges } = selector;
  return updateNode(sheet, nodeId, () => ({
    ...node,
    ranges: [...ranges, { id, ...nextBitRange(ranges) }],
  }));
}

/**
 * Set a Bit Range selector's range `rangeId` (within the limits, `clampBitRange`). Fields left out
 * keep their value. The range keeps its id, so its edges stay
 */
export function setBitRange(
  sheet: CalculatorSheetV2,
  nodeId: string,
  rangeId: string,
  edit: Partial<BitRangeBits>
): CalculatorSheetV2 {
  const selector = bitRangeNode(sheet, nodeId);
  const index = selector?.ranges.findIndex(range => range.id === rangeId) ?? -1;
  if (!selector || index === -1) {
    return sheet;
  }
  const { node, ranges } = selector;
  const range = ranges[index];
  const { start, length } = clampBitRange({ ...range, ...edit });
  if (start === range.start && length === range.length) {
    return sheet;
  }
  const next = [...ranges];
  next[index] = { id: range.id, start, length };
  return updateNode(sheet, nodeId, () => ({ ...node, ranges: next }));
}

/** Remove a Bit Range selector's range `rangeId`, and the edges of its output port */
export function removeBitRange(
  sheet: CalculatorSheetV2,
  nodeId: string,
  rangeId: string
): CalculatorSheetV2 {
  const selector = bitRangeNode(sheet, nodeId);
  if (!selector?.ranges.some(range => range.id === rangeId)) {
    return sheet;
  }
  const { node, ranges } = selector;
  const next = updateNode(sheet, nodeId, () => ({
    ...node,
    ranges: ranges.filter(range => range.id !== rangeId),
  }));
  return withEdges(
    next,
    graph.removePorts(next.edges, nodeId, port => port !== rangeId)
  );
}

/**
 * Give a Bit Range selector other ranges, in that order: one whose id stays keeps its edges, and
 * those of the ranges that go are removed
 */
export function setBitRanges(
  sheet: CalculatorSheetV2,
  nodeId: string,
  ranges: readonly BitRange[]
): CalculatorSheetV2 {
  const selector = bitRangeNode(sheet, nodeId);
  if (!selector || sameData(selector.ranges, ranges)) return sheet;
  const gone = selector.ranges.filter(({ id }) => !ranges.some(range => range.id === id));
  const kept = gone.reduce((on, { id }) => removeBitRange(on, nodeId, id), sheet);
  return updateNode(kept, nodeId, () => ({
    ...selector.node,
    ranges: ranges.map(({ id, ...bits }) => ({ id, ...clampBitRange(bits) })),
  }));
}

/**
 * Set an Integer Words Composer's word size and/or count. A combination over 1024 bits is refused
 * (the sheet unchanged). Lowering the count removes the edges of the inputs that go; the input ids
 * don't encode the word size, so a size change keeps every edge. Only a setting whose value
 * changes is written: a stored node without a field keeps it absent until that setting changes.
 */
export function setComposerWords(
  sheet: CalculatorSheetV2,
  nodeId: string,
  change: Partial<ComposerWords>
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'composer.integer-words')) {
    return sheet;
  }
  const current = composerWords(node);
  const words = { ...current, ...change };
  if (!isComposerWordsValid(words)) {
    return sheet;
  }
  const updated = { ...node };
  if (words.wordBits !== current.wordBits) updated.wordBits = words.wordBits;
  if (words.wordCount !== current.wordCount) updated.wordCount = words.wordCount;
  if (updated.wordBits === node.wordBits && updated.wordCount === node.wordCount) {
    return sheet;
  }
  const next = updateNode(sheet, nodeId, () => updated);
  if (words.wordCount >= current.wordCount) {
    return next;
  }
  const removed = composerWordsInputs(current.wordCount).slice(words.wordCount);
  return withEdges(
    next,
    graph.removePorts(next.edges, nodeId, port => !removed.includes(port))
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

/**
 * Make a Number node a Number Link to a number sheet. Its formats are kept; its own value is dropped,
 * and its name, as a Link is called what its sheet is
 */
export function linkNumberNode(
  sheet: CalculatorSheetV2,
  nodeId: string,
  refId: string
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node => {
    if (!isKnownNode(node) || node.type !== 'number' || node.refId === refId) {
      return node;
    }
    const { id, type, x, y, converters, extra } = node;
    return {
      id,
      type,
      x,
      y,
      refId,
      ...(converters ? { converters } : {}),
      ...(extra ? { extra } : {}),
    };
  });
}

/** Make a Number Link a Number with its own value (its formats kept, and a document's name for it) */
export function unlinkNumberNode(
  sheet: CalculatorSheetV2,
  nodeId: string,
  value: NumberValue
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node => {
    if (!isKnownNode(node) || node.type !== 'number' || node.refId === null) {
      return node;
    }
    const { id, type, x, y, name, converters, extra } = node;
    return {
      id,
      type,
      x,
      y,
      ...(name !== undefined ? { name } : {}),
      refId: null,
      int: maskInt(value.int, value.intResolution),
      intResolution: value.intResolution,
      signMap: { ...value.signMap },
      ...(converters ? { converters } : {}),
      ...(extra ? { extra } : {}),
    };
  });
}

/** Set a node's name, or take it away. Whether it may have this one is its editor's question */
export function setNodeName(
  sheet: CalculatorSheetV2,
  nodeId: string,
  name: string | undefined
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node => {
    if (!isKnownNode(node) || node.name === name) return node;
    const { name: _dropped, ...rest } = node;
    return name === undefined ? rest : { ...rest, name };
  });
}

/** Set a Number node's formats (`converters`; a Number or a Number Link) */
export function setNumberNodeFormats(
  sheet: CalculatorSheetV2,
  nodeId: string,
  converters: readonly string[]
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node =>
    !isKnownNode(node) || node.type !== 'number' ? node : { ...node, converters: [...converters] }
  );
}

/** Set a monitor's formats (`converters`) */
export function setMonitorFormats(
  sheet: CalculatorSheetV2,
  nodeId: string,
  converters: readonly string[]
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node =>
    !isKnownNode(node) || node.type !== 'monitor' ? node : { ...node, converters: [...converters] }
  );
}

export function setMonitorSigned(
  sheet: CalculatorSheetV2,
  nodeId: string,
  signed: boolean
): CalculatorSheetV2 {
  return updateNode(sheet, nodeId, node =>
    !isKnownNode(node) || node.type !== 'monitor' || node.signed === signed
      ? node
      : { ...node, signed }
  );
}

/**
 * Set an LED monitor's colour (MONITOR.md, "LED Monitor"). Green is the colour of a node without
 * one, so picking green drops the field: a new LED and a green one are stored alike.
 */
export function setLedMonitorColor(
  sheet: CalculatorSheetV2,
  nodeId: string,
  color: LedColor
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'monitor.led') || !LED_COLORS.includes(color)) {
    return sheet;
  }
  const ledColor = color === LED_DEFAULT_COLOR ? undefined : color;
  if (node.ledColor === ledColor) {
    return sheet;
  }
  const { ledColor: _dropped, ...rest } = node;
  return updateNode(sheet, nodeId, () => (ledColor ? { ...rest, ledColor } : rest));
}

/** Turn a Switch on or off (OPERATION.md, "The Switch node") */
export function setSwitchNodeOn(
  sheet: CalculatorSheetV2,
  nodeId: string,
  on: boolean
): CalculatorSheetV2 {
  const node = sheet.nodes.find(n => n.id === nodeId) as CalculatorNode | undefined;
  if (!isKind(node, 'switch') || node.on === on) {
    return sheet;
  }
  return updateNode(sheet, nodeId, () => ({ ...node, on }));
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
