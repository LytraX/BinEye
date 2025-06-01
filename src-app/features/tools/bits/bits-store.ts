import { createContext } from 'react';
import { createStore, StoreApi } from 'zustand';
import { BlockIndex } from '@data-access/blocks';
import { BitInt, BitIntResolution } from '@data-access/bitint';
import {
  createAtomicStoreContextProvider,
  createStoreContextHook,
} from '@utils/store/zustand';
import { useSheetsStore } from './sheets-store';

type BlockFocus = [BitIntResolution | null, BlockIndex | null];

interface BitsState {
  sheetId: string;
  int: BitInt;
  intResolution: BitIntResolution;
  revision: number;
  focusedBlock: BlockFocus;
  hasScroll: boolean;
}

interface BitsStore extends BitsState {
  focus: (bits: BitIntResolution, blockIndex: BlockIndex) => void;
  unfocus: () => void;
  setHasScroll: (hasScroll: boolean) => void;
  updateWord: (
    index: number,
    wordBits: number,
    value: bigint | number | string
  ) => void;
  toggleWordBit: (index: number, wordBits: number, bitIndex: number) => void;
}

const createBitsStore = (initProps?: Partial<BitsState>) => {
  const DEFAULT_PROPS: BitsState = {
    sheetId: '',
    int: new BitInt(0n, 64),
    intResolution: 64,
    revision: 0,
    focusedBlock: [null, null],
    hasScroll: false,
  };

  return createStore<BitsStore>()((set, get) => ({
    ...DEFAULT_PROPS,
    ...initProps,
    focus(bits, blockIndex) {
      const focusedBlock: BlockFocus = [bits, blockIndex];
      set({ focusedBlock });
      useSheetsStore.getState().updateSheet(get().sheetId, {
        focusedBlock,
      });
    },
    unfocus() {
      const focusedBlock: BlockFocus = [null, null];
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
  }));
};

const BitsStoreContext = createContext<StoreApi<BitsStore>>(
  {} as StoreApi<BitsStore>
);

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
