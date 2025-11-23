import { useTranslation } from 'react-i18next';
import {
  CalculatorNode,
  CalculatorNodeSelectorType,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import { ContextMenu } from '@ui/menu';
import { useCalculatorSelectorMenu, useCalculatorStore } from '@/words/stores';
import { getOptimalNodePosition } from './utils';

export function SelectorMenu() {
  const { t } = useTranslation();
  const addNode = useCalculatorStore(state => state.addNode);
  const zoom = useCalculatorStore(state => state.zoom);
  const pan = useCalculatorStore(state => state.pan);
  const nodes = useCalculatorStore(state => state.nodes);
  const { anchorEl, dropPosition, hideSelectorMenu } = useCalculatorSelectorMenu();
  const isOpened = Boolean(anchorEl);

  const handleNewSelector = (selectorType: CalculatorNodeSelectorType) => () => {
    // Use drop position if available (from drag-drop), otherwise find optimal position (from click)
    const position = dropPosition ?? getOptimalNodePosition(200, 100, nodes, pan, zoom);
    if (!position) return;

    // Create a new selector node with input connection
    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Selector,
      x: position.x,
      y: position.y,
      selectorType,
      connections: {
        input: null,
      },
    };
    addNode(newNode);
  };

  return (
    <ContextMenu anchorEl={anchorEl} open={isOpened} onClose={hideSelectorMenu}>
      <ContextMenu.Item
        label={t('tools.words.nodes.selectorIntegerWords')}
        onAction={handleNewSelector('integer-words')}
      />
      <ContextMenu.Item
        label={t('tools.words.nodes.selectorColorRGBA')}
        onAction={handleNewSelector('color-rgba')}
      />
      {/* TODO: Add bit range selector */}
      {/* <ContextMenu.Item
        label={t('tools.words.nodes.selectorBitRange')}
        onAction={handleNewSelector('bit-range')}
      /> */}
    </ContextMenu>
  );
}
