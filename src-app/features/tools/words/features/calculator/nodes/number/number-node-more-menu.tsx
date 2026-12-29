import { hintProps } from '@ui/controls/hint-tooltip';
import { useTranslation } from 'react-i18next';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { ContextMenu } from '@ui/menu';
import { useClipboardRefusal } from '@ui/clipboard';
import { useCopyFeedback } from '@ui/copy-feedback';
import { SheetSelectionChip } from '@/words/ui/sheet-selection-chip';
import { ConverterPicker } from '@/words/ui/num-converter-picker';
import {
  selectCalculatorSheet,
  useCalculatorNodeMoreMenu,
  useCalculatorStore,
  useDocumentStore,
  useNumberSheetList,
} from '@/words/stores';
import { DefaultIntConverters } from '@shared/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import {
  isReferencedNumberNode,
  isValueNumberNode,
} from '@shared/tools/words/node-types/number/model';
import { useIdentityItems } from '../base/identity-items';
import type { MoreMenuProps } from '@features/node-canvas/kinds/types';

export function NumberNodeMoreMenu({ active }: MoreMenuProps) {
  const { t } = useTranslation();
  const sheets = useNumberSheetList();
  const clipboardCopyNumberNode = useCalculatorStore(state => state.clipboardCopyNumberNode);
  const clipboardRefused = useClipboardRefusal(state => state.text);
  const feedback = useCopyFeedback();
  const linkNumberNodeToBitsSheet = useCalculatorStore(state => state.linkNumberNodeToBitsSheet);
  const unlinkNumberNode = useCalculatorStore(state => state.unlinkNumberNode);
  const removeNode = useCalculatorStore(state => state.removeNode);
  const updateNumberNodeConverters = useCalculatorStore(state => state.updateNumberNodeConverters);
  const { anchorEl, place, node: menuNode, hideMoreMenu } = useCalculatorNodeMoreMenu();

  // The live node from the store, so the formats picker follows each change (as the monitor's)
  const calculatorSheetId = useCalculatorStore(state => state.sheetId);
  const node = useDocumentStore(state =>
    menuNode
      ? ((selectCalculatorSheet(state, calculatorSheetId)?.nodes.find(n => n.id === menuNode.id) as
          | CalculatorNode
          | undefined) ?? menuNode)
      : null
  );
  const isReference = isReferencedNumberNode(node);
  // The node's formats, a Number's or a Number Link's own
  const numberNode = isValueNumberNode(node) || isReference ? node : null;
  const refId = isReference && node ? node.refId : null;
  const { several, block, identity } = useIdentityItems(node ?? null, hideMoreMenu);
  const isOpened = Boolean(anchorEl) && active;

  const handleCopyValue = () => {
    if (!node) return;
    void clipboardCopyNumberNode(node).then(status => {
      if (status) feedback(anchorEl, status);
    });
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

  const handleChangeConverters = (converters: string[]) => {
    if (!numberNode) return;
    updateNumberNodeConverters(numberNode.id, converters);
  };

  const handleResetConverters = () => {
    if (!numberNode) return;
    updateNumberNodeConverters(numberNode.id, DefaultIntConverters);
  };

  const handleClearConverters = () => {
    if (!numberNode) return;
    updateNumberNodeConverters(numberNode.id, []);
  };

  return (
    <ContextMenu anchorEl={place} open={isOpened} onClose={hideMoreMenu}>
      {block}
      <ContextMenu.Item
        label={t('ui.copyValue')}
        disabled={clipboardRefused}
        detail={clipboardRefused ? t('ui.clipboard.refused') : undefined}
        onAction={handleCopyValue}
      />
      <ContextMenu.Group show={numberNode !== null}>
        <ContextMenu.Divider />
        <ContextMenu.Surface
          {...hintProps({ help: t('tools.words.converters.many') })}
          display="flex"
          flexWrap="wrap"
          gap={0.5}
        >
          <ConverterPicker
            inline
            itemsPerRow={8}
            maxWidth={300}
            value={numberNode?.converters ?? []}
            onChange={handleChangeConverters}
            onReset={handleResetConverters}
            onClear={handleClearConverters}
          />
        </ContextMenu.Surface>
        {/* The link group, when shown, opens with its own divider */}
        <ContextMenu.Divider show={sheets.length === 0} />
      </ContextMenu.Group>
      <ContextMenu.Group show={sheets.length > 0}>
        <ContextMenu.Divider />
        <ContextMenu.Surface
          {...hintProps({ help: t('tools.words.nodes.linkNumber') })}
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
      {identity}
      <ContextMenu.Item
        label={t('ui.remove')}
        // The key deletes all that are selected
        keys={several ? undefined : shortcutKeys('selection.delete')}
        onAction={handleRemoveNode}
      />
    </ContextMenu>
  );
}
