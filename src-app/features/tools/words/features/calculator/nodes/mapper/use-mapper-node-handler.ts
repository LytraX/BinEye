import { useMemo } from 'react';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
import { NodeProps } from '../../types/nodes';
import { useNodeColors } from '../use-node-colors';

export function useMapperNodeHandler({
  node,
  hoveredPointId,
}: Pick<NodeProps, 'node' | 'hoveredPointId'>) {
  const colors = useNodeColors(node);
  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const nodes = useCalculatorStore(state => state.nodes);

  // Get the active point ID from connection state
  // hoveredPointId is in format "nodeId::pointId", so we need to extract just the pointId
  const activePointId = hoveredPointId
    ? (() => {
        const parts = hoveredPointId.split('::');
        if (parts.length === 2 && parts[0] === node.id) {
          const pointId = parts[1];
          return node.connections && node.connections[pointId] ? pointId : null;
        }

        return null;
      })()
    : null;

  return {
    colors,
    connectionDefinitions,
    nodes,
    activePointId,
  };
}
