import { useMemo } from 'react';
import { create } from 'zustand';
import { proxy, useSnapshot } from 'valtio';
import {
  BitIntResolution,
  BlockFocus,
  BlockIndex,
  BlockType,
  DefaultIntConverters,
  FlagOption,
  NumberDefinition,
} from '@shared/tools/words/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { ColorRGBAByteIndexBE, RGBAColor } from '@shared/domain/colors';
import { BitInt } from '@shared/data-access/bitint';
import { NumberDefinitions } from '@data-access/number-definitions';
import { BlocksScrollValue } from '@data-access/blocks-scrollmap';
import { SignMapResolution } from '@data-access/signmapres';
import { ScrollMap } from '@data-access/scrollmap';
import { BitsSheet } from '@data-access/bitssheet';
import { useSheetsStore } from './sheets-store';

interface BitsState {
  sheetId: SheetId;
  int: BitInt;
  intResolution: BitIntResolution;
  revision: number;
  focusedBlock: BlockFocus;
  hasHorizontalScroll: boolean;
  hasVerticalScroll: boolean;
  signMap: SignMapResolution;
  scrollMap: ScrollMap;
  signSignal: number;
  numberDefinitions: NumberDefinitions;
  converters?: string[];
  flagOptions: FlagOption[];
}

interface BitsStore extends BitsState {
  reset(): void;
  focus: (type: BlockType, bits: BitIntResolution, blockIndex: BlockIndex) => void;
  unfocus: () => void;
  setHasHorizontalScroll: (hasHorizontalScroll: boolean) => void;
  setHasVerticalScroll: (hasVerticalScroll: boolean) => void;
  updateWord: (index: number, wordBits: number, value: bigint | number | string) => void;
  randomWord: (index: number, wordBits: number) => void;
  toggleWordBit: (index: BlockIndex, wordBits: BitIntResolution, bitIndex: number) => void;
  toggleWordSign: (index: BlockIndex, wordBits: BitIntResolution) => void;
  shiftWordLeft: (index: number, wordBits: BitIntResolution, shiftBits: number) => void;
  shiftWordRight: (index: number, wordBits: BitIntResolution, shiftBits: number) => void;
  shiftWordRightUnsigned: (index: number, wordBits: BitIntResolution, shiftBits: number) => void;
  bitwiseNot: (index: number, wordBits: BitIntResolution) => void;
  updateColor32Part: (index: number, part: ColorRGBAByteIndexBE, value: number) => void;
  updateColor32: (index: number, color: RGBAColor, applyAlpha: boolean) => void;
  setNumberVisibility: (def: NumberDefinition, visible: boolean) => void;
  toggleNumberVisibility: (type: BlockType, bits: number) => void;
  setConverters: (converters: string[] | undefined) => void;
  setFlagOption: (option: FlagOption, value: boolean) => void;
  setFlagOptions: (options: FlagOption[]) => void;
  toggleFlagOption: (option: FlagOption) => void;
  hasFlagOption: (option: FlagOption) => boolean;
  updateVerticalScroll: (position: number | null) => void;
  updateNumbersHorizontalScroll: (
    numbers: { type: BlockType; bits: BitIntResolution }[],
    position: BlocksScrollValue
  ) => void;
  setIntResolution: (resolution: BitIntResolution) => void;
  setSheet: (sheet: BitsSheet) => void;
}

const initialBitsState: () => BitsState = () => ({
  sheetId: '',
  int: new BitInt(0n, 64),
  intResolution: 64,
  revision: 0,
  focusedBlock: ['integer', 64, 0],
  hasHorizontalScroll: false,
  hasVerticalScroll: false,
  signMap: new SignMapResolution(64),
  scrollMap: new ScrollMap(),
  signSignal: 0,
  numberDefinitions: proxy(new NumberDefinitions(64)),
  converters: undefined,
  flagOptions: [],
});

export const useBitsStore = create<BitsStore>()((set, get) => ({
  ...initialBitsState(),
  reset() {
    set(initialBitsState());
  },
  focus(type, bits, blockIndex) {
    const focusedBlock: BlockFocus = [type, bits, blockIndex];
    set({ focusedBlock });
    useSheetsStore.getState().updateBitsSheet(get().sheetId, {
      focusedBlock,
    });
  },
  unfocus() {
    const focusedBlock: BlockFocus = [null, null, null];
    set({ focusedBlock });
    useSheetsStore.getState().updateBitsSheet(get().sheetId, {
      focusedBlock,
    });
  },
  setHasHorizontalScroll(hasHorizontalScroll) {
    set({ hasHorizontalScroll });
  },
  setHasVerticalScroll(hasVerticalScroll) {
    set({ hasVerticalScroll });
  },
  updateWord(index, wordBits, value) {
    const { sheetId, int } = get();

    int.setWordOf(index, wordBits, value);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      int: int.getValue(),
    });
  },
  randomWord(index, wordBits) {
    const { sheetId, int } = get();

    int.setRandomWordOf(index, wordBits);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      int: int.getValue(),
    });
  },
  toggleWordBit(index, wordBits, bitIndex) {
    const { sheetId, int } = get();

    int.toggleBitInWord(index, wordBits, bitIndex);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      int: int.getValue(),
    });
  },
  toggleWordSign(index, wordBits) {
    const { sheetId, signMap } = get();

    signMap.toggle(index, wordBits);

    set(state => ({ signSignal: state.signSignal + 1 }));

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      signMap: signMap.getMap(),
    });
  },
  shiftWordLeft(index, wordBits, shiftBits) {
    const { sheetId, int } = get();

    int.shiftWordLeft(index, wordBits, shiftBits);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      int: int.getValue(),
    });
  },
  shiftWordRight(index, wordBits, shiftBits) {
    const { sheetId, int, signMap } = get();

    const signed = signMap.get(index, wordBits);

    int.shiftWordRight(index, wordBits, signed, shiftBits);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      int: int.getValue(),
    });
  },
  shiftWordRightUnsigned(index, wordBits, shiftBits) {
    const { sheetId, int } = get();

    int.shiftWordRightUnsigned(index, wordBits, shiftBits);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      int: int.getValue(),
    });
  },
  bitwiseNot(index, wordBits) {
    const { sheetId, int } = get();

    int.bitwiseNotWord(index, wordBits);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      int: int.getValue(),
    });
  },
  updateColor32Part(index, part, value) {
    const { sheetId, int } = get();

    int.setColor32PartValue(index, part, value);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      int: int.getValue(),
    });
  },
  updateColor32(index, color, applyAlpha) {
    const { sheetId, int } = get();

    if (applyAlpha) {
      int.setColor32RGBA(index, color);
    } else {
      int.setColor32RGB(index, color);
    }

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      int: int.getValue(),
    });
  },
  setNumberVisibility(def, visible) {
    const { sheetId, intResolution, numberDefinitions } = get();

    if (def.bits === intResolution && def.type === 'integer') {
      return;
    }

    const current = numberDefinitions.definitions.find(
      d => d.type === def.type && d.bits === def.bits
    );

    if (!current || current.visible === visible) {
      return;
    }

    current.visible = visible;

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      numberDefinitions: numberDefinitions.definitions,
    });
  },
  toggleNumberVisibility(type, bits) {
    const { numberDefinitions } = get();
    const def = numberDefinitions.definitions.find(def => def.type === type && def.bits === bits);

    if (!def) {
      return;
    }

    def.visible = !def.visible;
  },
  setConverters(converters) {
    set({
      converters: Array.isArray(converters) ? [...converters] : undefined,
    });

    useSheetsStore.getState().updateBitsSheet(get().sheetId, {
      converters,
    });
  },
  setFlagOption(option, value) {
    const { sheetId, flagOptions } = get();
    const hasOption = flagOptions.includes(option);
    let newOptions: FlagOption[] | undefined;

    if (value && !hasOption) {
      newOptions = [...flagOptions, option];
    } else if (!value && hasOption) {
      newOptions = flagOptions.filter(opt => opt !== option);
    } else {
      return;
    }

    set({ flagOptions: newOptions });
    useSheetsStore.getState().updateBitsSheet(sheetId, {
      flagOptions: newOptions,
    });
  },
  setFlagOptions(options) {
    set({ flagOptions: [...options] });
    useSheetsStore.getState().updateBitsSheet(get().sheetId, {
      flagOptions: [...options],
    });
  },
  toggleFlagOption(option) {
    const { flagOptions, setFlagOption } = get();
    const hasOption = flagOptions.includes(option);
    setFlagOption(option, !hasOption);
  },
  hasFlagOption(option) {
    const { flagOptions } = get();
    return flagOptions.includes(option);
  },
  updateVerticalScroll(position: number | null) {
    const { sheetId, scrollMap } = get();

    if (!scrollMap) {
      return;
    }

    scrollMap.vertical = position;

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      scrollMap,
    });
  },
  updateNumbersHorizontalScroll(numbers, position) {
    const { sheetId, scrollMap } = get();

    if (!scrollMap) {
      return;
    }

    for (const { type, bits } of numbers) {
      scrollMap.blocks.set(type, bits, position);
    }

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      scrollMap,
    });
  },
  setIntResolution(resolution) {
    const { sheetId, int, intResolution, numberDefinitions } = get();

    if (intResolution === resolution) return;

    int.setResolution(resolution);
    numberDefinitions.changeResolution(resolution);

    set(state => ({
      intResolution: resolution,
      revision: state.revision + 1,
    }));

    useSheetsStore.getState().updateBitsSheet(sheetId, {
      int: int.getValue(),
      intResolution: resolution,
      numberDefinitions: numberDefinitions.definitions,
    });
  },
  setSheet(sheet) {
    set(state => {
      state.numberDefinitions.reset(sheet.intResolution, sheet.numberDefinitions);

      return {
        sheetId: sheet.id,
        int: new BitInt(sheet.int, sheet.intResolution),
        intResolution: sheet.intResolution,
        focusedBlock: sheet.focusedBlock,
        signMap: new SignMapResolution(sheet.intResolution, sheet.signMap),
        scrollMap: ScrollMap.fromScrollMap(sheet.scrollMap),
        converters: sheet.converters,
        flagOptions: sheet.flagOptions,
      };
    });
  },
}));

export function useWordValue(index: number, wordBits: number) {
  useBitsStore(state => state.revision);
  const int = useBitsStore(state => state.int);

  return int.getWordOf(index, wordBits);
}

export function useWordSign(index: BlockIndex, wordBits: BitIntResolution) {
  useBitsStore(state => state.signSignal);
  const signMap = useBitsStore(state => state.signMap);

  return signMap.get(index, wordBits);
}

export function useNumberSignes(bits: BitIntResolution, blocksCount: number) {
  useBitsStore(state => state.signSignal);
  const signMap = useBitsStore(state => state.signMap);
  const signes: boolean[] = [];

  for (let i = 0; i < blocksCount; i++) {
    signes.push(signMap.get(i, bits));
  }

  return signes;
}

export function useColorValues(index: number) {
  const revision = useBitsStore(state => state.revision);
  const int = useBitsStore(state => state.int);

  const info = useMemo(() => {
    const rgba = int.getColor32RGBA(index);

    return {
      revision,
      assoc: rgba,
      list: [rgba.r, rgba.g, rgba.b, rgba.a],
      alpha: rgba.alpha,
    };
  }, [revision, int, index]);

  return info;
}

export function useNumberDefinitions() {
  return useSnapshot(useBitsStore.getState().numberDefinitions);
}

export function useNumberConverters() {
  const converters = useBitsStore(state => state.converters);

  return useMemo(() => {
    // TODO: Move default converters to settings store
    return converters ?? DefaultIntConverters;
  }, [converters]);
}
