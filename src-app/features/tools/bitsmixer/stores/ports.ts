/**
 * The ports of BitsMixer's nodes and which may connect (the tool's validity; the node canvas only
 * draws and hit-tests). An op's ports come from its spec: its inputs, its outputs, and a receiver
 * for each parameter that has a `port` (bitsmixer-nodes.md 3.2).
 */
import {
  type Edge,
  PortRef,
  connect as connectEdge,
  edgeTo,
  portKey,
  wouldCreateLoop,
} from '@features/node-canvas/graph/edges';
import { passingPair } from './bypass';
import { specOf } from '@/bitsmixer/engine/ops';
import { howTaken, isList, itemOf, typing, type Typing } from '@shared/tools/bitsmixer/list-types';
import { sourceValue } from './source-store';
import { useEngineStore } from './engine-store';
import { pinNodeId } from './pin-drafts';
import { CHECK_FAILURES, CHECK_PASSED, nextLetter, summaryId } from './check';
import { BmSheet, BmUiNode, FILE_OUT, MONITOR_IN, type BmEdge } from './types';
import {
  activeConverter,
  convertedType,
  converterId,
  converterOpFor,
  converterReceiver,
  DECODE_TEXT,
  passesThrough,
  type ActiveConverter,
  type ConverterOp,
} from './converters';
import { useBmSettings } from './bm-settings';

import { chainPorts, chainText, promotedParams } from './chain-interface';

export interface BmPort {
  label?: string;
  chainInput?: boolean;
  id: string;
  direction: 'in' | 'out';
  /** The value type (`bytes`, `text`, ...); `any` for a monitor's input */
  type: string;
  /** A parameter's port, anchored to the parameter's row */
  param?: boolean;
  /** Other types an input takes as they are (its spec's `accepts`), besides `portTakes` */
  accepts?: readonly string[];
  /** A list port's item types (its spec's `items`) */
  items?: readonly string[];
}

export function portsOf(node: BmUiNode): BmPort[] {
  switch (node.kind) {
    case 'file':
    case 'input':
      return [{ id: FILE_OUT, direction: 'out', type: 'bytes' }];
    // The Number and List inputs: a number, a list of their item type
    case 'input.number':
      return [{ id: FILE_OUT, direction: 'out', type: 'number' }];
    case 'input.list':
      return [{ id: FILE_OUT, direction: 'out', type: `list<${node.itemType}>` }];
    // The Reroute: a wire's dot — its input in, any number of wires out
    case 'reroute':
      return [
        { id: 'in', direction: 'in', type: 'any' },
        { id: 'out', direction: 'out', type: 'any' },
      ];
    case 'opaque':
      return [];
    case 'chainInput':
      return [{ id: 'out', direction: 'out', type: node.raw.valueType, label: node.raw.name }];
    case 'chainOutput':
      return [{ id: 'in', direction: 'in', type: node.raw.valueType, label: node.raw.name }];
    case 'chain': {
      const { inputs, outputs } = chainPorts(node.definition);
      return [
        ...inputs.map(p => ({
          id: p.port,
          direction: 'in' as const,
          type: p.valueType,
          label: chainText(node.definition, `ports.${p.port}.label`, p.name),
          chainInput: true,
        })),
        ...promotedParams(node.definition).flatMap(p =>
          p.param.port
            ? [
                {
                  id: p.id,
                  direction: 'in' as const,
                  type: p.param.port.type,
                  label: chainText(node.definition, `params.${p.id}.label`, p.name),
                  param: true,
                  chainInput: true,
                },
              ]
            : []
        ),
        ...outputs.map(p => ({
          id: p.port,
          direction: 'out' as const,
          type: p.valueType,
          label: chainText(node.definition, `ports.${p.port}.label`, p.name),
        })),
      ];
    }
    case 'monitor.hex':
    case 'monitor.text':
      return [{ id: MONITOR_IN, direction: 'in', type: 'any' }];
    // The Entropy view: bytes in (a text as its UTF-8 bytes)
    case 'monitor.entropy':
      return [{ id: MONITOR_IN, direction: 'in', type: 'bytes' }];
    case 'monitor.tree':
      // A record in; each pin a port out, by the pin's id
      return [
        { id: MONITOR_IN, direction: 'in', type: 'record' },
        ...node.pins.map(p => ({ id: p.id, direction: 'out' as const, type: p.type })),
      ];
    case 'monitor.check': {
      // Its letters (wired, or kept while a row uses them) and one empty port at the end; its two
      // outputs
      const next = nextLetter(node.inputs);
      return [
        ...[...node.inputs, ...(next ? [next] : [])].map(l => ({
          id: l,
          direction: 'in' as const,
          type: 'any',
        })),
        { id: CHECK_PASSED, direction: 'out', type: 'bool' },
        { id: CHECK_FAILURES, direction: 'out', type: 'number' },
      ];
    }
    case 'op': {
      const spec = specOf(node.op);
      if (!spec) return [];
      return [
        ...spec.inputs.map(p => ({
          id: p.id,
          direction: 'in' as const,
          type: p.type,
          ...(p.accepts ? { accepts: p.accepts } : {}),
          ...(p.items ? { items: p.items } : {}),
        })),
        ...spec.params
          .filter(p => p.port)
          .map(p => ({
            id: p.id,
            direction: 'in' as const,
            type: p.port?.type ?? 'bytes',
            param: true,
          })),
        // An internal output isn't a port: only the page's own nodes read it
        ...spec.outputs
          .filter(p => !p.internal)
          .map(p => ({ id: p.id, direction: 'out' as const, type: p.type })),
      ];
    }
  }
}

/** The output used by an engine request with no explicit port. */
export function firstOutputPort(node: BmUiNode | undefined): string | undefined {
  if (node?.kind === 'chain') return chainPorts(node.definition).outputs[0]?.port;
  if (node?.kind === 'op') return specOf(node.op)?.outputs[0]?.id;
  return undefined;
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

/** A node's flow of types: its op's typing (which ports run per item), and its outputs' types */
export interface NodeFlow {
  typing: Typing | null;
  outputs: Record<string, string>;
}

type FlowSheet = Pick<BmSheet, 'nodes' | 'edges'>;
const flowMemo = new WeakMap<
  readonly BmUiNode[],
  WeakMap<readonly Edge[], Map<string, NodeFlow>>
>();

function memoOf(sheet: FlowSheet): Map<string, NodeFlow> {
  let byEdges = flowMemo.get(sheet.nodes);
  if (!byEdges) {
    byEdges = new WeakMap();
    flowMemo.set(sheet.nodes, byEdges);
  }
  let m = byEdges.get(sheet.edges);
  if (!m) {
    m = new Map();
    byEdges.set(sheet.edges, m);
  }
  return m;
}

/**
 * The types a node's outputs give in this sheet: a list where its op runs per item (a list wired
 * into a single-value port), an output that follows an input (Split, Item at) or a parameter
 * (Query's Values), a bypassed pair's output its input's type. Memoised per sheet
 */
export function flowOf(sheet: FlowSheet, nodeId: string, seen = new Set<string>()): NodeFlow {
  const memo = memoOf(sheet);
  const known = memo.get(nodeId);
  if (known) return known;
  const node = sheet.nodes.find(n => n.id === nodeId);
  const fixed: NodeFlow = { typing: null, outputs: {} };
  if (!node || seen.has(nodeId)) return fixed;
  seen.add(nodeId);
  for (const p of portsOf(node)) if (p.direction === 'out') fixed.outputs[p.id] = p.type;
  // The Reroute: its output carries whatever feeds its input; with nothing on it, `any`
  if (node.kind === 'reroute') {
    const e = sheet.edges.find(x => x.to.node === nodeId && x.to.port === 'in');
    fixed.outputs.out = e ? outputTypeOf(sheet, e.from, seen) : 'any';
    memo.set(nodeId, fixed);
    return fixed;
  }
  // A Tree view on a list: each pin is an item, of the list's item type
  if (node.kind === 'monitor.tree') {
    const e = sheet.edges.find(x => x.to.node === nodeId && x.to.port === MONITOR_IN);
    const item = e ? itemOf(outputTypeOf(sheet, e.from, seen)) : null;
    if (item) for (const p of node.pins) fixed.outputs[p.id] = item;
  }
  if (node.kind !== 'op') {
    memo.set(nodeId, fixed);
    return fixed;
  }
  const spec = specOf(node.op);
  if (!spec) {
    memo.set(nodeId, fixed);
    return fixed;
  }
  const inputs: Record<string, string> = {};
  for (const e of sheet.edges) {
    if (e.to.node !== nodeId) continue;
    const carried = outputTypeOf(sheet, e.from, seen);
    // A wire's converter: its port gets the converted type
    const op = converterOpFor(
      carried,
      portsOf(node).find(p => p.id === e.to.port && p.direction === 'in')?.type
    );
    inputs[e.to.port] = op ? convertedType(carried, op) : carried;
  }
  const t = typing(spec, inputs, node.params);
  const flow: NodeFlow = { typing: t, outputs: t.ok ? { ...t.outputs } : fixed.outputs };
  // Bypassed: the pair's output is what its input gets, a list or not
  const pair = passingPair(node);
  if (pair && inputs[pair.from] !== undefined) flow.outputs[pair.to] = inputs[pair.from];
  memo.set(nodeId, flow);
  return flow;
}

/** The type an output port gives in this sheet (`flowOf`) */
export function outputTypeOf(sheet: FlowSheet, from: PortRef, seen?: Set<string>): string {
  return flowOf(sheet, from.node, seen).outputs[from.port] ?? 'bytes';
}

/** The ports a node runs per item on; empty when it doesn't */
export function liftedPorts(sheet: FlowSheet, nodeId: string): string[] {
  const t = flowOf(sheet, nodeId).typing;
  return t?.ok && t.lifted ? t.liftedPorts : [];
}

/**
 * The converter a wire needs now (converters.ts): Decode text for bytes into a `text`
 * port, Encode text for text into a `bytes` port (a list of either per item); null when the types
 * don't differ that way
 */
export function neededConverter(sheet: FlowSheet, edge: BmEdge): ConverterOp | null {
  const b = sheet.nodes.find(n => n.id === edge.to.node);
  if (!b || !sheet.nodes.some(n => n.id === edge.from.node)) return null;
  // A newer BinEye's converter: none this build runs
  if (edge.converter?.raw) return null;
  return converterOpFor(outputTypeOf(sheet, edge.from), portOf(b, edge.to.port)?.type);
}

/** A wire's converter with its parameters (the defaults under what it keeps), or null */
export function converterOf(sheet: FlowSheet, edge: BmEdge): ActiveConverter | null {
  const op = neededConverter(sheet, edge);
  return op ? activeConverter(edge, op) : null;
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
    return { kind: 'chainPerItem', port: inp.id };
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

/** The saved wire that needs a run per item at a single-value chain port. */
export function chainListInput(sheet: FlowSheet, node: BmUiNode): string | undefined {
  if (node.kind !== 'chain') return undefined;
  return portsOf(node).find(port => {
    if (!port.chainInput || isList(port.type)) return false;
    const e = edgeTo(sheet.edges, { node: node.id, port: port.id });
    return e && isList(outputTypeOf(sheet, e.from));
  })?.id;
}

/**
 * The first input of a node that has no value: a required input with no wire, or a wire from a
 * node that has none itself (a source without data: no file chosen, a link that's missing or
 * waits for approval; or a node missing an input). null when every input has a value. The engine
 * gives an unwired input an empty value, so "no input" (bitsmixer-nodes.md 4.4) is the sheet's
 * to tell.
 */
export function missingInput(
  sheet: BmSheet,
  nodeId: string,
  seen = new Set<string>(),
  hasValue: (source: string | null) => boolean = s => sourceValue(s) !== null
): string | null {
  if (seen.has(nodeId)) return null;
  seen.add(nodeId);
  const node = sheet.nodes.find(n => n.id === nodeId);
  if (!node) return null;
  if (node.kind === 'file' || node.kind === 'input' || node.kind === 'input.list')
    return hasValue(node.source) ? null : FILE_OUT;
  if (node.kind === 'input.number' || node.kind === 'chainInput') return null;
  if (node.kind === 'chainOutput') return null;
  // A Reroute has a value when its input does; with nothing on its input, what it
  // feeds waits, as for an unplugged input
  if (node.kind === 'reroute') {
    const e = edgeTo(sheet.edges, { node: nodeId, port: 'in' });
    if (!e) return 'in';
    return missingInput(sheet, e.from.node, seen, hasValue) !== null ? 'in' : null;
  }
  if (node.kind === 'opaque' || chainListInput(sheet, node)) return FILE_OUT;
  // The Check monitor's outputs always have a value: a row without one counts as not passed
  if (node.kind === 'monitor.check') return null;
  // Bypassed: only the input it passes on
  const pair = passingPair(node);
  const inputs =
    node.kind === 'monitor.hex' ||
    node.kind === 'monitor.text' ||
    node.kind === 'monitor.tree' ||
    node.kind === 'monitor.entropy'
      ? [MONITOR_IN]
      : node.kind === 'chain'
        ? chainPorts(node.definition)
            .inputs.filter(p => !p.default || edgeTo(sheet.edges, { node: nodeId, port: p.port }))
            .map(p => p.port)
        : pair
          ? [pair.from]
          : (specOf(node.op)?.inputs ?? []).filter(p => !p.optional).map(p => p.id);
  for (const port of inputs) {
    const edge = edgeTo(sheet.edges, { node: nodeId, port });
    if (!edge) return port;
    // From a bypassed node's other output (Query's count): no value, as an unwired input
    const fromPair = passingPair(sheet.nodes.find(n => n.id === edge.from.node));
    if (fromPair && edge.from.port !== fromPair.to) return port;
    // A newer BinEye's converter on the wire: this build doesn't run it
    if ((edge as BmEdge).converter?.raw) return port;
    if (missingInput(sheet, edge.from.node, seen, hasValue) !== null) return port;
    // A Tree monitor's pin with no value (not in this data, no data, a wrong kind, several
    // matches): its wire stays and gives what an unwired input gives
    const from = sheet.nodes.find(n => n.id === edge.from.node);
    if (from?.kind === 'monitor.tree' && !pinHasValue(from.id, edge.from.port)) return port;
  }
  return null;
}
