import { useCallback, useRef } from 'react';
import { BitIntResolution } from '@domain/types';
import { useBitsStore } from '../stores/bits-store';
import type { NumberMethods } from './number-input';

export function useBitnumHandler({ bits, index }: { bits: BitIntResolution; index: number }) {
  const numberRef = useRef<NumberMethods>(null);
  const numberInputRef = useRef<HTMLInputElement>(null);
  const toggleWordSign = useBitsStore(state => state.toggleWordSign);
  const focusedBlock = useBitsStore(state => state.focusedBlock);
  const focus = useBitsStore(state => state.focus);
  // const unfocus = useBitsStore(state => state.unfocus);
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

  return {
    numberRef,
    numberInputRef,
    isFocused,
    handleMouseDown,
    handlerHeaderMouseDown,
    handleToggleSignPress,
  };
}
