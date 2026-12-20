/**
 * A calculator's nodes as a layout asks for them (domain/arrange.ts, domain/wire-paths.ts): the
 * sizes and the ports' heights of node-sizes.ts and port-heights.ts, which depend on the values
 */
import type { Edge } from '@shared/domain/edges';
import type { NodeDrawing } from '@shared/domain/wire-paths';
import { givenName } from '@shared/tools/words/domain/node-names';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { getNodeConnectionDefinitions } from './connection-helpers';
import { isKind } from '@shared/tools/words/node-types/models';
import { estimatedSizes, type SizedNode } from './node-sizes';
import type { NumberSheets } from './node-settings';
import { unnamedTitle } from '@shared/tools/words/node-titles';
import { isReferencedNumberNode } from '@shared/tools/words/node-types/number/model';
import { portHeights } from './port-heights';

/** The nodes of a sheet as its wires and values have them now; `drawn` is a size a window knows */
export function wordsDrawing(
  nodes: CalculatorNode[],
  edges: Edge[],
  numbers: NumberSheets,
  drawn: (node: CalculatorNode, bits: number) => readonly [number, number] | undefined = () =>
    undefined
): NodeDrawing<CalculatorNode> {
  const sizes = estimatedSizes(nodes, edges, numbers);
  const sizeOf = (node: CalculatorNode) => sizes.get(node.id) as SizedNode;
  return {
    size: node => {
      const { bits, width, height } = sizeOf(node);
      const known = drawn(node, bits);
      return known ? { width: known[0], height: known[1] } : { width, height };
    },
    ports: node =>
      getNodeConnectionDefinitions(node).map(({ id, type }) => ({
        id,
        direction: type === 'receiver' ? 'in' : 'out',
      })),
    portHeight: (node, height) => portHeights(node, height, sizeOf(node).bits),
    title: node =>
      givenName(node) ??
      unnamedTitle(
        node,
        isReferencedNumberNode(node) ? numbers.get(node.refId)?.displayName : undefined
      ),
    isView: node => node.type === 'monitor',
    hasTwins: node => !isKind(node, 'reroute'),
    angles: node => (isKind(node, 'reroute') ? node : null),
  };
}
