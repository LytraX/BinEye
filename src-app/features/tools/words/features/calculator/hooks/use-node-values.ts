import { useMemo } from 'react';
import { BitIntResolution } from '@shared/domain/blocks';
import type { FloatFormatName } from '@utils/float/formats';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Edge, getNodeLoops, nodeEdges, topologicalOrder } from '@features/node-canvas/graph/edges';
import { isKind, modelOf } from '../node-types/models';
import { sourceEdges } from '../node-types/reroute/wires';
import type { NodeInputs, NumberReferences } from '../node-types/types';

/**
 * A computed value: a bit pattern, its width, and the sign it is read with. `signed` is set by the
 * producer (a Number node by its sign setting, other kinds by the rule in OPERATION.md
 * "Signedness"); it is never stored. See OPERATION.md.
 *
 * `float` is the format of a float result (FLOAT_OPERATION.md, "The format tag"): set by the float
 * operations on every float result, never stored, and absent on every other value. At 16 and 8
 * bits the width doesn't say which format a pattern is in; the tag does.
 */
export type ComputedValue = {
  value: bigint;
  bits: BitIntResolution;
  signed: boolean;
  float?: FloatFormatName;
} | null;

/**
 * Values of one node's ports, by port id. A connected receiver holds the value that arrives
 * (`null` when none does); a transmitter holds the value it sends. Unconnected receivers are
 * absent.
 */
export type PortValues = ReadonlyMap<string, ComputedValue>;

export interface ComputedNodeValues {
  /** Port values of every node, by node id */
  ports: Map<string, PortValues>;
  /** Bit resolution per Number node that has a value */
  bitResolutionMap: Map<string, BitIntResolution>;
}

/** The values a node sends from its transmitter ports; none for an unknown kind */
function computeOutputs(
  node: CalculatorNode,
  inputs: NodeInputs,
  sheets: NumberReferences
): [string, ComputedValue][] {
  return modelOf(node)?.compute(node, inputs, { references: sheets }) ?? [];
}

/**
 * Port values of every node, in one pass over the graph in topological order. Pure (no React):
 * used by the sheet, export and validity.
 *
 * An input's value is its wire's real source's, through Reroutes (`sourceEdges`): one fed by a
 * Reroute with nothing in it is unconnected.
 *
 * Nodes in a loop (only possible in documents made before loops were refused) carry no value on
 * any port.
 */
export function computeNodeValues(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  sheets: NumberReferences
): ComputedNodeValues {
  const nodeMap = new Map(nodes.map(node => [node.id, node]));
  const ports = new Map<string, PortValues>();
  const bitResolutionMap = new Map<string, BitIntResolution>();
  const loops = getNodeLoops(edges);
  const wires = sourceEdges(nodes, edges);

  for (const nodeId of topologicalOrder([...nodeMap.keys()], edges, loops)) {
    const node = nodeMap.get(nodeId) as CalculatorNode;
    const inLoop = loops.has(nodeId);
    const own = new Map<string, ComputedValue>();
    const sources = new Map<string, string>();

    for (const { from, to } of nodeEdges(wires, nodeId)) {
      if (to.node !== nodeId) continue;
      sources.set(to.port, from.node);
      own.set(to.port, inLoop ? null : (ports.get(from.node)?.get(from.port) ?? null));
    }

    const inputs: NodeInputs = {
      value: port => own.get(port) ?? null,
      source: port => nodeMap.get(sources.get(port) ?? ''),
    };
    for (const [port, value] of computeOutputs(node, inputs, sheets)) {
      own.set(port, inLoop ? null : value);
    }
    ports.set(nodeId, own);

    const output = own.get('output');
    if (isKind(node, 'number') && output) {
      bitResolutionMap.set(nodeId, output.bits);
    }
  }

  return { ports, bitResolutionMap };
}

/**
 * The value a node shows: what it sends (Number, Operation), what it receives (Bits mapper,
 * selectors, monitors), or the color a Color32 mapper composes from its inputs.
 */
export function getNodeValue(node: CalculatorNode, ports: PortValues | undefined): ComputedValue {
  return modelOf(node)?.value(node, ports) ?? null;
}

/** The second value a node's body shows (`NodeKindModel.detail`), `null` for most kinds */
export function getNodeDetail(node: CalculatorNode, ports: PortValues | undefined): ComputedValue {
  return modelOf(node)?.detail?.(node, ports) ?? null;
}

export function useNodeValues(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  sheets: NumberReferences
) {
  return useMemo(() => computeNodeValues(nodes, edges, sheets), [nodes, edges, sheets]);
}
