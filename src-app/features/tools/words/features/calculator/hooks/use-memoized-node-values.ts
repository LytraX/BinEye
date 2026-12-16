import { useMemo } from 'react';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { Edge } from '@features/node-canvas/graph/edges';
import type { NumberReferences } from '../node-types/types';
import { computeNodeValues } from './use-node-values';

/** `computeNodeValues`, kept while its inputs are. Apart from it, so a program without React can run that */
export function useNodeValues(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  sheets: NumberReferences
) {
  return useMemo(() => computeNodeValues(nodes, edges, sheets), [nodes, edges, sheets]);
}
