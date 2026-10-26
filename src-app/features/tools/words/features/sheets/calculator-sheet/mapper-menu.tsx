import { useTranslation } from 'react-i18next';
import {
  CalculatorNode,
  CalculatorNodeMapperType,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import { ContextMenu } from '@ui/menu';
import { useCalculatorMapperMenu, useCalculatorStore } from '@/words/stores';
import { useCalculatorEngine } from '@/words/features/calculator/engine/engine-context';
import { getOptimalNodePosition, NEW_NODE_SIZES } from './utils';

export function MapperMenu() {
  const { t } = useTranslation();
  const addNode = useCalculatorStore(state => state.addNode);
  const engine = useCalculatorEngine();
  const nodes = useCalculatorStore(state => state.nodes);
  const { anchorEl, dropPosition, hideMapperMenu } = useCalculatorMapperMenu();
  const isOpened = Boolean(anchorEl);

  const handleNewMapper = (mapType: CalculatorNodeMapperType) => () => {
    // Use drop position if available (from drag-drop), otherwise find optimal position (from click)
    const position =
      dropPosition ??
      getOptimalNodePosition(
        engine,
        nodes,
        NEW_NODE_SIZES.mapper.width,
        NEW_NODE_SIZES.mapper.height
      );
    if (!position) return;

    // Create a new mapper node linked to the selected sheet
    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Mapper,
      x: position.x,
      y: position.y,
      mapType,
      connections: {},
    };
    addNode(newNode);
  };

  return (
    <ContextMenu anchorEl={anchorEl} open={isOpened} onClose={hideMapperMenu}>
      <ContextMenu.Item
        label={t('tools.words.nodes.mapperBits')}
        onAction={handleNewMapper('bits')}
      />
      <ContextMenu.Item
        label={t('tools.words.nodes.mapperColor32')}
        onAction={handleNewMapper('color32')}
      />
    </ContextMenu>
  );
}
