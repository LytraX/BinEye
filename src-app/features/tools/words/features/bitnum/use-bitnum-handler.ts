import { useCallback, useMemo, useRef } from 'react';
import { BitIntResolution, BitnumOperations } from '@shared/tools/words/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { FloatFormats, getFloatFormatKey } from '@utils/float/types';
import { expandConverterOptions } from '@utils/integer/convert';
import { useDocumentStore } from '@/words/stores/document-store';
import { useViewStateStore } from '@/words/stores/view-state-store';
import { useConverters, useIsFocused } from '@/words/stores/number-sheet-hooks';
import { WordOperation } from '@/words/stores/document/number-sheet';
import type { NumberMethods } from './number-input';
import { getFloatBitsLabels } from './utils';
import { BitsLabel } from './bits';

const WORD_OPERATIONS: readonly BitnumOperations[] = [
  'none',
  'all',
  'random',
  'bitwise-not',
  'shift-left',
  'shift-right',
  'shift-right-unsigned',
] satisfies WordOperation[];

export function useBitnumHandler({
  sheetId,
  bits,
  index,
}: {
  sheetId: SheetId;
  bits: BitIntResolution;
  index: number;
}) {
  const numberRef = useRef<NumberMethods>(null);
  const numberInputRef = useRef<HTMLInputElement>(null);
  const selectedConverters = useConverters(sheetId);
  const isFocused = useIsFocused(sheetId, 'integer', bits, index);
  // Entries naming the same converter (`A16` and `a16`) show it once
  const converters = useMemo(
    () => expandConverterOptions(selectedConverters),
    [selectedConverters]
  );
  const bitLabels: BitsLabel[] | undefined = useMemo(() => {
    if (!converters.some(c => c?.type === 'float') || bits > 256) {
      return undefined;
    }

    const formatKey = getFloatFormatKey(bits);
    const format = FloatFormats[formatKey] || null;

    if (!format) {
      return undefined;
    }

    return getFloatBitsLabels(bits, format.exponentBits, format.mantissaBits);
  }, [bits, converters]);

  const focus = () =>
    useViewStateStore.getState().setFocusedBlock(sheetId, { type: 'integer', bits, index });

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const parent = (e.target as HTMLElement).closest('[data-prevent-focus]');
    const preventGainFocus = parent?.getAttribute('data-prevent-focus') === 'true';

    if (!isFocused && !preventGainFocus) {
      focus();
    }
  };

  // An input reached by Tab (or focused any other way) focuses its block, so it is editable
  const handleFocus = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!isFocused && e.target instanceof HTMLInputElement) {
      focus();
    }
  };

  const handleToggleSignPress = useCallback(
    (e: React.MouseEvent<HTMLSpanElement>) => {
      if (!isFocused) {
        return;
      }

      e.stopPropagation();
      e.preventDefault();

      useDocumentStore.getState().toggleNumberSign(sheetId, bits, index);
    },
    [sheetId, bits, index, isFocused]
  );

  const handleBitTogglePress = useCallback(
    (bitIndex: number) => {
      useDocumentStore.getState().toggleNumberBit(sheetId, bits, index, bitIndex);
    },
    [sheetId, bits, index]
  );

  const handlerHeaderMouseDown = useCallback(() => {
    numberRef.current?.selectFocus();
  }, []);

  const handleOperationButtonPress = useCallback(
    (operation: BitnumOperations) => () => {
      if (WORD_OPERATIONS.includes(operation)) {
        useDocumentStore
          .getState()
          .applyNumberWordOperation(sheetId, bits, index, operation as WordOperation);
      }
    },
    [sheetId, bits, index]
  );

  return {
    numberRef,
    numberInputRef,
    converters,
    bitLabels,
    isFocused,
    handleMouseDown,
    handleFocus,
    handlerHeaderMouseDown,
    handleOperationButtonPress,
    handleToggleSignPress,
    handleBitTogglePress,
  };
}
