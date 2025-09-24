import { useMemo } from 'react';
import { BitIntResolution } from '@domain/types';

interface BlocksConfig {
  numbers: {
    bits: BitIntResolution;
    blocksCount: number;
  }[];
  colorRgb: {
    bits: BitIntResolution;
    blocksCount: number;
  };
}

export function useBlockConfigs(resolution: BitIntResolution): BlocksConfig {
  return useMemo(() => {
    const config: BlocksConfig = {
      numbers: [],
      colorRgb: {
        bits: 32,
        blocksCount: resolution / 8,
      },
    };
    let currentBits = resolution;

    while (currentBits >= 8) {
      config.numbers.push({
        bits: currentBits,
        blocksCount: resolution / currentBits,
      });
      currentBits = (currentBits / 2) as BitIntResolution;
    }

    return config;
  }, [resolution]);
}
