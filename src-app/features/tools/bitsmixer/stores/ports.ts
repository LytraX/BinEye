/**
 * The ports of BitsMixer's nodes and which may connect (the tool's validity; the node canvas only
 * draws and hit-tests). An op's ports come from its spec: its inputs, its outputs, and a receiver
 * for each parameter that has a `port` (bitsmixer-nodes.md 3.2).
 */
import { PortRef, edgeTo, wouldCreateLoop } from '@features/node-canvas/graph/edges';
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
  const inputs =
    node.kind === 'monitor.hex' || node.kind === 'monitor.text' || node.kind === 'monitor.tree'
      ? [MONITOR_IN]
      : (specOf(node.op)?.inputs ?? []).filter(p => !p.optional).map(p => p.id);
  for (const port of inputs) {
    const edge = edgeTo(sheet.edges, { node: nodeId, port });
    if (!edge) return port;
    if (missingInput(sheet, edge.from.node, seen, hasValue) !== null) return port;
    // A Tree monitor's pin with no value (not in this data, no data, a wrong kind, several
    // matches): its wire stays and gives what an unwired input gives (task 120)
    const from = sheet.nodes.find(n => n.id === edge.from.node);
    if (from?.kind === 'monitor.tree' && !pinHasValue(from.id, edge.from.port)) return port;
  }
  return null;
}
