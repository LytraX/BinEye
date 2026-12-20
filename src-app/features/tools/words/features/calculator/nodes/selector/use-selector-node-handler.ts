import { useMemo } from 'react';
import { useTranslation } from '@i18n';
import { isKind, modelOf } from '@shared/tools/words/node-types/models';
import { integerWordsPorts } from '@shared/tools/words/node-types/selector-integer-words/model';
import { useNodeColors } from '../use-node-colors';
import type { KindNodeProps } from '../../node-types/types';

export function useSelectorNodeHandler({
  node,
  colorToken,
  titleKey,
  inputBits,
}: Pick<KindNodeProps, 'node' | 'colorToken' | 'titleKey'> & {
  /** The input's width, when it has a value */
  inputBits: number | undefined;
}) {
  const { t } = useTranslation();
  const colors = useNodeColors(colorToken);
  // Any selector kind. Integer Words tooltips name the input's halves, so its ports follow the
  // input's width (only its width: a new value of the same width keeps them)
  const wordsInputBits = isKind(node, 'selector.integer-words') ? inputBits : undefined;
  const connectionDefinitions = useMemo(
    () =>
      isKind(node, 'selector.integer-words')
        ? integerWordsPorts(node, wordsInputBits)
        : (modelOf(node)?.ports(node) ?? []),
    [node, wordsInputBits]
  );

  const title = t(titleKey);

  return {
    colors,
    title,
    connectionDefinitions,
  };
}
