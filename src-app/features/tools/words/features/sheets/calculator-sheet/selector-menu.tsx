import { nanoid } from 'nanoid';
import { useTranslation } from 'react-i18next';
import {
  CalculatorNode,
  CalculatorNodeSelectorType,
  CalculatorNodeSelectorTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import { ContextMenu } from '@ui/menu';
import { useCalculatorSelectorMenu, useCalculatorStore } from '@/words/stores';
import { useCalculatorEngine } from '@/words/features/calculator/engine/engine-context';
import { getOptimalNodePosition, NEW_NODE_SIZES } from './utils';

export function SelectorMenu() {
  const { t } = useTranslation();
  const addNode = useCalculatorStore(state => state.addNode);
  const engine = useCalculatorEngine();
  const nodes = useCalculatorStore(state => state.nodes);
  const { anchorEl, dropPosition, hideSelectorMenu } = useCalculatorSelectorMenu();
  const isOpened = Boolean(anchorEl);

  const handleNewSelector = (selectorType: CalculatorNodeSelectorType) => () => {
    // Use drop position if available (from drag-drop), otherwise find optimal position (from click)
    const position =
      dropPosition ??
      getOptimalNodePosition(
        engine,
        nodes,
        NEW_NODE_SIZES.selector.width,
        NEW_NODE_SIZES.selector.height
      );
    if (!position) return;

    // Create a new selector node; an Integer Words selector starts with no words selected
    const newNode: CalculatorNode = {
      id: nanoid(),
      type: CalculatorNodeTypes.Selector,
      x: position.x,
      y: position.y,
      selectorType,
      ...(selectorType === CalculatorNodeSelectorTypes.IntegerWords && { selections: [] }),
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
