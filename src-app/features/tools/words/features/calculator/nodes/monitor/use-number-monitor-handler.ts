import { useCallback } from 'react';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores';

export function useNumberMonitorHandler(node: CalculatorNode) {
  const updateMonitorNodeSigned = useCalculatorStore(state => state.updateMonitorNodeSigned);

  const handleSignChange = useCallback(
    (signed: boolean) => {
      updateMonitorNodeSigned(node.id, signed);
    },
    [node.id, updateMonitorNodeSigned]
  );

  return {
    handleSignChange,
  };
}
