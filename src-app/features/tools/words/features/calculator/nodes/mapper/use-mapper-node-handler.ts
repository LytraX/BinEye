import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { modelOf } from '../../node-types/models';
import type { KindNodeProps } from '../../node-types/types';
import { useNodeColors } from '../use-node-colors';

export function useMapperNodeHandler({
  node,
  colorToken,
  titleKey,
}: Pick<KindNodeProps, 'node' | 'colorToken' | 'titleKey'>) {
  const { t } = useTranslation();
  const colors = useNodeColors(colorToken);
  // Bits or Color32 mapper
  const connectionDefinitions = useMemo(() => modelOf(node)?.ports(node) ?? [], [node]);
  const nodes = useCalculatorStore(state => state.nodes);
  const edges = useCalculatorStore(state => state.edges);
  const title = t(titleKey);

  return {
    colors,
    title,
    connectionDefinitions,
    nodes,
    edges,
  };
}
