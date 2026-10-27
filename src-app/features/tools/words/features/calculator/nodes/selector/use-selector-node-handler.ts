import { useMemo } from 'react';
import { useTranslation } from '@i18n';
import { CalculatorNodeSelectorTypes } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
import { useNodeColors } from '../use-node-colors';
import { NodeProps } from '../../types/nodes';

export function useSelectorNodeHandler({ node }: Pick<NodeProps, 'node'>) {
  const { t } = useTranslation('tools.words');
  const colors = useNodeColors(node);
  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const nodes = useCalculatorStore(state => state.nodes);

  const title = useMemo(() => {
    if (node.type !== 'selector') {
      return t('nodes.selector');
    }

    switch (node.selectorType) {
      case CalculatorNodeSelectorTypes.IntegerWords:
        return t('nodes.selectorIntegerWords');
      case CalculatorNodeSelectorTypes.ColorRGBA:
        return t('nodes.selectorColorRGBA');
      case CalculatorNodeSelectorTypes.BitRange:
        return t('nodes.selectorBitRange');
      default:
        return t('nodes.selector');
    }
  }, [node, t]);

  return {
    colors,
    title,
    connectionDefinitions,
    nodes,
  };
}
