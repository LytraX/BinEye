import { useTranslation } from 'react-i18next';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { ContextMenu } from '@ui/menu';
import { useClipboardRefusal } from '@ui/clipboard';
import { useCopyText } from '@ui/copy-feedback';
import {
  selectCalculatorSheet,
  useCalculatorNodeMoreMenu,
  useCalculatorStore,
  useDocumentStore,
} from '@/words/stores';
import { ConverterPicker } from '@/words/ui/num-converter-picker';
import { DefaultIntConverters } from '@shared/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { isKind } from '@shared/tools/words/node-types/models';
import { useIdentityItems } from '../base/identity-items';
import type { MoreMenuProps } from '@features/node-canvas/kinds/types';

/**
 * The more menu of the nodes without one of their own: Copy All Values (for kinds with `copyText`), a
 * Number monitor's formats, its name and id, Remove.
 */
export function MonitorNodeMoreMenu({ active, copyText }: MoreMenuProps) {
  const { t } = useTranslation();
  const clipboardRefused = useClipboardRefusal(state => state.text);
  const copy = useCopyText();
  const removeNode = useCalculatorStore(state => state.removeNode);
  const updateMonitorNodeConverters = useCalculatorStore(
    state => state.updateMonitorNodeConverters
  );
  const { anchorEl, place, node: menuNode, hideMoreMenu } = useCalculatorNodeMoreMenu();

  // Get the live node from the store to ensure reactivity
  const sheetId = useCalculatorStore(state => state.sheetId);
  const node = useDocumentStore(state =>
    menuNode
      ? (selectCalculatorSheet(state, sheetId)?.nodes.find(n => n.id === menuNode.id) as
          | CalculatorNode
          | undefined)
      : null
  );

  const { several, block, identity } = useIdentityItems(node ?? null, hideMoreMenu);
  const isOpened = Boolean(anchorEl) && active && node != null;

  const handleCopyValues = () => {
    if (copyText == null) return;
    copy(anchorEl, copyText);
  };

  const handleRemoveNode = () => {
    if (!node) return;
    removeNode(node.id);
  };

  const handleChangeConverters = (converters: string[]) => {
    if (!node) return;
    updateMonitorNodeConverters(node.id, converters);
  };

  const handleResetConverters = () => {
    if (!node) return;
    updateMonitorNodeConverters(node.id, DefaultIntConverters);
  };

  const handleClearConverters = () => {
    if (!node) return;
    updateMonitorNodeConverters(node.id, []);
  };

  // Formats are a Number monitor's
  const numberMonitor = isKind(node, 'monitor.number') ? node : null;

  return (
    <ContextMenu anchorEl={place} open={isOpened} onClose={hideMoreMenu}>
      {block}
      <ContextMenu.Item
        label={t('ui.copyAllValues')}
        show={copyText !== undefined}
        disabled={copyText === null || clipboardRefused}
        detail={clipboardRefused ? t('ui.clipboard.refused') : undefined}
        onAction={handleCopyValues}
      />
      <ContextMenu.Group show={numberMonitor !== null}>
        <ContextMenu.Divider />
        <ContextMenu.Surface
          title={t('tools.words.converters.many')}
          display="flex"
          flexWrap="wrap"
          gap={0.5}
        >
          <ConverterPicker
            inline
            itemsPerRow={8}
            maxWidth={300}
            value={numberMonitor ? (numberMonitor.converters ?? DefaultIntConverters) : []}
            onChange={handleChangeConverters}
            onReset={handleResetConverters}
            onClear={handleClearConverters}
          />
        </ContextMenu.Surface>
        <ContextMenu.Divider />
      </ContextMenu.Group>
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
