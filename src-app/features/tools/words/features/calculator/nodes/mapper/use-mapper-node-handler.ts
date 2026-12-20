import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useSheetSources } from '../../hooks/sheet-values';
import { modelOf } from '@shared/tools/words/node-types/models';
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
  // Each input's real source, through Reroutes. Edges only: the source nodes are read when an edit
  // happens, so a value change elsewhere doesn't re-render the mapper
  const sheetId = useCalculatorStore(state => state.sheetId);
  const edges = useSheetSources(sheetId);
  const title = t(titleKey);

  return {
    colors,
    title,
    connectionDefinitions,
    edges,
  };
}
