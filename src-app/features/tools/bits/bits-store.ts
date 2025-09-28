import { createContext, useMemo } from 'react';
import { createStore, StoreApi } from 'zustand';
import { BitIntResolution, BlockIndex, BlockType } from '@domain/types';
import { ColorRGBAByteIndexBE, RGBAColor } from '@domain/colors';
import { createAtomicStoreContextProvider, createStoreContextHook } from '@utils/store/zustand';
import { SignMap } from '@data-access/signmap';
import { BitInt } from '@data-access/bitint';
import { useSheetsStore } from './sheets-store';

export type BlockFocus = [BlockType | null, BitIntResolution | null, BlockIndex | null];

interface BitsState {
  sheetId: string;
  int: BitInt;
  intResolution: BitIntResolution;
  revision: number;
  focusedBlock: BlockFocus;
  hasScroll: boolean;
  signMap: SignMap;
  signSignal: number;
}

interface BitsStore extends BitsState {
  focus: (type: BlockType, bits: BitIntResolution, blockIndex: BlockIndex) => void;
  unfocus: () => void;
  setHasScroll: (hasScroll: boolean) => void;
  updateWord: (index: number, wordBits: number, value: bigint | number | string) => void;
  toggleWordBit: (index: BlockIndex, wordBits: BitIntResolution, bitIndex: number) => void;
  toggleWordSign: (index: BlockIndex, wordBits: BitIntResolution) => void;
  updateColor32Part: (index: number, part: ColorRGBAByteIndexBE, value: number) => void;
  updateColor32: (index: number, color: RGBAColor, applyAlpha: boolean) => void;
  setIntResolution: (resolution: BitIntResolution) => void;
}

const createBitsStore = (initProps?: Partial<BitsState>) => {
  const DEFAULT_PROPS: BitsState = {
    sheetId: '',
    int: new BitInt(0n, 64),
    intResolution: 64,
    revision: 0,
    focusedBlock: [null, null, null],
    hasScroll: false,
    signMap: new SignMap(64),
    signSignal: 0,
  };

  return createStore<BitsStore>()((set, get) => ({
    ...DEFAULT_PROPS,
    ...initProps,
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
    setHasScroll(hasScroll) {
      set({ hasScroll });
    },
    updateWord(index, wordBits, value) {
      const { int } = get();

      int.setWordOf(index, wordBits, value);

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
    setIntResolution(resolution) {
      const { int, intResolution } = get();

      if (intResolution === resolution) return;

      int.setResolution(resolution);

      set(state => ({
        intResolution: resolution,
        revision: state.revision + 1,
      }));

      useSheetsStore.getState().updateSheet(get().sheetId, {
        int: int.getValue(),
        intResolution: resolution,
      });
    },
  }));
};

const BitsStoreContext = createContext<StoreApi<BitsStore>>({} as StoreApi<BitsStore>);

export const BitsStoreProvider = createAtomicStoreContextProvider(
  createBitsStore,
  BitsStoreContext
);

export const useBitsStore = createStoreContextHook(BitsStoreContext);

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
