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
import { pinNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { CHECK_PASSED, summaryId } from '@shared/tools/bitsmixer/projection/check';
import { diffPickId } from '@shared/tools/bitsmixer/projection/diff';
import {
  BmSheet,
  BmUiNode,
  MONITOR_IN,
  type BmEdge,
} from '@shared/tools/bitsmixer/projection/sheet';
import {
  convertedType,
  converterId,
  converterOpFor,
  FORMAT_JSON,
  converterReceiver,
  passesThrough,
} from '@shared/tools/bitsmixer/projection/converters';
import { type ConverterOp } from '@shared/tools/bitsmixer/projection/sheet';
import { useBmSettings } from './bm-settings';
import { chainPorts } from '@shared/tools/bitsmixer/projection/chain-interface';
import { chainPortLabel, chainTitle } from './chain-interface';
import { portRules, type BmPort, type FlowSheet } from '@shared/tools/bitsmixer/projection/ports';

const rules = portRules(specOf);
export const { flowOf, outputTypeOf, neededConverter, converterOf } = rules;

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
  const op = inp ? converterOpFor(carried, inp.type, inp.accepts) : null;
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

type WireSocket = 'side' | 'twin' | 'either';

/** A stable selector key for the inputs, their sources, and the outputs wired on a socket. */
export function wiredPortsKey(
  edges: readonly BmEdge[],
  nodeId: string,
  socket: WireSocket = 'side'
): string {
  const inputs: [string, string][] = [];
  const outputs = new Set<string>();
  const matches = (twin?: boolean) => socket === 'either' || (socket === 'twin') === !!twin;
  for (const e of edges) {
    if (e.to.node === nodeId && matches(e.toTwin)) inputs.push([e.to.port, e.from.node]);
    if (e.from.node === nodeId && matches(e.fromTwin)) outputs.add(e.from.port);
  }
  if (!inputs.length && !outputs.size) return '';
  return JSON.stringify([inputs.sort(([a], [b]) => a.localeCompare(b)), [...outputs].sort()]);
}

/** Recovers the directions and the combined set of ports from their selector key. */
export function wiredPortsOf(key: string) {
  const [ins, outs] = key
    ? (JSON.parse(key) as [[string, string][], string[]])
    : ([[], []] as const);
  const inputs = new Map(ins);
  const outputs = new Set(outs);
  return { inputs, outputs, ports: new Set([...inputs.keys(), ...outputs]) };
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

export function inputAcceptsWire(inp: BmPort, type: string): boolean {
  return (
    inputTakes(inp, type) ||
    (insertingConverters() &&
      !(inp.scalarOnly && isList(type)) &&
      converterOpFor(type, inp.type, inp.accepts) !== null)
  );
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
  if (inp.atTreeSlotLimit) return false;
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
      return inputAcceptsWire(port, carried);
    });
  }
  if (carried === 'any') return true;
  if (!inputAcceptsWire(inp, carried)) return false;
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
  | { kind: 'parseJson' }
  | { kind: 'tree'; carries: string }
  | { kind: 'decode' }
  | { kind: 'formatJson' | 'recordListJson' }
  | { kind: 'treeSlots' }
  | { kind: 'treeKeyList' }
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
  /**
   * a list would reach an op that gives a list (Split) or a record (a parser) per item, or a chain
   * that does (`name`: the chain's)
   */
  | { kind: 'listOfLists' | 'listOfRecords'; op: string; name?: string };

export function dropRefusal(sheet: BmSheet, from: PortRef, to: PortRef): DropRefusal | null {
  if (canConnect(sheet, from, to)) return null;
  const a = sheet.nodes.find(n => n.id === from.node);
  const b = sheet.nodes.find(n => n.id === to.node);
  const out = a && portOf(a, from.port);
  const inp = b && portOf(b, to.port);
  if (!a || !b || !out || !inp || out.direction !== 'out' || inp.direction !== 'in') return null;
  if (inp.atTreeSlotLimit) return { kind: 'treeSlots' };
  if (from.node === to.node) return { kind: 'loop' };
  const carried = outputTypeOf(sheet, from);
  if (!inputTakes(inp, carried)) {
    if (b.kind === 'tree' && inp.scalarOnly && isList(carried)) return { kind: 'treeKeyList' };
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
    return { kind: 'types', takes: typesTaken(inp), carries: carried };
  }
  const broken = brokenFrom(withWire(sheet, from, to), to.node);
  if (broken && !broken.typing.ok && broken.typing.error !== 'types') {
    const n = sheet.nodes.find(x => x.id === broken.node);
    return {
      kind: broken.typing.error,
      op: n?.kind === 'op' ? n.op : '',
      ...(n?.kind === 'chain' ? { name: chainTitle(n.definition) } : {}),
    };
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
  if (from?.kind === 'monitor.diff') {
    // The Diff monitor's outputs are its pick's (the diff that ran)
    return { resultId: diffPickId(from.id), port: edge.from.port, first: false, type, pin: null };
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
  checkInput?: string
): string | null {
  return rules.missingInput(
    sheet,
    nodeId,
    seen,
    hasValue,
    pinHasValue,
    boundaryHasValue,
    checkInput
  );
}
