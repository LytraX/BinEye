import { Button, Box, Chip } from '@mui/joy';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { BitInt } from '@shared/data-access/bitint';
import {
  CalculatorNodeTypes,
  BitOperations,
  CalculatorNode,
  BitOperation,
} from '@shared/tools/words/domain/blocks';

export function CalculatorSheetToolbar() {
  const { zoom, addNode, resetZoom, centerAndFit } = useCalculatorStore();

  const handleAddNumberNode = () => {
    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Number,
      x: Math.random() * 400 + 200,
      y: Math.random() * 300 + 150,
      refId: null,
      data: {
        int: new BitInt(0n, 32),
      },
      connections: {
        output: null,
      },
    };
    addNode(newNode);
  };

  const handleAddOperatorNode = (operation: string) => {
    // Check if this operation supports dynamic inputs
    const supportsDynamicInputs =
      operation === BitOperations.BitwiseAnd ||
      operation === BitOperations.BitwiseOr ||
      operation === BitOperations.BitwiseXor;

    const newNode: CalculatorNode = {
      id: `node-${Date.now()}`,
      type: CalculatorNodeTypes.Operation,
      x: Math.random() * 400 + 200,
      y: Math.random() * 300 + 150,
      operation: operation as BitOperation,
      ...(supportsDynamicInputs && { inputCount: 2 }), // Add inputCount for dynamic operations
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
      <Button
        size="sm"
        color="warning"
        variant="solid"
        onClick={handleAddNumberNode}
        sx={{ fontWeight: 500 }}
      >
        Add Number
      </Button>

      {/* Operator buttons */}
      <Button
        size="sm"
        color="primary"
        variant="solid"
        onClick={() => handleAddOperatorNode(BitOperations.BitwiseAnd)}
        sx={{ fontWeight: 500 }}
      >
        Add AND
      </Button>
      <Button
        size="sm"
        color="primary"
        variant="solid"
        onClick={() => handleAddOperatorNode(BitOperations.BitwiseOr)}
        sx={{ fontWeight: 500 }}
      >
        Add OR
      </Button>
      <Button
        size="sm"
        color="primary"
        variant="solid"
        onClick={() => handleAddOperatorNode(BitOperations.BitwiseXor)}
        sx={{ fontWeight: 500 }}
      >
        Add XOR
      </Button>
      <Button
        size="sm"
        color="primary"
        variant="solid"
        onClick={() => handleAddOperatorNode(BitOperations.BitwiseNot)}
        sx={{ fontWeight: 500 }}
      >
        Add NOT
      </Button>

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
