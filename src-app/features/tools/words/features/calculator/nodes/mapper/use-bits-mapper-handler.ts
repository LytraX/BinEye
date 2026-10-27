import { useCallback } from 'react';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { Edge, sourceOf } from '../../graph/edges';
import { MapperNodeValue } from './types';

export function useBitsMapperHandler({
  node,
  nodes,
  edges,
  value,
}: {
  node: CalculatorNode;
  nodes: CalculatorNode[];
  edges: readonly Edge[];
  value: MapperNodeValue;
}) {
  const updateNumberNodeDataInt = useCalculatorStore(state => state.updateNumberNodeDataInt);
  const updateNumberNodeReference = useCalculatorStore(state => state.updateNumberNodeReference);

  // Handler for when mapper value changes (bit toggles)
  const handleBitsValueChange = useCallback(
    (newValue: bigint) => {
      // Find the source node from the mapper's input connection
      const source = sourceOf(edges, { node: node.id, port: 'input-mapper' });
      const sourceNode = source && nodes.find(n => n.id === source.node);
      if (!sourceNode || sourceNode.type !== CalculatorNodeTypes.Number) {
        return;
      }

      // Update the source node's value
      if (sourceNode.refId) {
        // If it's a referenced node, update the reference
        updateNumberNodeReference(sourceNode.id, { int: newValue });
      } else {
        // If it's a direct value node, update the data
        if (value) {
          updateNumberNodeDataInt(sourceNode.id, newValue, value.bits);
        }
      }
    },
    [node, nodes, edges, value, updateNumberNodeDataInt, updateNumberNodeReference]
  );

  return {
    handleBitsValueChange,
  };
}
