import { useCallback, useState } from 'react';
import type { DragStartEvent, DragEndEvent } from '@dnd-kit/core';
import { Point } from '@shared/tools/words/domain/sheet';
import { SignMap } from '@shared/data-access/signmap';
import { BitInt } from '@shared/data-access/bitint';
import { themeColor } from '@shared/theme/theme';
import { BitOperations, BitOperation } from '@shared/tools/words/domain/blocks';
import { CalculatorNodeTypes, CalculatorNode } from '@shared/tools/words/domain/nodes';
import { useTranslation } from '@i18n';
import { createMenuAnchor } from '../helpers/dnd-menu-anchor-helper';

interface UseToolbarDragDropParams {
  containerRef: React.RefObject<HTMLDivElement | null>;
  screenToWorld: (clientX: number, clientY: number) => Point;
  addNode: (node: CalculatorNode) => void;
  showNumberLinkMenu: (anchor: HTMLElement, position: Point) => void;
  showMapperMenu: (anchor: HTMLElement, position: Point) => void;
  showSelectorMenu: (anchor: HTMLElement, position: Point) => void;
  showMonitorMenu: (anchor: HTMLElement, position: Point) => void;
}

export function useToolbarDragDrop({
  containerRef,
  screenToWorld,
  addNode,
  showNumberLinkMenu,
  showMapperMenu,
  showSelectorMenu,
  showMonitorMenu,
}: UseToolbarDragDropParams) {
  const { t } = useTranslation('tools.words');
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [activeDragData, setActiveDragData] = useState<{
    nodeType: string;
    operation?: string;
  } | null>(null);

  // Handle drag start from toolbar buttons
  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragId(event.active.id as string);
    const dragData = event.active.data.current as { nodeType: string; operation?: string };
    setActiveDragData(dragData);
  }, []);

  // Handle drag end from toolbar buttons
  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, delta } = event;

      // Get the node type and operation from the dragged item
      const { nodeType, operation } = active.data.current as {
        nodeType: string;
        operation?: string;
      };

      // Calculate drop position in canvas coordinates
      if (!containerRef.current) {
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

      // Handle number-link drop - show menu to select which number sheet
      if (nodeType === 'number-link') {
        const tempAnchor = createMenuAnchor({ finalX, finalY, menuType: 'number-link' });
        showNumberLinkMenu(tempAnchor, { x, y });

        setActiveDragId(null);
        setActiveDragData(null);
        return;
      }

      // Handle mapper drop - show menu to select mapper type
      if (nodeType === CalculatorNodeTypes.Mapper) {
        const tempAnchor = createMenuAnchor({ finalX, finalY, menuType: 'mapper' });
        showMapperMenu(tempAnchor, { x, y });

        setActiveDragId(null);
        setActiveDragData(null);
        return;
      }

      if (nodeType === CalculatorNodeTypes.Selector) {
        const tempAnchor = createMenuAnchor({ finalX, finalY, menuType: 'selector' });
        showSelectorMenu(tempAnchor, { x, y });

        setActiveDragId(null);
        setActiveDragData(null);
        return;
      }

      if (nodeType === CalculatorNodeTypes.Monitor) {
        const tempAnchor = createMenuAnchor({ finalX, finalY, menuType: 'monitor' });
        showMonitorMenu(tempAnchor, { x, y });

        setActiveDragId(null);
        setActiveDragData(null);
        return;
      }

      // Create the node at drop position
      if (nodeType === CalculatorNodeTypes.Number) {
        const newNode: CalculatorNode = {
          id: `node-${Date.now()}`,
          type: CalculatorNodeTypes.Number,
          x,
          y,
          refId: null,
          data: {
            int: new BitInt(0n, 8),
            signMap: new SignMap(),
          },
          connections: {
            output: null,
          },
        };
        addNode(newNode);
      } else if (nodeType === CalculatorNodeTypes.Operation && operation) {
        // Check if this operation supports dynamic inputs
        const supportsDynamicInputs =
          operation === BitOperations.BitwiseAnd ||
          operation === BitOperations.BitwiseOr ||
          operation === BitOperations.BitwiseXor;

        const newNode: CalculatorNode = {
          id: `node-${Date.now()}`,
          type: CalculatorNodeTypes.Operation,
          x,
          y,
          operation: operation as BitOperation,
          ...(supportsDynamicInputs && { inputCount: 2 }),
          connections:
            operation === BitOperations.BitwiseNot
              ? {
                  'input-a': null,
                  output: null,
                }
              : {
                  'input-a': null,
                  'input-b': null,
                  output: null,
                },
        };
        addNode(newNode);
      }

      // Clear active drag
      setActiveDragId(null);
      setActiveDragData(null);
    },
    [
      containerRef,
      screenToWorld,
      showNumberLinkMenu,
      showMapperMenu,
      showSelectorMenu,
      showMonitorMenu,
      addNode,
    ]
  );

  // Get overlay content based on active drag
  const getOverlayContent = useCallback(() => {
    if (!activeDragId || !activeDragData) return null;

    const { nodeType, operation } = activeDragData;

    let label = '';
    let backgroundColor = '';

    if (nodeType === 'number-link') {
      label = t('nodes.numberLink');
      backgroundColor = themeColor('tools.words.sheets.calculator.nodes.numberReference.accent');
    } else if (nodeType === CalculatorNodeTypes.Number) {
      label = t('nodes.number');
      backgroundColor = themeColor('tools.words.sheets.calculator.nodes.numberAtomic.accent');
    } else if (nodeType === CalculatorNodeTypes.Operation) {
      backgroundColor = themeColor('tools.words.sheets.calculator.nodes.operationBitwise.accent');
      if (operation === BitOperations.BitwiseAnd) label = 'AND';
      else if (operation === BitOperations.BitwiseOr) label = 'OR';
      else if (operation === BitOperations.BitwiseXor) label = 'XOR';
      else if (operation === BitOperations.BitwiseNot) label = 'NOT';
      else if (operation === BitOperations.ShiftLeft) label = '<<';
      else if (operation === BitOperations.ShiftRight) label = '>>';
      else if (operation === BitOperations.ShiftRightUnsigned) label = '>>>';
    } else if (nodeType === CalculatorNodeTypes.Mapper) {
      label = t('nodes.mapper');
      backgroundColor = themeColor('tools.words.sheets.calculator.nodes.mapper.accent');
    } else if (nodeType === CalculatorNodeTypes.Selector) {
      label = t('nodes.selector');
      backgroundColor = themeColor('tools.words.sheets.calculator.nodes.selector.accent');
    } else if (nodeType === CalculatorNodeTypes.Monitor) {
      label = t('nodes.monitor');
      backgroundColor = themeColor('tools.words.sheets.calculator.nodes.monitor.accent');
    }

    if (!label) return null;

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
