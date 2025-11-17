import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { isBitsMapperNode, isColor32MapperNode } from '@domain/utils';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
import { NodeProps } from '../../types/nodes';
import { useNodeColors } from '../use-node-colors';

export function useMapperNodeHandler({
  node,
  hoveredPointId,
}: Pick<NodeProps, 'node' | 'hoveredPointId'>) {
  const { t } = useTranslation();
  const colors = useNodeColors(node);
  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const nodes = useCalculatorStore(state => state.nodes);
  const title = useMemo(() => {
    if (isBitsMapperNode(node)) {
      return t('tools.words.nodes.mapperBits');
    }

    if (isColor32MapperNode(node)) {
      return t('tools.words.nodes.mapperColor32');
    }

    return t('tools.words.nodes.mapper');
  }, [node, t]);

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
    title,
    connectionDefinitions,
    nodes,
    activePointId,
  };
}
