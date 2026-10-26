import { useTranslation } from 'react-i18next';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { ContextMenu } from '@ui/menu';
import { SheetSelectionChip } from '@/words/ui/sheet-selection-chip';
import {
  useCalculatorNumberLinkMenu,
  useCalculatorStore,
  useSheetsStoreNumberSheets,
} from '@/words/stores';
import { useCalculatorEngine } from '@/words/features/calculator/engine/engine-context';
import { getOptimalNodePosition, NEW_NODE_SIZES } from './utils';

export function NumberLinkMenu() {
  const { t } = useTranslation();
  const sheets = useSheetsStoreNumberSheets();
  const addNode = useCalculatorStore(state => state.addNode);
  const engine = useCalculatorEngine();
  const nodes = useCalculatorStore(state => state.nodes);
  const { anchorEl, dropPosition, hideNumberLinkMenu } = useCalculatorNumberLinkMenu();
  const isOpened = Boolean(anchorEl);

  const handleLinkToNumberSheet = (sheetId: string, closeMenu: () => void) => () => {
    // Use drop position if available (from drag-drop), otherwise find optimal position (from click)
    const position =
      dropPosition ??
      getOptimalNodePosition(
        engine,
        nodes,
        NEW_NODE_SIZES.number.width,
        NEW_NODE_SIZES.number.height
      );
    if (!position) return;

    // Create a new number node linked to the selected sheet
    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Number,
      x: position.x,
      y: position.y,
      refId: sheetId,
      connections: {
        output: null,
      },
    };
    addNode(newNode);
    closeMenu();
  };

  return (
    <ContextMenu anchorEl={anchorEl} open={isOpened} onClose={hideNumberLinkMenu}>
      <ContextMenu.Surface
        title={t('tools.words.nodes.linkNumber')}
        display="flex"
        flexWrap="wrap"
        gap={0.5}
      >
        {({ closeMenu }) =>
          sheets.map(sheet => (
            <SheetSelectionChip
              key={`number-link-menu-${sheet.id}`}
              sheet={sheet}
              selected={false}
              onClick={handleLinkToNumberSheet(sheet.id, closeMenu)}
            />
          ))
        }
      </ContextMenu.Surface>
    </ContextMenu>
  );
}
