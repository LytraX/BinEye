import { useCallback, useMemo, useRef } from 'react';
import { BitIntResolution } from '@shared/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { expandConverterOptions } from '@shared/utils/integer/convert';
import { nextDown, nextUp } from '@shared/utils/float/neighbours';
import { useDocumentStore } from '@/words/stores/document-store';
import { useViewStateStore } from '@/words/stores/view-state-store';
import { useConverters, useIsFocused } from '@/words/stores/number-sheet-hooks';
import { WordOperation } from '@shared/tools/words/edit/number-sheet';
import type { NumberMethods } from './number-input';
import { BitsLabel } from './bits';
import { floatBitsLabels, floatLines } from './float-view';

export function useBitnumHandler({
  sheetId,
  bits,
  index,
  intValue,
}: {
  sheetId: SheetId;
  bits: BitIntResolution;
  index: number;
  intValue: bigint;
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
  // The float formats that apply to the word, in the converters' order
  const floatLineList = useMemo(() => floatLines(converters, bits), [converters, bits]);
  // The label strip and the step items follow the first of them
  const floatFormat = floatLineList[0]?.format;
  const bitLabels: BitsLabel[] | undefined = useMemo(
    () => (floatFormat ? floatBitsLabels(floatFormat, intValue) : undefined),
    [floatFormat, intValue]
  );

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
    (operation: WordOperation) => () => {
      useDocumentStore.getState().applyNumberWordOperation(sheetId, bits, index, operation);
    },
    [sheetId, bits, index]
  );

  // One float up or down (nothing where there is no next float: E4M3's largest value)
  const handleFloatStep = useCallback(
    (direction: 'up' | 'down') => () => {
      if (!floatFormat) {
        return;
      }

      const next =
        direction === 'up' ? nextUp(intValue, floatFormat) : nextDown(intValue, floatFormat);

      if (next !== null && next !== intValue) {
        useDocumentStore.getState().setNumberWord(sheetId, bits, index, next);
      }
    },
    [sheetId, bits, index, intValue, floatFormat]
  );

  return {
    numberRef,
    numberInputRef,
    converters,
    floatLines: floatLineList,
    floatFormat,
    bitLabels,
    isFocused,
    handleMouseDown,
    handleFocus,
    handlerHeaderMouseDown,
    handleOperationButtonPress,
    handleFloatStep,
    handleToggleSignPress,
    handleBitTogglePress,
  };
}
