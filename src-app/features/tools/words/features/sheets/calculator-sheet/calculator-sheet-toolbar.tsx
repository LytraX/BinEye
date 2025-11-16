import { useRef, useMemo } from 'react';
import { Button, Box, Chip, ButtonGroup, ToggleButtonGroup } from '@mui/joy';
import { SxProps } from '@mui/joy/styles/types';
import { useDraggable } from '@dnd-kit/core';
import Color from 'color';
import { SignMap } from '@shared/data-access/signmap';
import { BitInt } from '@shared/data-access/bitint';
import { themeColor } from '@shared/theme/theme';
import {
  CalculatorNodeTypes,
  BitOperations,
  CalculatorNode,
  BitOperation,
} from '@shared/tools/words/domain/blocks';
import { setCalculatorSetting, useWordsSettings } from '@/words/stores/words-settings';
import { useCalculatorStore } from '@/words/stores/calculator-store';

interface DraggableButtonProps {
  nodeType: string;
  operation?: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
  backgroundColor: string;
  textColor: string;
  borderColor: string;
  sx?: SxProps;
}

function DraggableButton({
  nodeType,
  operation,
  onClick,
  children,
  backgroundColor,
  textColor,
  borderColor,
  sx,
}: DraggableButtonProps) {
  const dragId = useRef(`drag-${nodeType}-${operation || 'node'}-${Math.random()}`).current;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: {
      nodeType,
      operation,
    },
  });

  return (
    <Button
      ref={setNodeRef}
      size="sm"
      onClick={onClick}
      sx={{
        backgroundColor,
        color: textColor,
        '&:hover': { backgroundColor, opacity: 0.8 },
        cursor: isDragging ? 'grabbing' : 'grab',
        opacity: isDragging ? 0.3 : 1,
        touchAction: 'none',
        userSelect: 'none',
        borderColor: `${borderColor} !important`,
        ...sx,
      }}
      {...listeners}
      {...attributes}
    >
      {children}
    </Button>
  );
}

// Helper to find optimal position within viewport, avoiding overlaps
function findOptimalPosition(
  existingNodes: CalculatorNode[],
  viewportBounds: { left: number; top: number; right: number; bottom: number },
  nodeWidth = 200,
  nodeHeight = 100
): { x: number; y: number } {
  const margin = 20; // Minimum margin between nodes
  const padding = 30; // Padding from viewport edges
  const gridSize = 40; // Grid spacing for position attempts

  // Start from top-left and scan left-to-right, top-to-bottom
  const startX = viewportBounds.left + padding;
  const startY = viewportBounds.top + padding;
  const endX = viewportBounds.right - nodeWidth - padding;
  const endY = viewportBounds.bottom - nodeHeight - padding;

  // Try positions in a grid pattern from top-left to bottom-right
  for (let y = startY; y <= endY; y += gridSize) {
    for (let x = startX; x <= endX; x += gridSize) {
      // Check if this position overlaps with existing nodes
      let hasOverlap = false;

      for (const node of existingNodes) {
        // Approximate node dimensions (slightly larger to account for actual rendered size)
        const existingWidth = node.type === CalculatorNodeTypes.Number ? 220 : 200;
        const existingHeight = node.type === CalculatorNodeTypes.Number ? 120 : 100;

        // Check if rectangles overlap (with margin)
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
        return { x, y }; // Found a non-overlapping position!
      }
    }
  }

  // If no non-overlapping position found, place at top-left (viewport is crowded)
  return { x: startX, y: startY };
}

export function CalculatorSheetToolbar() {
  const { zoom, pan, nodes, addNode, resetZoom, centerAndFit, showNumberLinkMenu } =
    useCalculatorStore();
  const wordsSettings = useWordsSettings();
  const options = useMemo(() => {
    const opts: string[] = [];

    if (wordsSettings.sheets.calculator.dragLock) {
      opts.push('drag-lock');
    }

    return opts;
  }, [wordsSettings.sheets.calculator.dragLock]);

  // Get node colors from theme
  const colors = useMemo(() => {
    const BG_ALPHA = 0.05;
    const BORDER_ALPHA = 0.3;
    const numberAtomicAccent = themeColor(
      'tools.words.sheets.calculator.nodes.numberAtomic.accent'
    );
    const numberReferenceAccent = themeColor(
      'tools.words.sheets.calculator.nodes.numberReference.accent'
    );
    const operationAccent = themeColor(
      'tools.words.sheets.calculator.nodes.operationBitwise.accent'
    );
    const mapperAccent = themeColor('tools.words.sheets.calculator.nodes.mapper.accent');

    return {
      text: '#ccc',
      numberAtomic: {
        accent: numberAtomicAccent,
        border: Color(numberAtomicAccent).alpha(BORDER_ALPHA).string(),
        background: Color(numberAtomicAccent).alpha(BG_ALPHA).string(),
      },
      numberReference: {
        accent: numberReferenceAccent,
        border: Color(numberReferenceAccent).alpha(BORDER_ALPHA).string(),
        background: Color(numberReferenceAccent).alpha(BG_ALPHA).string(),
      },
      operation: {
        accent: operationAccent,
        border: Color(operationAccent).alpha(BORDER_ALPHA).string(),
        background: Color(operationAccent).alpha(BG_ALPHA).string(),
      },
      mapper: {
        accent: mapperAccent,
        border: Color(mapperAccent).alpha(BORDER_ALPHA).string(),
        background: Color(mapperAccent).alpha(BG_ALPHA).string(),
      },
    };
  }, []);

  /**
   * Helper to find optimal position for a new node within the current viewport
   * @param nodeWidth Width of the node to be added
   * @param nodeHeight Height of the node to be added
   * @returns Position {x, y} or null if container not found
   */
  const getOptimalNodePosition = (
    nodeWidth: number,
    nodeHeight: number
  ): { x: number; y: number } | null => {
    // Get container dimensions to calculate viewport
    const container = document.querySelector('[data-calculator-container="true"]');
    if (!container) return null;

    const rect = container.getBoundingClientRect();

    // Calculate viewport bounds in canvas coordinates
    const viewportBounds = {
      left: (0 - pan.x) / zoom,
      top: (0 - pan.y) / zoom,
      right: (rect.width - pan.x) / zoom,
      bottom: (rect.height - pan.y) / zoom,
    };

    return findOptimalPosition(nodes, viewportBounds, nodeWidth, nodeHeight);
  };

  const handleAddNumberNode = () => {
    const position = getOptimalNodePosition(200, 100);
    if (!position) return;

    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Number,
      x: position.x,
      y: position.y,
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
  };

  const handleNumberLinkClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    showNumberLinkMenu(e.currentTarget);
  };

  const handleAddOperatorNode = (operation: string) => {
    const position = getOptimalNodePosition(180, 80);
    if (!position) return;

    // Check if this operation supports dynamic inputs
    const supportsDynamicInputs =
      operation === BitOperations.BitwiseAnd ||
      operation === BitOperations.BitwiseOr ||
      operation === BitOperations.BitwiseXor;

    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Operation,
      x: position.x,
      y: position.y,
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
  };

  const handleAddMapperNode = () => {
    const position = getOptimalNodePosition(360, 120);
    if (!position) return;

    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Mapper,
      x: position.x,
      y: position.y,
      mapType: 'bits',
      connections: {
        'input-mapper': null,
      },
    };
    addNode(newNode);
  };

  const handleViewControlsAction = (_event: React.MouseEvent<HTMLElement>, value: string[]) => {
    if (value.includes('action:center-fit')) {
      const container = document.querySelector('[data-calculator-container="true"]');

      if (container) {
        const rect = container.getBoundingClientRect();
        centerAndFit(rect);
      }

      return;
    }

    if (value.includes('action:reset-zoom')) {
      resetZoom();
      return;
    }

    setCalculatorSetting('dragLock', value.includes('drag-lock'));
  };

  return (
    <Box
      sx={{
        display: 'flex',
        gap: 1.5,
        alignItems: 'center',
        padding: 1,
        backgroundColor: 'background.level1',
        borderBottom: '1px solid',
        borderColor: 'divider',
        flexWrap: 'wrap',
      }}
    >
      {/* Node Buttons Group */}
      <ButtonGroup size="sm" variant="outlined" spacing={0.5}>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Number}
          onClick={handleAddNumberNode}
          backgroundColor={colors.numberAtomic.background}
          textColor={colors.text}
          borderColor={colors.numberAtomic.border}
        >
          Number
        </DraggableButton>
        <DraggableButton
          nodeType="number-link"
          onClick={handleNumberLinkClick}
          backgroundColor={colors.numberReference.background}
          textColor={colors.text}
          borderColor={colors.numberReference.border}
        >
          Number Link
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Mapper}
          onClick={handleAddMapperNode}
          backgroundColor={colors.mapper.background}
          textColor={colors.text}
          borderColor={colors.mapper.border}
        >
          Mapper
        </DraggableButton>
      </ButtonGroup>

      {/* Operator Buttons Group */}
      <ButtonGroup size="sm" variant="outlined" spacing={0.5}>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Operation}
          operation={BitOperations.BitwiseAnd}
          onClick={() => handleAddOperatorNode(BitOperations.BitwiseAnd)}
          backgroundColor={colors.operation.background}
          textColor={colors.text}
          borderColor={colors.operation.border}
        >
          AND
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Operation}
          operation={BitOperations.BitwiseOr}
          onClick={() => handleAddOperatorNode(BitOperations.BitwiseOr)}
          backgroundColor={colors.operation.background}
          textColor={colors.text}
          borderColor={colors.operation.border}
        >
          OR
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Operation}
          operation={BitOperations.BitwiseXor}
          onClick={() => handleAddOperatorNode(BitOperations.BitwiseXor)}
          backgroundColor={colors.operation.background}
          textColor={colors.text}
          borderColor={colors.operation.border}
        >
          XOR
        </DraggableButton>
        <DraggableButton
          nodeType={CalculatorNodeTypes.Operation}
          operation={BitOperations.BitwiseNot}
          onClick={() => handleAddOperatorNode(BitOperations.BitwiseNot)}
          backgroundColor={colors.operation.background}
          textColor={colors.text}
          borderColor={colors.operation.border}
        >
          NOT
        </DraggableButton>
      </ButtonGroup>

      {/* View Controls Group */}
      <ToggleButtonGroup
        size="sm"
        variant="outlined"
        color="primary"
        value={options}
        onChange={handleViewControlsAction}
      >
        <Button value="action:reset-zoom">Reset Zoom</Button>
        <Button value="action:center-fit">Center & Fit</Button>
        <Button value="drag-lock">Drag Lock</Button>
      </ToggleButtonGroup>

      {/* Zoom indicator */}
      <Chip size="sm" variant="outlined" color="neutral">
        {Math.round(zoom * 100)}%
      </Chip>
    </Box>
  );
}
