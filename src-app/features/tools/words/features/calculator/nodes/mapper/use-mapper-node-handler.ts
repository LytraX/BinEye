import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { isBitsMapperNode, isColor32MapperNode } from '@domain/utils';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
import { NodeProps } from '../../types/nodes';
import { useNodeColors } from '../use-node-colors';

export function useMapperNodeHandler({ node }: Pick<NodeProps, 'node'>) {
  const { t } = useTranslation();
  const colors = useNodeColors(node);
  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const nodes = useCalculatorStore(state => state.nodes);
  const edges = useCalculatorStore(state => state.edges);
  const title = useMemo(() => {
    if (isBitsMapperNode(node)) {
      return t('tools.words.nodes.mapperBits');
    }

    if (isColor32MapperNode(node)) {
      return t('tools.words.nodes.mapperColor32');
    }

    return t('tools.words.nodes.mapper');
  }, [node, t]);

  return {
    colors,
    title,
    connectionDefinitions,
    nodes,
    edges,
  };
}
