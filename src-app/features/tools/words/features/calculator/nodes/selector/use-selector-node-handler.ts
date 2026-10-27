import { useMemo } from 'react';
import { useTranslation } from '@i18n';
import { modelOf } from '../../node-types/models';
import { useNodeColors } from '../use-node-colors';
import type { KindNodeProps } from '../../node-types/types';

export function useSelectorNodeHandler({
  node,
  colorToken,
  titleKey,
}: Pick<KindNodeProps, 'node' | 'colorToken' | 'titleKey'>) {
  const { t } = useTranslation();
  const colors = useNodeColors(colorToken);
  // Any selector kind
  const connectionDefinitions = useMemo(() => modelOf(node)?.ports(node) ?? [], [node]);

  const title = t(titleKey);

  return {
    colors,
    title,
    connectionDefinitions,
  };
}
