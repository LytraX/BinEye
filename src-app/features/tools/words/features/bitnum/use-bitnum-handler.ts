import { useCallback, useMemo, useRef } from 'react';
import { BitIntResolution, BitnumOperations } from '@shared/tools/words/domain/blocks';
import { FloatFormats, getFloatFormatKey } from '@utils/float/types';
import { expandConverterOption } from '@utils/integer/convert';
import { useBitsStore, useNumberConverters } from '@/words/stores/bits-store';
import type { NumberMethods } from './number-input';
import { getFloatBitsLabels } from './utils';
import { BitsLabel } from './bits';

export function useBitnumHandler({ bits, index }: { bits: BitIntResolution; index: number }) {
  const numberRef = useRef<NumberMethods>(null);
  const numberInputRef = useRef<HTMLInputElement>(null);
  const updateWord = useBitsStore(state => state.updateWord);
  const randomWord = useBitsStore(state => state.randomWord);
  const shiftWordLeft = useBitsStore(state => state.shiftWordLeft);
  const shiftWordRight = useBitsStore(state => state.shiftWordRight);
  const shiftWordRightUnsigned = useBitsStore(state => state.shiftWordRightUnsigned);
  const bitwiseNot = useBitsStore(state => state.bitwiseNot);
  const toggleWordSign = useBitsStore(state => state.toggleWordSign);
  const toggleWordBit = useBitsStore(state => state.toggleWordBit);
  const selectedConverters = useNumberConverters();
  const focusedBlock = useBitsStore(state => state.focusedBlock);
  const focus = useBitsStore(state => state.focus);
  // const unfocus = useBitsStore(state => state.unfocus);
  const converters = useMemo(
    () => selectedConverters.map(c => expandConverterOption(c)).filter(Boolean),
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

  const isFocused =
    focusedBlock[0] === 'integer' && focusedBlock[1] === bits && focusedBlock[2] === index;

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const parent = (e.target as HTMLElement).closest('[data-prevent-focus]');
    const preventGainFocus = parent?.getAttribute('data-prevent-focus') === 'true';

    if (!isFocused && !preventGainFocus) {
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

  const handleBitTogglePress = useCallback(
    (bitIndex: number) => {
      toggleWordBit(index, bits, bitIndex);
    },
    [bits, index, toggleWordBit]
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
        case 'random':
          randomWord(index, bits);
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
    [
      bits,
      bitwiseNot,
      index,
      randomWord,
      shiftWordLeft,
      shiftWordRight,
      shiftWordRightUnsigned,
      updateWord,
    ]
  );

  return {
    numberRef,
    numberInputRef,
    converters,
    bitLabels,
    isFocused,
    handleMouseDown,
    handlerHeaderMouseDown,
    handleOperationButtonPress,
    handleToggleSignPress,
    handleBitTogglePress,
  };
}
