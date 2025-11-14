import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/blocks';
import { SheetSelectionChip } from '@/words/ui/sheet-selection-chip';
import {
  useCalculatorNumberLinkMenu,
  useCalculatorStore,
  useSheetsStoreNumberSheets,
} from '@/words/stores';

// Helper to find optimal position within viewport, avoiding overlaps
function findOptimalPosition(
  existingNodes: CalculatorNode[],
  viewportBounds: { left: number; top: number; right: number; bottom: number },
  nodeWidth = 200,
  nodeHeight = 100
): { x: number; y: number } {
  const margin = 20;
  const padding = 30;
  const gridSize = 40;

  const startX = viewportBounds.left + padding;
  const startY = viewportBounds.top + padding;
  const endX = viewportBounds.right - nodeWidth - padding;
  const endY = viewportBounds.bottom - nodeHeight - padding;

  for (let y = startY; y <= endY; y += gridSize) {
    for (let x = startX; x <= endX; x += gridSize) {
      let hasOverlap = false;

      for (const node of existingNodes) {
        const existingWidth = node.type === CalculatorNodeTypes.Number ? 220 : 200;
        const existingHeight = node.type === CalculatorNodeTypes.Number ? 120 : 100;

        if (
          x < node.x + existingWidth + margin &&
          x + nodeWidth + margin > node.x &&
          y < node.y + existingHeight + margin &&
          y + nodeHeight + margin > node.y
        ) {
          hasOverlap = true;
          break;
        }
      }

      if (!hasOverlap) {
        return { x, y };
      }
    }
  }

  return { x: startX, y: startY };
}

export function NumberLinkMenu() {
  const { t } = useTranslation();
  const sheets = useSheetsStoreNumberSheets();
  const addNode = useCalculatorStore(state => state.addNode);
  const zoom = useCalculatorStore(state => state.zoom);
  const pan = useCalculatorStore(state => state.pan);
  const nodes = useCalculatorStore(state => state.nodes);
  const { anchorEl, dropPosition, hideNumberLinkMenu } = useCalculatorNumberLinkMenu();
  const isOpened = Boolean(anchorEl);

  const handleLinkToNumberSheet = (sheetId: string, closeMenu: () => void) => () => {
    // Get container dimensions to calculate viewport
    const container = document.querySelector('[data-calculator-container="true"]');
    if (!container) return;

    const rect = container.getBoundingClientRect();

    // Calculate viewport bounds in canvas coordinates
    const viewportBounds = {
      left: (0 - pan.x) / zoom,
      top: (0 - pan.y) / zoom,
      right: (rect.width - pan.x) / zoom,
      bottom: (rect.height - pan.y) / zoom,
    };

    // Use drop position if available (from drag-drop), otherwise find optimal position (from click)
    const position = dropPosition ?? findOptimalPosition(nodes, viewportBounds, 200, 100);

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
