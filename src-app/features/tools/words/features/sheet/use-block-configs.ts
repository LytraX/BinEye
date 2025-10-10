import { useMemo } from 'react';
import { BitIntResolution, BlockType } from '@domain/types';
import { useBitsStore } from '@/words/stores';

interface BlockConfig {
  type: BlockType;
  bits: BitIntResolution;
  blocksCount: number;
  visible: boolean;
}

interface BlocksConfig {
  all: BlockConfig[];
  numbers: BlockConfig[];
  colorRgb: BlockConfig;
}

export function useBlockConfigs(resolution: BitIntResolution): BlocksConfig {
  const numberDefinitions = useBitsStore(state => state.numberDefinitions);

  return useMemo(() => {
    const config: BlocksConfig = {
      all: [],
      numbers: [],
      colorRgb: {
        type: 'color32',
        bits: 32,
        blocksCount: resolution / 8,
        visible:
          numberDefinitions.find(def => def.type === 'color32' && def.bits === 32)?.visible ===
          true,
      },
    };
    let currentBits = resolution;

    while (currentBits >= 8) {
      const item: BlockConfig = {
        type: 'integer',
        bits: currentBits,
        blocksCount: resolution / currentBits,
        visible:
          numberDefinitions.find(
            def =>
              (def.type === 'integer' && resolution === currentBits) ||
              (def.type === 'integer' && def.bits === currentBits && def.visible)
          )?.visible === true,
      };
      config.all.push(item);
      config.numbers.push(item);
      currentBits = (currentBits / 2) as BitIntResolution;
    }

    config.all.push(config.colorRgb);

    return config;
  }, [resolution, numberDefinitions]);
}
