import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { BlockIndex } from '@data-access/blocks';
import { BitInt, BitIntResolution } from '@data-access/bitint';
import { createStorageSuperJson } from '@utils/store/zustand';

interface BitsState {
  int: BitInt;
  intResolution: BitIntResolution;
  revision: number;
  focusedBlock: [BitIntResolution | null, BlockIndex | null];
  hasScroll: boolean;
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

export const useBitsStore = create<BitsState>()(
  persist(
    (set, get) => ({
      int: new BitInt(0n, 64),
      intResolution: 64,
      revision: 0,
      focusedBlock: [null, null],
      hasScroll: false,
      focus(bits, blockIndex) {
        set({
          focusedBlock: [bits, blockIndex],
        });
      },
      unfocus() {
        set({
          focusedBlock: [null, null],
        });
      },
      setHasScroll(hasScroll) {
        set({ hasScroll });
      },
      updateWord(index, wordBits, value) {
        const { int } = get();
        int.setWordOf(index, wordBits, value);
        set(state => ({ revision: state.revision + 1 }));
      },
      toggleWordBit(index, wordBits, bitIndex) {
        const { int } = get();
        int.toggleBitInWord(index, wordBits, bitIndex);
        set(state => ({ revision: state.revision + 1 }));
      },
    }),
    {
      name: 'bits-storage',
      version: 1,
      storage: createStorageSuperJson<BitsState>(),
      partialize: state => ({
        int: state.int,
        intResolution: state.intResolution,
        focusedBlock: state.focusedBlock,
      }),
    }
  )
);

export function useWordValue(index: number, wordBits: number) {
  useBitsStore(state => state.revision);
  const int = useBitsStore(state => state.int);

  return int.getWordOf(index, wordBits);
}
