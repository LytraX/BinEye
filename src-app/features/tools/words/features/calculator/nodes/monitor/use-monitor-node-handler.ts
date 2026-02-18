import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { isColorMonitorNode, isNumberMonitorNode } from '@domain/utils';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';

export function useMonitorNodeHandler(node: CalculatorNode) {
  const { t } = useTranslation();

  const title = useMemo(() => {
    if (isNumberMonitorNode(node)) {
      return t('tools.words.nodes.monitorNumber');
    }

    if (isColorMonitorNode(node)) {
      return t('tools.words.nodes.monitorColor');
    }

    return t('tools.words.nodes.monitor');
  }, [node, t]);

  return { title };
}
