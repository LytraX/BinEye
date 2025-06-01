import { useMemo } from 'react';
import { useBitsStore } from '../bits-store';

export function useSheetHandler() {
  const intResolution = useBitsStore(state => state.intResolution);
  const {
    blocksCount128,
    blocksCount64,
    blocksCount32,
    blocksCount16,
    blocksCount8,
  } = useMemo(
    () => ({
      blocksCount128: Math.floor(intResolution / 128),
      blocksCount64: Math.floor(intResolution / 64),
      blocksCount32: Math.floor(intResolution / 32),
      blocksCount16: Math.floor(intResolution / 16),
      blocksCount8: Math.floor(intResolution / 8),
    }),
    [intResolution]
  );

  return {
    blocksCount128,
    blocksCount64,
    blocksCount32,
    blocksCount16,
    blocksCount8,
  };
}
