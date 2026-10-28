import { useMemo } from 'react';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';
import { useNumberDefinitions } from '@/words/stores';

export interface BlockConfig {
  type: BlockType;
  bits: BitIntResolution;
  blocksCount: number;
  visible: boolean;
}

export interface BlocksConfig {
  all: BlockConfig[];
  numbers: BlockConfig[];
  colorRgb: BlockConfig;
}

export function useBlockConfigs(resolution: BitIntResolution): BlocksConfig {
  const numberDefinitions = useNumberDefinitions();

  return useMemo(() => {
    const config: BlocksConfig = {
      all: [],
      numbers: [],
      colorRgb: {
        type: 'color32',
        bits: 32,
        blocksCount: resolution / 8,
        visible:
          numberDefinitions.definitions.find(def => def.type === 'color32' && def.bits === 32)
            ?.visible === true,
      },
    };
    let currentBits = resolution;

    while (currentBits >= 8) {
      const item: BlockConfig = {
        type: 'integer',
        bits: currentBits,
        blocksCount: resolution / currentBits,
        visible:
          currentBits === resolution || // Base integer is always visible
          numberDefinitions.definitions.find(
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
