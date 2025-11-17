import { useCallback } from 'react';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/blocks';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { parseConnectionRef } from '../../helpers/connection-helpers';
import { MapperNodeValue } from './types';

export function useBitsMapperHandler({
  node,
  nodes,
  value,
}: {
  node: CalculatorNode;
  nodes: CalculatorNode[];
  value: MapperNodeValue;
}) {
  const updateNumberNodeDataInt = useCalculatorStore(state => state.updateNumberNodeDataInt);
  const updateNumberNodeReference = useCalculatorStore(state => state.updateNumberNodeReference);

  // Handler for when mapper value changes (bit toggles)
  const handleBitsValueChange = useCallback(
    (newValue: bigint) => {
      // Find the source node from the mapper's input connection
      const inputConnection = node.connections['input-mapper'];
      if (!inputConnection || typeof inputConnection !== 'string') {
        return;
      }

      const parsed = parseConnectionRef(inputConnection);
      if (!parsed) {
        return;
      }

      // Find the source node
      const sourceNode = nodes.find(n => n.id === parsed.nodeId);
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
    [node, nodes, value, updateNumberNodeDataInt, updateNumberNodeReference]
  );

  return {
    handleBitsValueChange,
  };
}
