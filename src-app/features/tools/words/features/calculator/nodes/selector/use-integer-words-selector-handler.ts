import { useCallback, useMemo, useEffect } from 'react';
import { BitInt } from '@shared/data-access/bitint';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/blocks';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useSheetsStore } from '@/words/stores/sheets-store';

interface UseIntegerWordsSelectorHandlerProps {
  node: CalculatorNode;
  value: BitInt | null;
}

export function useIntegerWordsSelectorHandler({
  node,
  value,
}: UseIntegerWordsSelectorHandlerProps) {
  if (node.type !== CalculatorNodeTypes.Selector) {
    throw new Error('useIntegerWordsSelectorHandler can only be used with Selector nodes');
  }

  const unlinkConnectionPoint = useCalculatorStore(state => state.unlinkConnectionPoint);

  // Clean up all output connections when input is disconnected
  useEffect(() => {
    if (value === null) {
      // Remove all output connections
      const connectionsToRemove: string[] = [];
      Object.keys(node.connections).forEach(connectionId => {
        if (connectionId.startsWith('output-')) {
          connectionsToRemove.push(connectionId);
        }
      });

      connectionsToRemove.forEach(connectionId => {
        unlinkConnectionPoint(node.id, connectionId, { removeConnection: true });
      });
    }
  }, [value, node.connections, node.id, unlinkConnectionPoint]);

  // Extract selected words from node connections
  // Format: output-{wordSize}-{index} -> "wordSize-index"
  const selectedWords = useMemo(() => {
    const words = new Set<string>();
    Object.keys(node.connections).forEach(connectionId => {
      if (connectionId.startsWith('output-')) {
        const parts = connectionId.split('-');
        if (parts.length === 3) {
          const wordSize = parts[1];
          const index = parts[2];
          words.add(`${wordSize}-${index}`);
        }
      }
    });
    return words;
  }, [node.connections]);

  // Get valid word sizes for the current resolution
  // Memoize by resolution to prevent unnecessary re-renders
  const resolution = value?.getResolution();
  const validWordSizes = useMemo(() => {
    if (!resolution) return new Set<number>();

    const sizes = new Set<number>();

    // Add full resolution
    sizes.add(resolution);

    // Add subdivisions down to 8-bit (or 4-bit for 8-bit input)
    const minWordSize = resolution === 8 ? 4 : 8;
    let currentSize = resolution / 2;
    let iterations = 0;
    const maxIterations = 10; // Safety limit

    while (currentSize >= minWordSize && iterations < maxIterations) {
      iterations++;
      sizes.add(currentSize);
      currentSize = currentSize / 2;
    }

    return sizes;
  }, [resolution]);

  // Check if a word is valid for the current resolution
  const isWordValid = useCallback(
    (wordSize: number, index: number) => {
      if (!value) return false;
      if (!validWordSizes.has(wordSize)) return false;

      const resolution = value.getResolution();
      const maxCount = Math.floor(resolution / wordSize);
      return index >= 0 && index < maxCount;
    },
    [value, validWordSizes]
  );

  // Clean up invalid connections when resolution changes
  const cleanupInvalidConnections = useCallback(() => {
    if (!value) return;

    // Find all output connections that are no longer valid
    const connectionsToRemove: string[] = [];

    Object.keys(node.connections).forEach(connectionId => {
      if (connectionId.startsWith('output-')) {
        const parts = connectionId.split('-');
        if (parts.length === 3) {
          const wordSize = parseInt(parts[1], 10);
          const index = parseInt(parts[2], 10);

          if (!isWordValid(wordSize, index)) {
            connectionsToRemove.push(connectionId);
          }
        }
      }
    });

    connectionsToRemove.forEach(connectionId => {
      unlinkConnectionPoint(node.id, connectionId);
    });
  }, [value, node.connections, node.id, isWordValid, unlinkConnectionPoint]);

  // Handle toggling a word selection
  const handleToggleWord = useCallback(
    (wordSize: number, index: number) => {
      if (!isWordValid(wordSize, index)) return;

      const connectionId = `output-${wordSize}-${index}`;
      const { sheetId } = useCalculatorStore.getState();

      // Check if connection exists and is not just null
      const currentNode = useCalculatorStore.getState().nodes.find(n => n.id === node.id);
      const connection = currentNode?.connections?.[connectionId];
      const connectionExists = connection !== undefined;

      if (connectionExists) {
        unlinkConnectionPoint(node.id, connectionId);
      } else {
        // Word is not selected, add it
        // Add a new connection point (initially null - not connected to anything)
        useCalculatorStore.setState(state => {
          // Create new nodes array with updated node
          const updatedNodes = state.nodes.map(n => {
            if (n.id === node.id) {
              return {
                ...n,
                connections: {
                  ...n.connections,
                  [connectionId]: null,
                },
              };
            }
            return n;
          });

          // Persist to storage
          useSheetsStore
            .getState()
            .updateCalculatorSheet(sheetId, { nodes: updatedNodes }, { store: true });

          return {
            nodes: updatedNodes,
            connectionVersion: state.connectionVersion + 1,
          };
        });
      }
    },
    [isWordValid, node.id, unlinkConnectionPoint]
  );

  // Extract word value from BitInt
  const getWordValue = useCallback(
    (wordSize: number, index: number): bigint | null => {
      if (!value || !isWordValid(wordSize, index)) return null;

      try {
        return value.getWordOf(index, wordSize);
      } catch {
        return null;
      }
    },
    [value, isWordValid]
  );

  // Note: Automatic cleanup of invalid connections is disabled to prevent infinite loops
  // Invalid connections will be visually indicated but not automatically removed
  // Users can manually disconnect them if needed

  return {
    selectedWords,
    handleToggleWord,
    getWordValue,
    cleanupInvalidConnections,
    isWordValid,
  };
}
