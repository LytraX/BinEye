import { useMemo } from 'react';
import { create } from 'zustand';
import { BitIntResolution, BlockIndex, BlockType, FlagOption } from '@domain/types';
import { ColorRGBAByteIndexBE, RGBAColor } from '@domain/colors';
import { SignMap } from '@data-access/signmap';
import { BitInt } from '@data-access/bitint';
import { ScrollMap } from '@data-access/scrollmap';
import { BitsSheet } from '@data-access/bitssheet';
import { BlocksScrollValue } from '@data-access/blocks-scrollmap';
import { useSheetsStore } from './sheets-store';

export type BlockFocus = [BlockType | null, BitIntResolution | null, BlockIndex | null];

export interface NumberDefinition {
  type: BlockType;
  bits: number;
  visible: boolean;
}

export const Default64BitNumberDefinitions: NumberDefinition[] = [
  { type: 'integer', bits: 32, visible: true },
  { type: 'integer', bits: 16, visible: true },
  { type: 'integer', bits: 8, visible: true },
  { type: 'color32', bits: 32, visible: true },
];

export const DefaultIntConverters = ['A2', 'A8', 'A16'];

interface BitsState {
  sheetId: string;
  int: BitInt;
  intResolution: BitIntResolution;
  revision: number;
  focusedBlock: BlockFocus;
  hasHorizontalScroll: boolean;
  hasVerticalScroll: boolean;
  signMap: SignMap;
  scrollMap: ScrollMap;
  signSignal: number;
  numberDefinitions: NumberDefinition[];
  converters: string[];
  flagOptions: FlagOption[];
}

interface BitsStore extends BitsState {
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
  setConverters: (converters: string[]) => void;
  setFlagOption: (option: FlagOption, value: boolean) => void;
  setFlagOptions: (options: FlagOption[]) => void;
  toggleFlagOption: (option: FlagOption) => void;
  hasFlagOption: (option: FlagOption) => boolean;
  updateVerticalScroll: (position: number) => void;
  updateNumbersHorizontalScroll: (
    numbers: { type: BlockType; bits: BitIntResolution }[],
    position: BlocksScrollValue
  ) => void;
  setIntResolution: (resolution: BitIntResolution) => void;
  setSheet: (sheet: BitsSheet) => void;
}

export const useBitsStore = create<BitsStore>()((set, get) => ({
  sheetId: '',
  int: new BitInt(0n, 64),
  intResolution: 64,
  revision: 0,
  focusedBlock: ['integer', 64, 0],
  hasHorizontalScroll: false,
  hasVerticalScroll: false,
  signMap: new SignMap(64),
  scrollMap: new ScrollMap(),
  signSignal: 0,
  numberDefinitions: Default64BitNumberDefinitions,
  converters: DefaultIntConverters,
  flagOptions: [],
  focus(type, bits, blockIndex) {
    const focusedBlock: BlockFocus = [type, bits, blockIndex];
    set({ focusedBlock });
    useSheetsStore.getState().updateSheet(get().sheetId, {
      focusedBlock,
    });
  },
  unfocus() {
    const focusedBlock: BlockFocus = [null, null, null];
    set({ focusedBlock });
    useSheetsStore.getState().updateSheet(get().sheetId, {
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
    const { int } = get();

    int.setWordOf(index, wordBits, value);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      int: int.getValue(),
    });
  },
  randomWord(index, wordBits) {
    const { int } = get();

    int.setRandomWordOf(index, wordBits);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      int: int.getValue(),
    });
  },
  toggleWordBit(index, wordBits, bitIndex) {
    const { int } = get();

    int.toggleBitInWord(index, wordBits, bitIndex);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      int: int.getValue(),
    });
  },
  toggleWordSign(index, wordBits) {
    const { signMap } = get();

    signMap.toggle(index, wordBits);

    set(state => ({ signSignal: state.signSignal + 1 }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      signMap: signMap.getMap(),
    });
  },
  shiftWordLeft(index, wordBits, shiftBits) {
    const { int } = get();

    int.shiftWordLeft(index, wordBits, shiftBits);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      int: int.getValue(),
    });
  },
  shiftWordRight(index, wordBits, shiftBits) {
    const { int, signMap } = get();

    const signed = signMap.get(index, wordBits);

    int.shiftWordRight(index, wordBits, signed, shiftBits);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      int: int.getValue(),
    });
  },
  shiftWordRightUnsigned(index, wordBits, shiftBits) {
    const { int } = get();

    int.shiftWordRightUnsigned(index, wordBits, shiftBits);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      int: int.getValue(),
    });
  },
  bitwiseNot(index, wordBits) {
    const { int } = get();

    int.bitwiseNotWord(index, wordBits);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      int: int.getValue(),
    });
  },
  updateColor32Part(index, part, value) {
    const { int } = get();

    int.setColor32PartValue(index, part, value);

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      int: int.getValue(),
    });
  },
  updateColor32(index, color, applyAlpha) {
    const { int } = get();

    if (applyAlpha) {
      int.setColor32RGBA(index, color);
    } else {
      int.setColor32RGB(index, color);
    }

    set(state => ({ revision: state.revision + 1 }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      int: int.getValue(),
    });
  },
  setNumberVisibility(def, visible) {
    const { numberDefinitions } = get();
    const current = numberDefinitions.find(d => d.type === def.type && d.bits === def.bits);

    if (!current || current.visible === visible) {
      return;
    }

    current.visible = visible;

    const numDefs = [...numberDefinitions];

    set(state => ({
      numberDefinitions: numDefs,
      revision: state.revision + 1,
    }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      numberDefinitions: [...numberDefinitions],
    });
  },
  toggleNumberVisibility(type, bits) {
    const { numberDefinitions } = get();
    const def = numberDefinitions.find(def => def.type === type && def.bits === bits);

    if (!def) {
      return;
    }

    def.visible = !def.visible;

    set(state => ({
      numberDefinitions: [...numberDefinitions],
      revision: state.revision + 1,
    }));
  },
  setConverters(converters) {
    set({
      converters: [...converters],
    });

    useSheetsStore.getState().updateSheet(get().sheetId, {
      converters,
    });
  },
  setFlagOption(option, value) {
    const { flagOptions } = get();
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
    useSheetsStore.getState().updateSheet(get().sheetId, {
      flagOptions: newOptions,
    });
  },
  setFlagOptions(options) {
    set({ flagOptions: [...options] });
    useSheetsStore.getState().updateSheet(get().sheetId, {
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
  updateVerticalScroll(position: number) {
    const { scrollMap } = get();

    if (!scrollMap) {
      return;
    }

    scrollMap.vertical = position;

    useSheetsStore.getState().updateSheet(get().sheetId, {
      scrollMap,
    });
  },
  updateNumbersHorizontalScroll(numbers, position) {
    const { scrollMap } = get();

    if (!scrollMap) {
      return;
    }

    for (const { type, bits } of numbers) {
      scrollMap.blocks.set(type, bits, position);
    }

    useSheetsStore.getState().updateSheet(get().sheetId, {
      scrollMap,
    });
  },
  setIntResolution(resolution) {
    const { int, intResolution, numberDefinitions } = get();

    if (intResolution === resolution) return;

    int.setResolution(resolution);

    const newNumDefinitions: NumberDefinition[] = [];

    for (let res = resolution / 2; res >= 8; res /= 2) {
      const def = numberDefinitions.find(d => d.type === 'integer' && d.bits === res);

      if (def) {
        newNumDefinitions.push(def);
        continue;
      }

      newNumDefinitions.push({ type: 'integer', bits: res, visible: true });
    }

    const def = numberDefinitions.find(d => d.type === 'color32' && d.bits === 32);

    if (def) {
      newNumDefinitions.push(def);
    } else {
      newNumDefinitions.push({ type: 'color32', bits: 32, visible: true });
    }

    set(state => ({
      intResolution: resolution,
      numberDefinitions: newNumDefinitions,
      revision: state.revision + 1,
    }));

    useSheetsStore.getState().updateSheet(get().sheetId, {
      int: int.getValue(),
      intResolution: resolution,
      numberDefinitions: newNumDefinitions,
    });
  },
  setSheet(sheet) {
    set({
      sheetId: sheet.id,
      int: new BitInt(sheet.int, sheet.intResolution),
      intResolution: sheet.intResolution,
      focusedBlock: sheet.focusedBlock,
      signMap: new SignMap(sheet.intResolution, sheet.signMap),
      scrollMap: ScrollMap.fromScrollMap(sheet.scrollMap),
      numberDefinitions: sheet.numberDefinitions,
      converters: sheet.converters,
      flagOptions: sheet.flagOptions,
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
