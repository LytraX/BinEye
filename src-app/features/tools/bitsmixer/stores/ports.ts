/**
 * The ports of BitsMixer's nodes and which may connect (the tool's validity; the node canvas only
 * draws and hit-tests). An op's ports come from its spec: its inputs, its outputs, and a receiver
 * for each parameter that has a `port` (bitsmixer-nodes.md 3.2).
 */
import {
  PortRef,
  connect as connectEdge,
  edgeTo,
  portKey,
  wouldCreateLoop,
} from '@features/node-canvas/graph/edges';
import { specOf } from '@/bitsmixer/engine/ops';
import { howTaken, isList, itemOf, type Typing } from '@shared/tools/bitsmixer/list-types';
import { sourceValue } from './source-store';
import { useEngineStore } from './engine-store';
import { pinNodeId } from './pin-drafts';
import { CHECK_PASSED, summaryId } from './check';
import { BmSheet, BmUiNode, MONITOR_IN, type BmEdge } from './types';
import {
  convertedType,
  converterId,
  converterOpFor,
  converterReceiver,
  DECODE_TEXT,
  passesThrough,
  type ConverterOp,
} from './converters';
import { useBmSettings } from './bm-settings';

import { chainPorts, chainText } from './chain-interface';

import { portRules, type BmPort, type FlowSheet } from '@shared/tools/bitsmixer/projection/ports';
export type { BmPort, NodeFlow } from '@shared/tools/bitsmixer/projection/ports';

const rules = portRules(specOf);
export const { flowOf, outputTypeOf, neededConverter, converterOf, chainListInput } = rules;

export function portsOf(node: BmUiNode): BmPort[] {
  const ports = rules.portsOf(node);
  if (node.kind !== 'chain') return ports;
  return ports.map(p => ({
    ...p,
    label: chainText(
      node.definition,
      `${p.param ? 'params' : 'ports'}.${p.id}.label`,
      p.label ?? p.id
    ),
  }));
}

/** The output used by an engine request with no explicit port. */
export function firstOutputPort(node: BmUiNode | undefined): string | undefined {
  if (node?.kind === 'chain') return chainPorts(node.definition).outputs[0]?.port;
  if (node?.kind === 'op') return specOf(node.op)?.outputs[0]?.id;
  return undefined;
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
  if (inp.type === 'any') return true;
  if (inp.chainInput && (isList(inp.type) || isList(type))) return inp.type === type;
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
  const op = inp ? converterOpFor(carried, inp.type) : null;
  return op ? convertedType(carried, op) : carried;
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

/**
 * The ports of a node that have a wire: an input or a parameter with a wire in, an
 * output with at least one wire out; a wire with a converter on it is a wire at both
 * ends. A Check letter kept for its rows has none. Each socket says its own wires: a port whose
 * wires all use its twin socket (`wiredTwinsKey`) has none on its side socket. The ids sorted and
 * joined by `,`, so a selector can return it as a stable string (`wiredPortsOf` reads it back)
 */
export function wiredPortsKey(edges: readonly BmEdge[], nodeId: string): string {
  const ids = new Set<string>();
  for (const e of edges) {
    if (e.to.node === nodeId && !e.toTwin) ids.add(e.to.port);
    if (e.from.node === nodeId && !e.fromTwin) ids.add(e.from.port);
  }
  return [...ids].sort().join(',');
}

/**
 * The ports of a node whose twin socket has a wire, as a stable string (`wiredPortsOf` reads it
 * back)
 */
export function wiredTwinsKey(edges: readonly BmEdge[], nodeId: string): string {
  const ids = new Set<string>();
  for (const e of edges) {
    if (e.toTwin && e.to.node === nodeId) ids.add(e.to.port);
    if (e.fromTwin && e.from.node === nodeId) ids.add(e.from.port);
  }
  return [...ids].sort().join(',');
}

/** The wired ports `wiredPortsKey` gave, as a set */
export function wiredPortsOf(key: string): ReadonlySet<string> {
  return new Set(key ? key.split(',') : []);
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

/** Whether new wires from bytes into a text port get a Decode text chip (the canvas's setting) */
export function insertingConverters(): boolean {
  return useBmSettings.getState().sheet.insertConverters;
}

/**
 * The first node at or after `start` whose types don't hold (a list per item: Split on a list, a
 * parser on a list), with its typing's error; null when they all do
 */
function brokenFrom(sheet: FlowSheet, start: string): { node: string; typing: Typing } | null {
  const queue = [start];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    const t = flowOf(sheet, id).typing;
    if (t && !t.ok) return { node: id, typing: t };
    for (const e of sheet.edges) if (e.from.node === id) queue.push(e.to.node);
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
function downstreamReceivers(
  sheet: FlowSheet,
  rerouteId: string,
  seen = new Set<string>()
): PortRef[] {
  if (seen.has(rerouteId)) return [];
  seen.add(rerouteId);
  const out: PortRef[] = [];
  for (const e of sheet.edges) {
    if (e.from.node !== rerouteId) continue;
    const n = sheet.nodes.find(x => x.id === e.to.node);
    if (!n) continue;
    if (n.kind === 'reroute') out.push(...downstreamReceivers(sheet, n.id, seen));
    else out.push(e.to);
  }
  return out;
}

/**
 * Whether a wire from an output to an input may be made: the input takes the output's type
 * (`inputTakes`), and it closes no loop. An input that has a wire already is replaced (the
 * canvas's rule). Into a Reroute's input it may be made when every receiver downstream of it
 * takes it, and from a Reroute whose input has nothing on it it may be made to anything.
 */
export function canConnect(sheet: BmSheet, from: PortRef, to: PortRef): boolean {
  if (from.node === to.node) return false;
  const a = sheet.nodes.find(n => n.id === from.node);
  const b = sheet.nodes.find(n => n.id === to.node);
  if (!a || !b) return false;
  const out = portOf(a, from.port);
  const inp = portOf(b, to.port);
  if (!out || !inp || out.direction !== 'out' || inp.direction !== 'in') return false;
  const carried = outputTypeOf(sheet, from);
  // The edge the new one replaces doesn't count for the loop check
  const existing = edgeTo(sheet.edges, to);
  const edges = existing ? sheet.edges.filter(e => e !== existing) : sheet.edges;
  if (wouldCreateLoop(edges, from, to)) return false;
  if (b.kind === 'reroute') {
    // A bend takes what every receiver it feeds takes
    return downstreamReceivers(sheet, b.id).every(t => {
      const node = sheet.nodes.find(n => n.id === t.node);
      const port = node && portOf(node, t.port);
      if (!port) return false;
      if (port.chainInput && isList(carried)) return port.type === carried;
      if (insertingConverters() && converterOpFor(carried, port.type) === DECODE_TEXT) return true;
      return inputTakes(port, carried);
    });
  }
  if (carried === 'any') return true;
  if (inp.chainInput && isList(carried) && inp.type !== carried) return false;
  // Bytes into a text port gets a Decode text chip, unless the setting is off
  const decoded = insertingConverters() && converterOpFor(carried, inp.type) === DECODE_TEXT;
  if (!decoded && !inputTakes(inp, carried)) return false;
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
 * - `types`: what the port takes and what the wire carries;
 * - `loop`: the wire would close a loop.
 */
export type DropRefusal =
  | { kind: 'chainPerItem'; port: string }
  | { kind: 'parseJson' }
  | { kind: 'tree'; carries: string }
  | { kind: 'decode' }
  | { kind: 'types'; takes: string[]; carries: string }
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
  /** a list would reach an op that gives a list (Split) or a record (a parser) per item */
  | { kind: 'listOfLists' | 'listOfRecords'; op: string };

export function dropRefusal(sheet: BmSheet, from: PortRef, to: PortRef): DropRefusal | null {
  if (canConnect(sheet, from, to)) return null;
  const a = sheet.nodes.find(n => n.id === from.node);
  const b = sheet.nodes.find(n => n.id === to.node);
  const out = a && portOf(a, from.port);
  const inp = b && portOf(b, to.port);
  if (!a || !b || !out || !inp || out.direction !== 'out' || inp.direction !== 'in') return null;
  if (from.node === to.node) return { kind: 'loop' };
  const carried = outputTypeOf(sheet, from);
  if (inp.chainInput && isList(carried) && !isList(inp.type))
    return { kind: 'chainPerItem', port: inp.label ?? inp.id };
  if (!inputTakes(inp, carried)) {
    if (b.kind === 'monitor.tree') {
      return carried === 'bytes' || carried === 'text'
        ? { kind: 'parseJson' }
        : { kind: 'tree', carries: carried };
    }
    const item = itemOf(carried) ?? carried;
    if (inp.type === 'list' && !itemOf(carried) && (inp.items ?? []).includes(carried))
      return { kind: 'perItem', bools: (inp.items ?? []).every(i => i === 'bool') };
    if (inp.type === 'text' && item === 'bytes') return { kind: 'decode' };
    if (inp.type === 'number' && item === 'text') return { kind: 'toNumber' };
    return { kind: 'types', takes: typesTaken(inp), carries: carried };
  }
  const broken = brokenFrom(withWire(sheet, from, to), to.node);
  if (broken && !broken.typing.ok && broken.typing.error !== 'types') {
    const n = sheet.nodes.find(x => x.id === broken.node);
    return { kind: broken.typing.error, op: n?.kind === 'op' ? n.op : '' };
  }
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
  const edge = edgeTo(sheet.edges, to);
  if (!edge) return null;
  const from = sheet.nodes.find(n => n.id === edge.from.node);
  // A wire out of a Reroute reads from whatever feeds the reroute
  if (from?.kind === 'reroute') {
    return wiredSource(sheet, { node: from.id, port: 'in' });
  }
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
  if (from?.kind === 'monitor.tree') {
    return {
      resultId: pinNodeId(from.id, edge.from.port),
      port: 'out',
      first: true,
      type,
      pin: { tree: from.id, pin: edge.from.port },
    };
  }
  // A wire's converter that runs: what's wired in is its value
  const conv = from ? converterOf(sheet, edge) : null;
  if (conv && !passesThrough(conv)) {
    return {
      resultId: converterId(to),
      port: 'out',
      first: true,
      type: convertedType(type, conv.op),
      pin: null,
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

/** A pin's hidden op answered with a value (its strip, engine/runtime.ts) */
export function pinHasValue(tree: string, pin: string): boolean {
  const r = useEngineStore.getState().results[pinNodeId(tree, pin)];
  return !!r && !r.error;
}

export function missingInput(
  sheet: BmSheet,
  nodeId: string,
  seen = new Set<string>(),
  hasValue: (source: string | null) => boolean = s => sourceValue(s) !== null
): string | null {
  return rules.missingInput(sheet, nodeId, seen, hasValue, pinHasValue);
}

/** The label of the first saved chain port that refuses a per-item wire. */
export function chainListInputLabel(sheet: FlowSheet, node: BmUiNode): string | undefined {
  const id = chainListInput(sheet, node);
  return id === undefined ? undefined : (portOf(node, id)?.label ?? id);
}
