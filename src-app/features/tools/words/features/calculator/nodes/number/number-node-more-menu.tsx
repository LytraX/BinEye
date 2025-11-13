import { useTranslation } from 'react-i18next';
import { isBitIntNumberNode, isReferencedNumberNode } from '@domain/utils';
import { ContextMenu } from '@ui/menu';
import { useCalculatorNodeMoreMenu, useCalculatorStore } from '@/words/stores';

export function NumberNodeMoreMenu() {
  const { t } = useTranslation();
  const clipboardCopyNumberNode = useCalculatorStore(state => state.clipboardCopyNumberNode);
  const removeNode = useCalculatorStore(state => state.removeNode);
  const { anchorEl, node, hideMoreMenu } = useCalculatorNodeMoreMenu();
  const isOpened = Boolean(anchorEl) && (isBitIntNumberNode(node) || isReferencedNumberNode(node));

  const handleCopyValue = () => {
    if (!node) return;
    void clipboardCopyNumberNode(node);
  };

  const handleRemoveNode = () => {
    if (!node) return;
    removeNode(node.id);
  };

  return (
    <ContextMenu anchorEl={anchorEl} open={isOpened} onClose={hideMoreMenu}>
      <ContextMenu.Item label={t('ui.copyValue')} onAction={handleCopyValue} />
      <ContextMenu.Item label={t('ui.remove')} onAction={handleRemoveNode} />
    </ContextMenu>
  );
}
