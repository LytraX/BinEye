import { Button, Box, Chip } from '@mui/joy';
import { useDraggable } from '@dnd-kit/core';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { BitInt } from '@shared/data-access/bitint';
import { SignMap } from '@shared/data-access/signmap';
import {
  CalculatorNodeTypes,
  BitOperations,
  CalculatorNode,
  BitOperation,
} from '@shared/tools/words/domain/blocks';

interface DraggableButtonProps {
  id: string;
  nodeType: string;
  operation?: string;
  onClick: () => void;
  children: React.ReactNode;
  color?: 'primary' | 'warning' | 'neutral';
  variant?: 'solid' | 'outlined';
}

function DraggableButton({
  id,
  nodeType,
  operation,
  onClick,
  children,
  color = 'primary',
  variant = 'solid',
}: DraggableButtonProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id,
    data: {
      nodeType,
      operation,
    },
  });

  return (
    <button
      ref={setNodeRef}
      onClick={onClick}
      style={{
        padding: '0.375rem 0.75rem',
        fontSize: '0.875rem',
        fontWeight: 500,
        borderRadius: '0.375rem',
        border: variant === 'outlined' ? '1px solid' : 'none',
        backgroundColor:
          color === 'warning' ? '#f59e0b' : color === 'neutral' ? '#6b7280' : '#3b82f6',
        color: 'white',
        cursor: isDragging ? 'grabbing' : 'grab',
        opacity: isDragging ? 0.3 : 1,
        touchAction: 'none',
        userSelect: 'none',
      }}
      {...listeners}
      {...attributes}
    >
      {children}
    </button>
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
  const { zoom, pan, nodes, addNode, resetZoom, centerAndFit } = useCalculatorStore();

  const handleAddNumberNode = () => {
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

    const position = findOptimalPosition(nodes, viewportBounds, 200, 100);

    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Number,
      x: position.x,
      y: position.y,
      refId: null,
      data: {
        int: new BitInt(0n, 32),
        signMap: new SignMap(),
      },
      connections: {
        output: null,
      },
    };
    addNode(newNode);
  };

  const handleAddOperatorNode = (operation: string) => {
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

    const position = findOptimalPosition(nodes, viewportBounds, 180, 80);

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

  const handleResetZoom = () => {
    resetZoom();
  };

  const handleCenterAndFit = () => {
    // Get the container element from the parent
    const container = document.querySelector('[data-calculator-container="true"]');
    if (container) {
      const rect = container.getBoundingClientRect();
      centerAndFit(rect);
    }
  };

  return (
    <Box
      sx={{
        display: 'flex',
        gap: 1.5,
        alignItems: 'center',
        padding: 2,
        backgroundColor: 'background.surface',
        borderBottom: '1px solid',
        borderColor: 'divider',
        flexWrap: 'wrap',
      }}
    >
      {/* Add Number Node */}
      <DraggableButton
        id="drag-number-node"
        nodeType={CalculatorNodeTypes.Number}
        onClick={handleAddNumberNode}
        color="warning"
      >
        Add Number
      </DraggableButton>

      {/* Operator buttons */}
      <DraggableButton
        id="drag-and-node"
        nodeType={CalculatorNodeTypes.Operation}
        operation={BitOperations.BitwiseAnd}
        onClick={() => handleAddOperatorNode(BitOperations.BitwiseAnd)}
      >
        Add AND
      </DraggableButton>
      <DraggableButton
        id="drag-or-node"
        nodeType={CalculatorNodeTypes.Operation}
        operation={BitOperations.BitwiseOr}
        onClick={() => handleAddOperatorNode(BitOperations.BitwiseOr)}
      >
        Add OR
      </DraggableButton>
      <DraggableButton
        id="drag-xor-node"
        nodeType={CalculatorNodeTypes.Operation}
        operation={BitOperations.BitwiseXor}
        onClick={() => handleAddOperatorNode(BitOperations.BitwiseXor)}
      >
        Add XOR
      </DraggableButton>
      <DraggableButton
        id="drag-not-node"
        nodeType={CalculatorNodeTypes.Operation}
        operation={BitOperations.BitwiseNot}
        onClick={() => handleAddOperatorNode(BitOperations.BitwiseNot)}
      >
        Add NOT
      </DraggableButton>

      {/* View controls */}
      <Button size="sm" color="neutral" variant="outlined" onClick={handleResetZoom}>
        Reset Zoom
      </Button>
      <Button size="sm" color="neutral" variant="outlined" onClick={handleCenterAndFit}>
        Center & Fit
      </Button>

      {/* Zoom indicator */}
      <Chip size="sm" variant="soft" color="neutral">
        {Math.round(zoom * 100)}%
      </Chip>
    </Box>
  );
}
