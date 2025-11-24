import { useTranslation } from 'react-i18next';
import { isMonitorNode, isNumberMonitorNode } from '@domain/utils';
import { ContextMenu } from '@ui/menu';
import { useCalculatorNodeMoreMenu, useCalculatorStore } from '@/words/stores';
import { ConverterPicker } from '@/words/ui/num-converter-picker';
import { DefaultIntConverters } from '@shared/tools/words/domain/blocks';

export function MonitorNodeMoreMenu() {
  const { t } = useTranslation();
  // const clipboardCopyNumberNode = useCalculatorStore(state => state.clipboardCopyNumberNode);
  const removeNode = useCalculatorStore(state => state.removeNode);
  const updateMonitorNodeConverters = useCalculatorStore(
    state => state.updateMonitorNodeConverters
  );
  const { anchorEl, node: menuNode, hideMoreMenu } = useCalculatorNodeMoreMenu();

  // Get the live node from the store to ensure reactivity
  const node = useCalculatorStore(state =>
    menuNode ? state.nodes.find(n => n.id === menuNode.id) : null
  );

  const isOpened = Boolean(anchorEl) && isMonitorNode(node);

  const handleCopyValues = () => {
    if (!node) return;
    // TODO: Implement clipboard copy all
    // void clipboardCopyNumberNode(node);
  };

  const handleRemoveNode = () => {
    if (!node) return;
    removeNode(node.id);
  };

  const handleChangeConverters = (converters: string[]) => {
    if (!node || !isMonitorNode(node)) return;
    updateMonitorNodeConverters(node.id, converters);
  };

  const handleResetConverters = () => {
    if (!node || !isMonitorNode(node)) return;
    updateMonitorNodeConverters(node.id, DefaultIntConverters);
  };

  const handleClearConverters = () => {
    if (!node || !isMonitorNode(node)) return;
    updateMonitorNodeConverters(node.id, []);
  };

  // Ensure we have a valid monitor node for the menu content
  const monitorNode = isMonitorNode(node) ? node : null;
  const isNumberMonitor = isNumberMonitorNode(monitorNode);

  return (
    <ContextMenu anchorEl={anchorEl} open={isOpened} onClose={hideMoreMenu}>
      <ContextMenu.Item label={t('ui.copyAllValues')} onAction={handleCopyValues} />
      <ContextMenu.Group show={isNumberMonitor}>
        <ContextMenu.Divider />
        <ContextMenu.Surface
          title={t('tools.words.converters.many')}
          display="flex"
          flexWrap="wrap"
          gap={0.5}
        >
          <ConverterPicker
            inline
            value={
              isNumberMonitor
                ? (monitorNode?.converters ?? DefaultIntConverters)
                : DefaultIntConverters
            }
            onChange={handleChangeConverters}
            onReset={handleResetConverters}
            onClear={handleClearConverters}
          />
        </ContextMenu.Surface>
        <ContextMenu.Divider />
      </ContextMenu.Group>
      <ContextMenu.Item label={t('ui.remove')} onAction={handleRemoveNode} />
    </ContextMenu>
  );
}
