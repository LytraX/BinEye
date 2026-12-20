import { useCallback, useMemo } from 'react';
import { BitInt } from '@shared/tools/words/bitint';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectedWordKeys } from '@shared/tools/words/node-types/selector-integer-words/ports';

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

  const toggleIntegerWordsSelection = useCalculatorStore(
    state => state.toggleIntegerWordsSelection
  );

  // Selections and their edges are never removed because the input is null: it can be
  // temporarily missing (input disconnected, a Number Link without its sheet, load order). The
  // outputs then carry no value. Only explicit user actions remove them.

  // Selected words, keyed as the words canvas draws them ("wordSize-index")
  const selections = 'selections' in node ? node.selections : undefined;
  const selectedWords = useMemo(() => selectedWordKeys(selections ?? []), [selections]);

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

  // Select a word, or deselect it (which removes its output and its edges)
  const handleToggleWord = useCallback(
    (wordSize: number, index: number) => {
      if (!isWordValid(wordSize, index)) return;
      toggleIntegerWordsSelection(node.id, { bits: wordSize, index });
    },
    [isWordValid, node.id, toggleIntegerWordsSelection]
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

  // Selections that don't fit the input are not removed automatically (that would loop on
  // resolution changes); their ports and edges are marked invalid instead

  return {
    selectedWords,
    handleToggleWord,
    getWordValue,
    isWordValid,
  };
}
