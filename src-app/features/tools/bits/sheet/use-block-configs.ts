import { useMemo } from 'react';
import { BitIntResolution } from '@domain/types';

interface BlockConfig {
  bits: BitIntResolution;
  blocksCount: number;
}

export function useBlockConfigs(resolution: BitIntResolution): BlockConfig[] {
  return useMemo(() => {
    const configs: BlockConfig[] = [];
    let currentBits = resolution;

    while (currentBits >= 8) {
      configs.push({
        bits: currentBits,
        blocksCount: resolution / currentBits,
      });
      currentBits = (currentBits / 2) as BitIntResolution;
    }

    return configs;
  }, [resolution]);
}
