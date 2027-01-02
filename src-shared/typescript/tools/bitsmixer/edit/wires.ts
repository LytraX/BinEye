/**
 * The ports of BitsMixer's nodes and which may connect (the tool's validity; the node canvas only
 * draws and hit-tests). An op's ports come from its spec: its inputs, its outputs, and a receiver
 * for each parameter that has a `port` (bitsmixer-nodes.md 3.2). What the page's settings decide,
 * whether a wire may get a converter, is an argument: the canvas and an agent's edit both ask here.
 */
import {
  PortRef,
  connect as connectEdge,
  edgeTo,
  portKey,
  wouldCreateLoop,
} from '@shared/domain/edges';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { LIST_ITEM_TYPES } from '@shared/tools/bitsmixer/op-spec';
import { howTaken, isList, itemOf, type NoListOf } from '@shared/tools/bitsmixer/list-types';
import { pinNodeId, variableTextId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { CHECK_PASSED, summaryId } from '@shared/tools/bitsmixer/projection/check';
import { replyEnd } from '@shared/tools/bitsmixer/projection/request';
import { diffOutputEnd } from '@shared/tools/bitsmixer/projection/diff';
import { BmSheet, BmUiNode, FILE_OUT, MONITOR_IN } from '@shared/tools/bitsmixer/projection/sheet';
import { nodeIn } from '@shared/tools/bitsmixer/projection/lookup';
import {
  convertedType,
  converterId,
  converterOpFor,
  converterOutput,
  FORMAT_JSON,
  converterReceiver,
  passesThrough,
  typeGiven,
} from '@shared/tools/bitsmixer/projection/converters';
import { type ConverterOp } from '@shared/tools/bitsmixer/projection/sheet';
import { chainPorts } from '@shared/tools/bitsmixer/projection/chain-interface';
import { chainPortLabel, chainTitle } from '@shared/tools/bitsmixer/chain-texts';
import { portRules, type BmPort, type FlowSheet } from '@shared/tools/bitsmixer/projection/ports';

const rules = portRules(specOf);
export const {
  flowOf,
  outputTypeOf,
  leftOutAt,
  typeKnown,
  unknownEnd,
  neededConverter,
  converterOf,
  missingInput: missingInputIn,
  waitsOn,
  allWait,
  wireEmpty,
  emptyPorts,
} = rules;

/** Tree records and reroutes draw only their side sockets. */
export function hasTwinSockets(kind: BmUiNode['kind']): boolean {
  return kind !== 'tree' && kind !== 'reroute';
}

export function portsOf(node: BmUiNode): BmPort[] {
  const ports = rules.portsOf(node);
  if (node.kind !== 'chain') return ports;
  return ports.map(p => ({
    ...p,
    label: chainPortLabel(node.definition, { port: p.id, name: p.label ?? p.id, param: p.param }),
  }));
}

/** The output used by an engine request with no explicit port. */
export function firstOutputPort(node: BmUiNode | undefined): string | undefined {
  if (node?.kind === 'chain') return chainPorts(node.definition).outputs[0]?.port;
  if (node?.kind === 'op') return specOf(node.op)?.outputs[0]?.id;
  return undefined;
}

/**
 * The output whose value stands for its node: the first, or on a list the first that gives one there
 * (Find bytes on a list has only its Count)
 */
export function shownOutputPort(sheet: FlowSheet, node: BmUiNode | undefined): string | undefined {
  const first = firstOutputPort(node);
  if (node?.kind !== 'op' || !first || !leftOutAt(sheet, { node: node.id, port: first }))
    return first;
  const given = specOf(node.op)?.outputs.find(
    p => !p.internal && !leftOutAt(sheet, { node: node.id, port: p.id })
  );
  return given?.id ?? first;
}

/**
 * A later chain output has its own source and diagnostics.
 */
export function isNamedChainOutput(
  sheet: FlowSheet,
  source: string | null,
  port: string | undefined
): boolean {
  if (!source || !port) return false;
  const node = sheet.nodes.find(n => n.id === source);
  return node?.kind === 'chain' && firstOutputPort(node) !== port;
}

export function portOf(node: BmUiNode, portId: string): BmPort | undefined {
  return portsOf(node).find(p => p.id === portId);
}

/**
 * Whether an input takes a value of `type`: any for a hex or text monitor, a record or a list for a
 * Tree view (it shows a list as an array), else the engine's rule (`howTaken`,
 * `portTakes`, `accepts`, a list a list port takes, a list of what a single-value port takes, run
 * per item)
 */
export function inputTakes(inp: BmPort, type: string): boolean {
  if (inp.refuses?.includes(itemOf(type) ?? type)) return false;
  if (inp.type === 'any') return true;
  if (inp.scalarOnly && isList(type)) return false;
  // A Chain input of a list type takes that list exactly; a single-value one takes a list of what
  // it takes, as an op's port does (the chain runs per item)
  if (inp.chainInput && isList(inp.type)) return inp.type === type;
  if (inp.type === 'record' && inp.id === MONITOR_IN && isList(type)) return true;
  return howTaken(inp, type) !== null;
}

/**
 * The type that reaches a node's input in this sheet: the wire's, through its converter chip; the
 * output of a Reroute carries whatever its input is fed, and a Reroute with nothing on
 * its input carries `any` — it takes any wire, and what it feeds waits, as for an unplugged input.
 */
export function wiredInputType(sheet: FlowSheet, to: PortRef): string {
  const e = edgeTo(sheet.edges, to);
  if (!e) return 'any';
  const carried = outputTypeOf(sheet, e.from);
  const toNode = sheet.nodes.find(n => n.id === to.node);
  const inp = toNode && portOf(toNode, to.port);
  const conv = inp ? converterOf(sheet, e) : null;
  return typeGiven(carried, conv);
}

/**
 * The types an input takes, for words (a hover, a refusal): its own, text too where it takes bytes
 * (`portTakes`), and its spec's `accepts`; `any` for a view's or the Check's input
 */
export function typesTaken(inp: Pick<BmPort, 'type' | 'accepts'>): string[] {
  if (inp.type === 'any') return ['any'];
  return [
    ...new Set([inp.type, ...(inp.type === 'bytes' ? ['text'] : []), ...(inp.accepts ?? [])]),
  ];
}

// ---- the types the sheet's wires carry ------------------------------------------------

/** The ports a node runs per item on; empty when it doesn't */
export function liftedPorts(sheet: FlowSheet, nodeId: string): string[] {
  const t = flowOf(sheet, nodeId).typing;
  return t?.ok && t.lifted ? t.liftedPorts : [];
}

/** The op of the converter an engine id names, when the sheet's wire still has one */
export function converterOpAt(sheet: FlowSheet, id: string): ConverterOp | null {
  const to = converterReceiver(id);
  const edge = to && sheet.edges.find(e => e.to.node === to.node && e.to.port === to.port);
  return edge ? neededConverter(sheet, edge) : null;
}

/** `insert`: new wires from bytes into a text port get a Decode text chip (the canvas's setting) */
export function takesWire(inp: BmPort, type: string, insert: boolean): boolean {
  return (
    inputTakes(inp, type) ||
    (insert &&
      !(inp.scalarOnly && isList(type)) &&
      !inp.refuses?.includes(itemOf(type) ?? type) &&
      converterOpFor(type, inp.type, inp.accepts) !== null)
  );
}

/**
 * The first node at or after `start` whose types don't hold (a list per item: Split on a list, a
 * parser on a list), or that a run per item leaves a wired output of without a value, with the
 * error; null when they all do
 */
function brokenFrom(
  sheet: FlowSheet,
  start: string
): { node: string; error: 'types' | NoListOf } | null {
  const queue = [start];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    const t = flowOf(sheet, id).typing;
    if (t && !t.ok) return { node: id, error: t.error };
    for (const e of sheet.edges) {
      if (e.from.node !== id) continue;
      const left = leftOutAt(sheet, e.from);
      if (left) return { node: id, error: left };
      queue.push(e.to.node);
    }
  }
  return null;
}

/** The sheet with the wire into `to` replaced by one from `from` */
function withWire(sheet: FlowSheet, from: PortRef, to: PortRef): FlowSheet {
  return { nodes: sheet.nodes, edges: connectEdge(sheet.edges, from, to) };
}

/**
 * What a Reroute passes on: every receiver fed from its output, walked through any
 * number of further reroutes. A reroute is only a bend, so a wire may enter it only if it would
 * go into every receiver the bend leads to.
 */
function downstreamReceivers(sheet: FlowSheet, rerouteId: string): PortRef[] {
  const out: PortRef[] = [];
  // A Set gives what's added while it's gone through as well
  const reroutes = new Set([rerouteId]);
  for (const id of reroutes)
    for (const e of sheet.edges) {
      if (e.from.node !== id) continue;
      const n = nodeIn(sheet.nodes, e.to.node);
      if (n?.kind === 'reroute') reroutes.add(n.id);
      else if (n) out.push(e.to);
    }
  return out;
}

/**
 * Whether a wire from an output to an input may be made: the input takes the output's type
 * (`inputTakes`, or through a converter with `insert`), and it closes no loop. An input that has a wire already is replaced (the
 * canvas's rule). Into a Reroute's input it may be made when every receiver downstream of it
 * takes it, and from a Reroute whose input has nothing on it it may be made to anything.
 */
export function canWire(sheet: BmSheet, from: PortRef, to: PortRef, insert: boolean): boolean {
  if (from.node === to.node) return false;
  const a = sheet.nodes.find(n => n.id === from.node);
  const b = sheet.nodes.find(n => n.id === to.node);
  if (!a || !b) return false;
  const out = portOf(a, from.port);
  const inp = portOf(b, to.port);
  if (!out || !inp || out.direction !== 'out' || inp.direction !== 'in') return false;
  if (inp.atTreeSlotLimit) return false;
  const carried = outputTypeOf(sheet, from);
  // The edge the new one replaces doesn't count for the loop check
  const existing = edgeTo(sheet.edges, to);
  const edges = existing ? sheet.edges.filter(e => e !== existing) : sheet.edges;
  if (wouldCreateLoop(edges, from, to) || leftOutAt(sheet, from)) return false;
  if (b.kind === 'reroute') {
    // A bend takes what every receiver it feeds takes
    return downstreamReceivers(sheet, b.id).every(t => {
      const node = sheet.nodes.find(n => n.id === t.node);
      const port = node && portOf(node, t.port);
      if (!port) return false;
      return takesWire(port, carried, insert);
    });
  }
  if (carried === 'any') return true;
  if (!takesWire(inp, carried, insert)) return false;
  // A list flowing on mustn't reach an op that would give a list or a record per item
  return brokenFrom(withWire(sheet, from, to), to.node) === null;
}

/**
 * Why a wire from `from` can't go into `to`, for the port's hint while the wire is dragged over
 * it, or null when it can:
 * - `parseJson`: bytes or text dropped on a Tree view, which takes parsed data: the drop adds
 *   Parse JSON between them (not a refusal: the sheet does it);
 * - `tree`: anything else a Tree view doesn't take;
 * - `decode`: bytes into a text port (Decode text decides the encoding);
 * - `pixels`: an image into a view that shows none, or a bytes port without its chip;
 * - `types`: what the port takes and what the wire carries;
 * - `items`: a list onto a list port that takes no such items, and those it takes;
 * - `loop`: the wire would close a loop.
 */
export type DropRefusal =
  | { kind: 'parseJson' }
  | { kind: 'tree'; carries: string }
  | { kind: 'decode' }
  | { kind: 'formatJson' | 'recordListJson' }
  | { kind: 'pixels' }
  | { kind: 'treeSlots' }
  | { kind: 'treeKeyList' }
  /** A list where a Request takes one value */
  | { kind: 'requestList' }
  | { kind: 'types'; takes: string[]; carries: string }
  | { kind: 'items'; takes: readonly string[]; carries: string }
  | { kind: 'loop' }
  /**
   * text (or a list of texts) dropped on a number port: the drop puts Text to number
   * between them (not a refusal: the sheet does it, as with Parse JSON)
   */
  | { kind: 'toNumber' }
  /**
   * one value on a list port that takes one per item (Filter's Keep: one true or false
   * per item); `bools` when it takes bools
   */
  | { kind: 'perItem'; bools: boolean }
  /**
   * a list would reach an op that gives a list (Split) or a record (a parser) per item, or a chain
   * that does (`name`: the chain's), or the wire comes from such an output
   */
  | { kind: NoListOf; op: string; name?: string };

export function wireRefusal(
  sheet: BmSheet,
  from: PortRef,
  to: PortRef,
  insert: boolean
): DropRefusal | null {
  if (canWire(sheet, from, to, insert)) return null;
  const a = sheet.nodes.find(n => n.id === from.node);
  const b = sheet.nodes.find(n => n.id === to.node);
  const out = a && portOf(a, from.port);
  const inp = b && portOf(b, to.port);
  if (!a || !b || !out || !inp || out.direction !== 'out' || inp.direction !== 'in') return null;
  if (inp.atTreeSlotLimit) return { kind: 'treeSlots' };
  if (from.node === to.node) return { kind: 'loop' };
  const noList = (error: NoListOf, node: BmUiNode | undefined): DropRefusal => ({
    kind: error,
    op: node?.kind === 'op' ? node.op : '',
    ...(node?.kind === 'chain' ? { name: chainTitle(node.definition) } : {}),
  });
  const left = leftOutAt(sheet, from);
  if (left) return noList(left, a);
  const carried = outputTypeOf(sheet, from);
  if (!inputTakes(inp, carried)) {
    if (b.kind === 'request.http' && inp.scalarOnly && isList(carried))
      return { kind: 'requestList' };
    if (b.kind === 'tree' && inp.scalarOnly && isList(carried)) return { kind: 'treeKeyList' };
    if (
      (itemOf(carried) ?? carried) === 'image' &&
      (inp.refuses || typesTaken(inp).includes('bytes'))
    )
      return { kind: 'pixels' };
    if (b.kind === 'monitor.tree') {
      return carried === 'bytes' || carried === 'text'
        ? { kind: 'parseJson' }
        : { kind: 'tree', carries: carried };
    }
    const item = itemOf(carried) ?? carried;
    if (item === 'record' && converterOpFor(item, inp.type, inp.accepts) === FORMAT_JSON)
      return { kind: carried === item ? 'formatJson' : 'recordListJson' };
    if (inp.type === 'list' && !itemOf(carried) && (inp.items ?? []).includes(carried))
      return { kind: 'perItem', bools: (inp.items ?? []).every(i => i === 'bool') };
    if (inp.type === 'text' && item === 'bytes') return { kind: 'decode' };
    if (inp.type === 'number' && item === 'text') return { kind: 'toNumber' };
    if (inp.type === 'list' && isList(carried))
      return { kind: 'items', takes: inp.items ?? LIST_ITEM_TYPES, carries: carried };
    return { kind: 'types', takes: typesTaken(inp), carries: carried };
  }
  const broken = brokenFrom(withWire(sheet, from, to), to.node);
  if (broken && broken.error !== 'types')
    return noList(
      broken.error,
      sheet.nodes.find(x => x.id === broken.node)
    );
  return { kind: 'loop' };
}

/** The port a `portKey` names, among the sheet's inputs (keys aren't parsed back) */
export function portByKey(
  sheet: Pick<BmSheet, 'nodes'>,
  key: string,
  direction: BmPort['direction']
): PortRef | null {
  for (const n of sheet.nodes) {
    for (const p of portsOf(n)) {
      if (p.direction === direction && portKey({ node: n.id, port: p.id }) === key) {
        return { node: n.id, port: p.id };
      }
    }
  }
  return null;
}

/**
 * What's wired into an input or a parameter's port: the engine node whose result
 * is the wire's value (a Tree monitor's pin: its hidden op, `pinNodeId`; any other node: its own),
 * the type the wire carries, and the pin when it's one. null when nothing is wired. Every node
 * that shows what's wired into it reads the result by `resultId`, never by the source node's id.
 */
export interface WiredSource {
  resultId: string;
  /** The output's port in the engine (a pin's hidden op's: `out`) */
  port: string;
  /** Whether that's the node's first output, whose strip result `results[resultId]` is; another
   * output (Query's Values, its Count) is read by its own window */
  first: boolean;
  type: string;
  pin: { tree: string; pin: string } | null;
}

export function wiredSource(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  to: PortRef
): WiredSource | null {
  return converterSource(sheet, to) ?? sourceBeforeConverter(sheet, to);
}

/** The converter on the wire into `to`, when it runs: what's wired in is its value */
function converterSource(sheet: Pick<BmSheet, 'nodes' | 'edges'>, to: PortRef): WiredSource | null {
  const edge = edgeTo(sheet.edges, to);
  const conv = edge && nodeIn(sheet.nodes, edge.from.node) ? converterOf(sheet, edge) : null;
  if (!edge || !conv || passesThrough(conv)) return null;
  return {
    resultId: converterId(to),
    port: converterOutput(conv.op),
    first: true,
    type: convertedType(outputTypeOf(sheet, edge.from), conv.op),
    pin: null,
  };
}

/** What the wire into `to` starts from, as `wiredSource` gives it for a wire without a converter */
export function sourceBeforeConverter(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  to: PortRef
): WiredSource | null {
  let edge = edgeTo(sheet.edges, to);
  let from = edge && nodeIn(sheet.nodes, edge.from.node);
  // A wire out of a Reroute reads from whatever feeds the reroute
  const reroutes = new Set<string>();
  while (from?.kind === 'reroute') {
    // A loop of reroutes: nothing feeds it
    if (reroutes.has(from.id)) return null;
    reroutes.add(from.id);
    const into = { node: from.id, port: 'in' };
    const converted = converterSource(sheet, into);
    if (converted) return converted;
    edge = edgeTo(sheet.edges, into);
    from = edge && nodeIn(sheet.nodes, edge.from.node);
  }
  if (!edge) return null;
  const type = from ? outputTypeOf(sheet, edge.from) : 'bytes';
  if (from?.kind === 'monitor.check') {
    // The Check monitor's outputs are its summary's
    return {
      resultId: summaryId(from.id),
      port: edge.from.port,
      first: edge.from.port === CHECK_PASSED,
      type,
      pin: null,
    };
  }
  if (from?.kind === 'monitor.diff') {
    // The Diff monitor's outputs are its pick's (the diff that ran), and its patch's
    const { node, port } = diffOutputEnd(from.id, edge.from.port);
    return { resultId: node, port, first: port === 'out', type, pin: null };
  }
  if (from?.kind === 'request.http') {
    const { node, port } = replyEnd(from.id, edge.from.port);
    return { resultId: node, port, first: true, type, pin: null };
  }
  if (from?.kind === 'variables') {
    const resultId = variableTextId(from.id, edge.from.port);
    return { resultId, port: FILE_OUT, first: true, type, pin: null };
  }
  if (from?.kind === 'monitor.report') {
    return { resultId: from.id, port: 'out', first: true, type: 'text', pin: null };
  }
  if (from?.kind === 'monitor.tree') {
    return {
      resultId: pinNodeId(from.id, edge.from.port),
      port: 'out',
      first: true,
      type,
      pin: { tree: from.id, pin: edge.from.port },
    };
  }
  const first = firstOutputPort(from);
  return {
    resultId: edge.from.node,
    port: edge.from.port,
    first: first === undefined || first === edge.from.port,
    type,
    pin: null,
  };
}

/**
 * The engine port a monitor's wire reads when it isn't its engine node's first output (
 * a Check monitor's failures, Query's Count, Find all's Values): what the Hex and Text views ask
 * their windows of. Undefined for a first output
 */
export function wiredPort(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  to: PortRef
): string | undefined {
  const w = wiredSource(sheet, to);
  return w && !w.first ? w.port : undefined;
}
