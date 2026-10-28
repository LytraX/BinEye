import { useCallback } from 'react';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { getCalculatorNodes, useCalculatorStore } from '@/words/stores/calculator-store';
import { Edge, sourceOf } from '../../graph/edges';
import { isKind } from '../../node-types/models';
import { MapperNodeValue } from './types';

export function useBitsMapperHandler({
  node,
  edges,
  value,
}: {
  node: CalculatorNode;
  edges: readonly Edge[];
  value: MapperNodeValue;
}) {
  const setNumberNodeValue = useCalculatorStore(state => state.setNumberNodeValue);

  // Handler for when mapper value changes (bit toggles)
  const handleBitsValueChange = useCallback(
    (newValue: bigint) => {
      // Find the source node from the mapper's input connection
      const source = sourceOf(edges, { node: node.id, port: 'input-mapper' });
      const sourceNode = source && getCalculatorNodes().find(n => n.id === source.node);
      if (!isKind(sourceNode, 'number')) {
        return;
      }

      // Update the source node's value: a Number Link writes its sheet (at the sheet's
      // resolution), a Number its own value at the mapper's width
      if (sourceNode.refId !== null) {
        setNumberNodeValue(sourceNode.id, newValue);
      } else if (value) {
        setNumberNodeValue(sourceNode.id, newValue, value.bits);
      }
    },
    [node, edges, value, setNumberNodeValue]
  );

  return {
    handleBitsValueChange,
  };
}
