/**
 * The ports of BitsMixer's nodes and which may connect (the tool's validity; the node canvas only
 * draws and hit-tests). An op's ports come from its spec: its inputs, its outputs, and a receiver
 * for each parameter that has a `port` (bitsmixer-nodes.md 3.2).
 */
import { PortRef, edgeTo, portKey, wouldCreateLoop } from '@features/node-canvas/graph/edges';
import { passingPair } from './bypass';
import { specOf } from '@/bitsmixer/engine/ops';
import { portTakes } from '@shared/bitsmixer/op-spec';
import { sourceValue } from './source-store';
import { useEngineStore } from './engine-store';
import { pinNodeId } from './pin-drafts';
import { BmSheet, BmUiNode, FILE_OUT, MONITOR_IN } from './types';

export interface BmPort {
  id: string;
  direction: 'in' | 'out';
  /** The value type (`bytes`, `text`, ...); `any` for a monitor's input */
  type: string;
  /** A parameter's port: hollow until wired, anchored to the parameter's row */
  param?: boolean;
  /** Other types an input takes as they are (its spec's `accepts`), besides `portTakes` */
  accepts?: readonly string[];
}

export function portsOf(node: BmUiNode): BmPort[] {
  switch (node.kind) {
    case 'file':
    case 'input':
      return [{ id: FILE_OUT, direction: 'out', type: 'bytes' }];
    case 'opaque':
      return [];
    case 'monitor.hex':
    case 'monitor.text':
      return [{ id: MONITOR_IN, direction: 'in', type: 'any' }];
    case 'monitor.tree':
      // A record in; each pin a port out, by the pin's id (task 120)
      return [
        { id: MONITOR_IN, direction: 'in', type: 'record' },
        ...node.pins.map(p => ({ id: p.id, direction: 'out' as const, type: p.type })),
      ];
    case 'op': {
      const spec = specOf(node.op);
      if (!spec) return [];
      return [
        ...spec.inputs.map(p => ({
          id: p.id,
          direction: 'in' as const,
          type: p.type,
          ...(p.accepts ? { accepts: p.accepts } : {}),
        })),
        ...spec.params
          .filter(p => p.port)
          .map(p => ({
            id: p.id,
            direction: 'in' as const,
            type: p.port?.type ?? 'bytes',
            param: true,
          })),
        ...spec.outputs.map(p => ({ id: p.id, direction: 'out' as const, type: p.type })),
      ];
    }
  }
}

export function portOf(node: BmUiNode, portId: string): BmPort | undefined {
  return portsOf(node).find(p => p.id === portId);
}

/** Whether an input takes a value of `type` as it is: any for a monitor, `portTakes`, `accepts` */
export function inputTakes(inp: BmPort, type: string): boolean {
  return inp.type === 'any' || portTakes(inp.type, type) || !!inp.accepts?.includes(type);
}

/**
 * A wire whose text goes in as its UTF-8 bytes: a `text` output into a `bytes` input. The wire
 * shows a `UTF-8` chip, so the choice isn't hidden.
 */
export function isUtf8Wire(sheet: Pick<BmSheet, 'nodes'>, from: PortRef, to: PortRef): boolean {
  const a = sheet.nodes.find(n => n.id === from.node);
  const b = sheet.nodes.find(n => n.id === to.node);
  if (!a || !b) return false;
  return portOf(a, from.port)?.type === 'text' && portOf(b, to.port)?.type === 'bytes';
}

/**
 * Whether a wire from an output to an input may be made: the input takes the output's type
 * (`inputTakes`), and it closes no loop. An input that has a wire already is replaced (the
 * canvas's rule).
 */
export function canConnect(sheet: BmSheet, from: PortRef, to: PortRef): boolean {
  if (from.node === to.node) return false;
  const a = sheet.nodes.find(n => n.id === from.node);
  const b = sheet.nodes.find(n => n.id === to.node);
  if (!a || !b) return false;
  const out = portOf(a, from.port);
  const inp = portOf(b, to.port);
  if (!out || !inp || out.direction !== 'out' || inp.direction !== 'in') return false;
  if (!inputTakes(inp, out.type)) return false;
  // The edge the new one replaces doesn't count for the loop check
  const existing = edgeTo(sheet.edges, to);
  const edges = existing ? sheet.edges.filter(e => e !== existing) : sheet.edges;
  return !wouldCreateLoop(edges, from, to);
}

/**
 * Why a wire from `from` can't go into `to`, for the port's hint while the wire is dragged over it
 * (task 120 fix 1), or null when it can:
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
  | { kind: 'types'; takes: string[]; carries: string }
  | { kind: 'loop' };

export function dropRefusal(sheet: BmSheet, from: PortRef, to: PortRef): DropRefusal | null {
  if (canConnect(sheet, from, to)) return null;
  const a = sheet.nodes.find(n => n.id === from.node);
  const b = sheet.nodes.find(n => n.id === to.node);
  const out = a && portOf(a, from.port);
  const inp = b && portOf(b, to.port);
  if (!a || !b || !out || !inp || out.direction !== 'out' || inp.direction !== 'in') return null;
  if (from.node === to.node) return { kind: 'loop' };
  if (!inputTakes(inp, out.type)) {
    if (b.kind === 'monitor.tree') {
      return out.type === 'bytes' || out.type === 'text'
        ? { kind: 'parseJson' }
        : { kind: 'tree', carries: out.type };
    }
    if (inp.type === 'text' && out.type === 'bytes') return { kind: 'decode' };
    const takes = [inp.type, ...(inp.type === 'bytes' ? ['text'] : []), ...(inp.accepts ?? [])];
    return { kind: 'types', takes: [...new Set(takes)], carries: out.type };
  }
  return { kind: 'loop' };
}

/** The port a `portKey` names, among the sheet's inputs (keys aren't parsed back) */
export function inputByKey(sheet: Pick<BmSheet, 'nodes'>, key: string): PortRef | null {
  for (const n of sheet.nodes) {
    for (const p of portsOf(n)) {
      if (p.direction === 'in' && portKey({ node: n.id, port: p.id }) === key) {
        return { node: n.id, port: p.id };
      }
    }
  }
  return null;
}

/**
 * What's wired into an input or a parameter's port (task 120 fix 2): the engine node whose result
 * is the wire's value (a Tree monitor's pin: its hidden op, `pinNodeId`; any other node: its own),
 * the type the wire carries, and the pin when it's one. null when nothing is wired. Every node
 * that shows what's wired into it reads the result by `resultId`, never by the source node's id.
 */
export interface WiredSource {
  resultId: string;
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
  const type = (from && portOf(from, edge.from.port)?.type) ?? 'bytes';
  if (from?.kind === 'monitor.tree') {
    return {
      resultId: pinNodeId(from.id, edge.from.port),
      type,
      pin: { tree: from.id, pin: edge.from.port },
    };
  }
  return { resultId: edge.from.node, type, pin: null };
}

/** A pin's hidden op answered with a value (its strip, engine/runtime.ts) */
export function pinHasValue(tree: string, pin: string): boolean {
  const r = useEngineStore.getState().results[pinNodeId(tree, pin)];
  return !!r && !r.error;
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
  if (node.kind === 'file' || node.kind === 'input') return hasValue(node.source) ? null : FILE_OUT;
  if (node.kind === 'opaque') return FILE_OUT;
  // Bypassed (task 122): only the input it passes on
  const pair = passingPair(node);
  const inputs =
    node.kind === 'monitor.hex' || node.kind === 'monitor.text' || node.kind === 'monitor.tree'
      ? [MONITOR_IN]
      : pair
        ? [pair.from]
        : (specOf(node.op)?.inputs ?? []).filter(p => !p.optional).map(p => p.id);
  for (const port of inputs) {
    const edge = edgeTo(sheet.edges, { node: nodeId, port });
    if (!edge) return port;
    // From a bypassed node's other output (Query's count): no value, as an unwired input
    const fromPair = passingPair(sheet.nodes.find(n => n.id === edge.from.node));
    if (fromPair && edge.from.port !== fromPair.to) return port;
    if (missingInput(sheet, edge.from.node, seen, hasValue) !== null) return port;
    // A Tree monitor's pin with no value (not in this data, no data, a wrong kind, several
    // matches): its wire stays and gives what an unwired input gives (task 120)
    const from = sheet.nodes.find(n => n.id === edge.from.node);
    if (from?.kind === 'monitor.tree' && !pinHasValue(from.id, edge.from.port)) return port;
  }
  return null;
}
