/**
 * What every node's more menu has: `block`, what it offers for the selection the node is in, comes
 * first, and `identity` near its end: *Select connected nodes* of a node alone, *Rename…* (a kind with
 * a name), *Copy ID* and *Documentation*
 */
import { useTranslation } from 'react-i18next';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { ContextMenu } from '@ui/menu';
import { useCopyIdItem } from '@features/node-canvas/nodes/copy-id-item';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { isNameable } from '@shared/tools/words/domain/node-names';
import { documentationItem } from '@features/node-canvas/nodes/documentation-item';
import { nodePage } from '../../node-types/node-page';
import { nodeAddress, renameNode } from '@/words/stores/node-name';
import { selectionItems } from './selection-actions';

/** Elements, as a menu gives its context to its own items only */
export function useIdentityItems(node: CalculatorNode | null, close: () => void) {
  const { t } = useTranslation();
  const id = node?.id ?? '';
  const copyId = useCopyIdItem(id, () => nodeAddress(id), close);
  if (!node) return { several: false, block: [], identity: [] };
  const { several, block, own } = selectionItems(id, close);
  const identity = [
    ...own,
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
  return { several, block, identity };
}
