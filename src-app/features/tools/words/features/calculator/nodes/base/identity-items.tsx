/** *Select connected nodes*, *Rename…* (a kind with a name), *Copy ID* and *Documentation* */
import { useTranslation } from 'react-i18next';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { ContextMenu } from '@ui/menu';
import { useCopyIdItem } from '@features/node-canvas/nodes/copy-id-item';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { isNameable } from '@shared/tools/words/domain/node-names';
import { documentationItem } from '@features/node-canvas/nodes/documentation-item';
import { nodePage } from '../../node-types/node-page';
import { nodeAddress, renameNode } from '@/words/stores/node-name';
import { connectedItem } from './selection-actions';

/** Elements, as a menu gives its context to its own items only */
export function useIdentityItems(node: CalculatorNode | null, close: () => void) {
  const { t } = useTranslation();
  const id = node?.id ?? '';
  const copyId = useCopyIdItem(id, () => nodeAddress(id), close);
  if (!node) return [];
  return [
    connectedItem(id, close),
    <ContextMenu.Item
      key="rename"
      label={t('ui.names.rename')}
      keys={shortcutKeys('node.rename')}
      show={isNameable(node)}
      onAction={() => {
        close();
        renameNode(id);
      }}
    />,
    copyId,
    documentationItem(nodePage(node), close),
  ];
}
