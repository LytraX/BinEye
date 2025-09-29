import { BitIntResolution } from '@domain/types';
import { useBitsStore } from '@/bits/stores/bits-store';

export function useColorNumHandler({ bits, index }: { bits: BitIntResolution; index: number }) {
  const focusedBlock = useBitsStore(state => state.focusedBlock);
  const focus = useBitsStore(state => state.focus);
  const isFocused =
    focusedBlock[0] === 'color32' && focusedBlock[1] === bits && focusedBlock[2] === index;

  const handleMouseDown = () => {
    if (!isFocused) {
      focus('color32', bits, index);
    }
  };

  return { isFocused, handleMouseDown };
}
