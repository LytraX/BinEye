import { useCallback, useMemo, useRef } from 'react';
import { BitIntResolution, BitnumOperations } from '@domain/types';
import { expandConverterOption } from '@utils/number/convert';
import { useBitsStore } from '@/bits/stores/bits-store';
import type { NumberMethods } from './number-input';

export function useBitnumHandler({ bits, index }: { bits: BitIntResolution; index: number }) {
  const numberRef = useRef<NumberMethods>(null);
  const numberInputRef = useRef<HTMLInputElement>(null);
  const updateWord = useBitsStore(state => state.updateWord);
  const shiftWordLeft = useBitsStore(state => state.shiftWordLeft);
  const shiftWordRight = useBitsStore(state => state.shiftWordRight);
  const shiftWordRightUnsigned = useBitsStore(state => state.shiftWordRightUnsigned);
  const bitwiseNot = useBitsStore(state => state.bitwiseNot);
  const toggleWordSign = useBitsStore(state => state.toggleWordSign);
  const selectedConverters = useBitsStore(state => state.converters);
  const focusedBlock = useBitsStore(state => state.focusedBlock);
  const focus = useBitsStore(state => state.focus);
  // const unfocus = useBitsStore(state => state.unfocus);
  const converters = useMemo(
    () => selectedConverters.map(c => expandConverterOption(c)).filter(Boolean),
    [selectedConverters]
  );
  const isFocused =
    focusedBlock[0] === 'integer' && focusedBlock[1] === bits && focusedBlock[2] === index;

  const handleMouseDown = () => {
    if (!isFocused) {
      focus('integer', bits, index);
    }
  };

  const handleToggleSignPress = useCallback(
    (e: React.MouseEvent<HTMLSpanElement>) => {
      if (!isFocused) {
        return;
      }

      e.stopPropagation();
      e.preventDefault();

      toggleWordSign(index, bits);
    },
    [bits, index, toggleWordSign, isFocused]
  );

  const handlerHeaderMouseDown = useCallback(() => {
    numberRef.current?.selectFocus();
  }, []);

  const handleOperationButtonPress = useCallback(
    (operation: BitnumOperations) => () => {
      switch (operation) {
        case 'all':
          updateWord(index, bits, BigInt(2 ** bits) - BigInt(1));
          break;
        case 'none':
          updateWord(index, bits, BigInt(0));
          break;
        case 'shift-left':
          shiftWordLeft(index, bits, 1);
          break;
        case 'shift-right':
          shiftWordRight(index, bits, 1);
          break;
        case 'shift-right-unsigned':
          shiftWordRightUnsigned(index, bits, 1);
          break;
        case 'bitwise-not':
          bitwiseNot(index, bits);
          break;
        default:
          break;
      }
    },
    [bits, bitwiseNot, index, shiftWordLeft, shiftWordRight, shiftWordRightUnsigned, updateWord]
  );

  return {
    numberRef,
    numberInputRef,
    converters,
    isFocused,
    handleMouseDown,
    handlerHeaderMouseDown,
    handleOperationButtonPress,
    handleToggleSignPress,
  };
}
