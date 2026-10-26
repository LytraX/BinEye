import { useTranslation } from 'react-i18next';
import { DefaultIntConverters } from '@shared/tools/words/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeMonitorType,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import { ContextMenu } from '@ui/menu';
import { useCalculatorMonitorMenu, useCalculatorStore } from '@/words/stores';
import { useCalculatorEngine } from '@/words/features/calculator/engine/engine-context';
import { getOptimalNodePosition, NEW_NODE_SIZES } from './utils';

export function MonitorMenu() {
  const { t } = useTranslation();
  const addNode = useCalculatorStore(state => state.addNode);
  const engine = useCalculatorEngine();
  const nodes = useCalculatorStore(state => state.nodes);
  const { anchorEl, dropPosition, hideMonitorMenu } = useCalculatorMonitorMenu();
  const isOpened = Boolean(anchorEl);

  const handleNewMonitor = (monitorType: CalculatorNodeMonitorType) => () => {
    // Use drop position if available (from drag-drop), otherwise find optimal position (from click)
    const position =
      dropPosition ??
      getOptimalNodePosition(
        engine,
        nodes,
        NEW_NODE_SIZES.monitor.width,
        NEW_NODE_SIZES.monitor.height
      );
    if (!position) return;

    // Create a new monitor node with input connection
    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Monitor,
      x: position.x,
      y: position.y,
      monitorType,
      converters: DefaultIntConverters,
      signed: true,
      connections: {
        input: null,
      },
    };
    addNode(newNode);
  };

  return (
    <ContextMenu anchorEl={anchorEl} open={isOpened} onClose={hideMonitorMenu}>
      <ContextMenu.Item
        label={t('tools.words.nodes.monitorNumber')}
        onAction={handleNewMonitor('number')}
      />
      <ContextMenu.Item
        label={t('tools.words.nodes.monitorColor')}
        onAction={handleNewMonitor('color')}
      />
      <ContextMenu.Item
        label={t('tools.words.nodes.monitorBits')}
        onAction={handleNewMonitor('bits')}
      />
    </ContextMenu>
  );
}
