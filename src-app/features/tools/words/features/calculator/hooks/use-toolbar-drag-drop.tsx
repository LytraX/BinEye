import { useCallback, useState } from 'react';
import type { DragStartEvent, DragEndEvent } from '@dnd-kit/core';
import { Point } from '@shared/tools/words/domain/sheet';
import { themeColor } from '@shared/theme/theme';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { useTranslation } from '@i18n';
import { createMenuAnchor } from '../helpers/dnd-menu-anchor-helper';
import { paletteButton } from '../node-types/palette';
import { nodeAccentColor } from '../node-types/registry';

interface UseToolbarDragDropParams {
  containerRef: React.RefObject<HTMLDivElement | null>;
  screenToWorld: (clientX: number, clientY: number) => Point;
  addNode: (node: CalculatorNode) => void;
  showPaletteMenu: (button: string, anchor: HTMLElement, position: Point) => void;
}

/** What a toolbar button carries while it is dragged (see DraggableButton) */
interface DragData {
  buttonId: string;
}

export function useToolbarDragDrop({
  containerRef,
  screenToWorld,
  addNode,
  showPaletteMenu,
}: UseToolbarDragDropParams) {
  const { t } = useTranslation();
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [activeDragData, setActiveDragData] = useState<DragData | null>(null);

  // Handle drag start from toolbar buttons
  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragId(event.active.id as string);
    const dragData = event.active.data.current as DragData;
    setActiveDragData(dragData);
  }, []);

  // Handle drag end from toolbar buttons
  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, delta } = event;

      // The toolbar button that was dragged
      const button = paletteButton((active.data.current as DragData).buttonId);

      // Calculate drop position in canvas coordinates
      if (!containerRef.current || !button) {
        setActiveDragId(null);
        setActiveDragData(null);
        return;
      }

      const rect = containerRef.current.getBoundingClientRect();

      // Get initial position from activator event with proper type guards
      let clientX: number;
      let clientY: number;

      if (event.activatorEvent instanceof MouseEvent) {
        clientX = event.activatorEvent.clientX;
        clientY = event.activatorEvent.clientY;
      } else if (
        event.activatorEvent instanceof TouchEvent &&
        event.activatorEvent.touches.length > 0
      ) {
        clientX = event.activatorEvent.touches[0].clientX;
        clientY = event.activatorEvent.touches[0].clientY;
      } else {
        setActiveDragId(null);
        setActiveDragData(null);
        return;
      }

      // Add delta to get final position
      const finalX = clientX + delta.x;
      const finalY = clientY + delta.y;

      // Check if drop is within canvas bounds
      if (finalX < rect.left || finalX > rect.right || finalY < rect.top || finalY > rect.bottom) {
        setActiveDragId(null);
        setActiveDragData(null);
        return;
      }

      // Convert to world coordinates
      const { x, y } = screenToWorld(finalX, finalY);

      if (button.type === 'menu' || button.entry.numberSheet) {
        // Show the button's menu at the drop position (the node type, or the number sheet)
        const tempAnchor = createMenuAnchor({ finalX, finalY, menuType: button.id });
        showPaletteMenu(button.id, tempAnchor, { x, y });
      } else {
        // Create the node at drop position
        addNode(button.entry.create({ x, y }, null));
      }

      // Clear active drag
      setActiveDragId(null);
      setActiveDragData(null);
    },
    [containerRef, screenToWorld, showPaletteMenu, addNode]
  );

  // Get overlay content based on active drag
  const getOverlayContent = useCallback(() => {
    if (!activeDragId || !activeDragData) return null;

    const button = paletteButton(activeDragData.buttonId);
    if (!button) return null;

    const label = t(button.labelKey);
    const backgroundColor = nodeAccentColor(button.colorToken);
    const textColor = themeColor('tools.words.sheets.calculator.nodes.text');

    return (
      <button
        style={{
          padding: '0.375rem 0.75rem',
          fontSize: '0.875rem',
          fontWeight: 500,
          borderRadius: '0.375rem',
          border: 'none',
          backgroundColor,
          color: textColor,
          cursor: 'grabbing',
          boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.3)',
        }}
      >
        {label}
      </button>
    );
  }, [activeDragId, activeDragData, t]);

  return {
    activeDragId,
    activeDragData,
    handleDragStart,
    handleDragEnd,
    getOverlayContent,
  };
}
