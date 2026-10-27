import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { SheetSelectionChip } from '@/words/ui/sheet-selection-chip';
import {
  useCalculatorNodeMoreMenu,
  useCalculatorStore,
  useSheetsStoreNumberSheets,
} from '@/words/stores';
import { isReferencedNumberNode } from '../../node-types/number/model';
import type { MoreMenuProps } from '../../node-types/types';

export function NumberNodeMoreMenu({ active }: MoreMenuProps) {
  const { t } = useTranslation();
  const sheets = useSheetsStoreNumberSheets();
  const clipboardCopyNumberNode = useCalculatorStore(state => state.clipboardCopyNumberNode);
  const linkNumberNodeToBitsSheet = useCalculatorStore(state => state.linkNumberNodeToBitsSheet);
  const unlinkNumberNode = useCalculatorStore(state => state.unlinkNumberNode);
  const removeNode = useCalculatorStore(state => state.removeNode);
  const { anchorEl, node, hideMoreMenu } = useCalculatorNodeMoreMenu();
  const isReference = isReferencedNumberNode(node);
  const refId = isReference && node ? node.refId : null;
  const isOpened = Boolean(anchorEl) && active;

  const handleCopyValue = () => {
    if (!node) return;
    void clipboardCopyNumberNode(node);
  };

  const handleRemoveNode = () => {
    if (!node) return;
    removeNode(node.id);
  };

  const handleLinkToNumberSheet = (sheetId: string, closeMenu: () => void) => () => {
    if (!node || (isReference && node.refId === sheetId)) return;
    linkNumberNodeToBitsSheet(node.id, sheetId);
    closeMenu();
  };

  const handleUnlinkNumber = () => {
    if (!node || !isReference) return;
    unlinkNumberNode(node.id);
  };

  return (
    <ContextMenu anchorEl={anchorEl} open={isOpened} onClose={hideMoreMenu}>
      <ContextMenu.Item label={t('ui.copyValue')} onAction={handleCopyValue} />
      <ContextMenu.Group show={sheets.length > 0}>
        <ContextMenu.Divider />
        <ContextMenu.Surface
          title={t('tools.words.nodes.linkNumber')}
          display="flex"
          flexWrap="wrap"
          gap={0.5}
        >
          {({ closeMenu }) =>
            sheets.map(sheet => (
              <SheetSelectionChip
                key={`number-node-more-menu-number-reference-${sheet.id}`}
                sheet={sheet}
                selected={sheet.id === refId}
                onClick={handleLinkToNumberSheet(sheet.id, closeMenu)}
              />
            ))
          }
        </ContextMenu.Surface>
        <ContextMenu.Divider />
      </ContextMenu.Group>
      <ContextMenu.Item
        label={t('tools.words.nodes.unlinkNumber')}
        show={isReference}
        onAction={handleUnlinkNumber}
      />
      <ContextMenu.Item label={t('ui.remove')} onAction={handleRemoveNode} />
    </ContextMenu>
  );
}
