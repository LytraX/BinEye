import { useRef } from 'react';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { ColorRGBAByteIndexBE } from '@shared/domain/colors';
import { useBitsStore } from '@/words/stores/bits-store';
import { NumberMethods } from '../bitnum/number-input';

export function useColorNumHandler({ bits, index }: { bits: BitIntResolution; index: number }) {
  const bytesPerColor = bits / 8;
  const numberInputRefs = [
    useRef<NumberMethods>(null),
    useRef<NumberMethods>(null),
    useRef<NumberMethods>(null),
    useRef<NumberMethods>(null),
  ];
  const inputRefs = [
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
  ];
  const updateColor32Part = useBitsStore(state => state.updateColor32Part);
  const focusedBlock = useBitsStore(state => state.focusedBlock);
  const focus = useBitsStore(state => state.focus);
  const isFocused =
    focusedBlock[0] === 'color32' && focusedBlock[1] === bits && focusedBlock[2] === index;

  const handleMouseDown = (idx?: number) => (e: React.MouseEvent) => {
    if (!isFocused) {
      focus('color32', bits, index);
    }

    if (typeof idx === 'number') {
      e.stopPropagation();
      numberInputRefs[idx].current?.selectFocus();
    }
  };

  const handleColorSliderChange =
    (index: number, part: ColorRGBAByteIndexBE) => (value: number) => {
      updateColor32Part(index, part, value);
    };

  return {
    inputRefs,
    numberInputRefs,
    bytesPerColor,
    isFocused,
    handleMouseDown,
    handleColorSliderChange,
  };
}
