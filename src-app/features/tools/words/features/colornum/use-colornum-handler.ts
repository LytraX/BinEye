import { useRef } from 'react';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { ColorRGBAByteIndexBE } from '@shared/domain/colors';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { useDocumentStore } from '@/words/stores/document-store';
import { useViewStateStore } from '@/words/stores/view-state-store';
import { useIsFocused } from '@/words/stores/number-sheet-hooks';
import { NumberMethods } from '../bitnum/number-input';

export function useColorNumHandler({
  sheetId,
  bits,
  index,
}: {
  sheetId: SheetId;
  bits: BitIntResolution;
  index: number;
}) {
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
  const isFocused = useIsFocused(sheetId, 'color32', bits, index);

  const focus = () =>
    useViewStateStore.getState().setFocusedBlock(sheetId, { type: 'color32', bits, index });

  const handleMouseDown = (idx?: number) => (e: React.MouseEvent) => {
    if (!isFocused) {
      focus();
    }

    if (typeof idx === 'number') {
      e.stopPropagation();
      numberInputRefs[idx].current?.selectFocus();
    }
  };

  // An input reached by Tab (a byte or a format input) focuses the colour block
  const handleFocus = (e: React.FocusEvent) => {
    if (!isFocused && e.target instanceof HTMLInputElement) {
      focus();
    }
  };

  const handleColorSliderChange =
    (index: number, part: ColorRGBAByteIndexBE) => (value: number) => {
      useDocumentStore.getState().setNumberColorPart(sheetId, index, part, value);
    };

  return {
    inputRefs,
    numberInputRefs,
    bytesPerColor,
    isFocused,
    handleMouseDown,
    handleFocus,
    handleColorSliderChange,
  };
}
