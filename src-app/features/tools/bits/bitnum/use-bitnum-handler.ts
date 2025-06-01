import { useCallback, useRef } from 'react';
import { BitIntResolution } from '@data-access/bitint';
import { useBitsStore } from '../bits-store';
import type { NumberMethods } from './number';

export function useBitnumHandler({
  bits,
  index,
}: {
  bits: BitIntResolution;
  index: number;
}) {
  const numberRef = useRef<NumberMethods>(null);
  const numberInputRef = useRef<HTMLInputElement>(null);
  const focusedBlock = useBitsStore(state => state.focusedBlock);
  const focus = useBitsStore(state => state.focus);
  // const unfocus = useBitsStore(state => state.unfocus);
  const isFocused = focusedBlock[0] === bits && focusedBlock[1] === index;

  const handleMouseDown = () => {
    if (!isFocused) {
      focus(bits, index);
    }
  };

  const handlerHeaderMouseDown = useCallback(() => {
    numberRef.current?.selectFocus();
  }, []);

  return {
    numberRef,
    numberInputRef,
    isFocused,
    handleMouseDown,
    handlerHeaderMouseDown,
  };
}
