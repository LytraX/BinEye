import { useMemo } from 'react';
import { BitIntResolution } from '@domain/types';
import { useBitsStore } from '@/words/stores';

interface BlockConfig {
  bits: BitIntResolution;
  blocksCount: number;
  visible: boolean;
}

interface BlocksConfig {
  numbers: BlockConfig[];
  colorRgb: BlockConfig;
}

export function useBlockConfigs(resolution: BitIntResolution): BlocksConfig {
  const numberDefinitions = useBitsStore(state => state.numberDefinitions);

  return useMemo(() => {
    const config: BlocksConfig = {
      numbers: [],
      colorRgb: {
        bits: 32,
        blocksCount: resolution / 8,
        visible:
          numberDefinitions.find(def => def.type === 'color32' && def.bits === 32)?.visible ===
          true,
      },
    };
    let currentBits = resolution;

    while (currentBits >= 8) {
      config.numbers.push({
        bits: currentBits,
        blocksCount: resolution / currentBits,
        visible:
          numberDefinitions.find(
            def =>
              (def.type === 'integer' && resolution === currentBits) ||
              (def.type === 'integer' && def.bits === currentBits && def.visible)
          )?.visible === true,
      });
      currentBits = (currentBits / 2) as BitIntResolution;
    }

    return config;
  }, [resolution, numberDefinitions]);
}
