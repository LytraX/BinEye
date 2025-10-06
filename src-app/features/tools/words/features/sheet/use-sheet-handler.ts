import { useEffect, useMemo, useRef } from 'react';
import { useBitsStore } from '@/words/stores/bits-store';
import { NumGroupRef } from '../num-group';
import { useBlockConfigs } from './use-block-configs';

export function useSheetHandler() {
  const intResolution = useBitsStore(state => state.intResolution);
  const hasFlagOption = useBitsStore(state => state.hasFlagOption);
  const hasVerticalScroll = useBitsStore(state => state.hasVerticalScroll);
  const setHasVerticalScroll = useBitsStore(state => state.setHasVerticalScroll);
  const focusedBlock = useBitsStore(state => state.focusedBlock);
  const blockConfigs = useBlockConfigs(intResolution);
  const blocksScrollableRef = useRef<HTMLDivElement>(null);
  const numbersGroupRefs = useRef<Map<string, NumGroupRef | null>>(new Map());
  const verticalFocusedBlockIndex = useMemo(() => {
    const [type, bits] = focusedBlock;
    let idx = 0;

    for (const config of blockConfigs.numbers) {
      if (!config.visible) {
        continue;
      }

      if (config.bits === bits && type === 'integer') {
        return idx;
      }

      idx++;
    }

    if (type === 'color32' && bits === 32 && blockConfigs.colorRgb.visible) {
      return idx;
    }

    return null;
  }, [focusedBlock, blockConfigs]);

  useEffect(() => {
    numbersGroupRefs.current.forEach((_ref, key) => {
      const exists = blockConfigs.numbers.find(cfg => `int-${cfg.bits}` === key);

      if (!exists) {
        numbersGroupRefs.current.delete(key);
      }
    });
  }, [blockConfigs]);

  const setNumberRef = (key: string) => (el: NumGroupRef | null) => {
    if (el) {
      numbersGroupRefs.current.set(key, el);
    } else {
      numbersGroupRefs.current.delete(key);
    }
  };

  const handleNumberHorizontalScroll = (position: number) => {
    if (!hasFlagOption('scroll-lock-horizontal')) {
      return;
    }

    numbersGroupRefs.current.forEach(ref => {
      ref?.scrollTo(position);
    });
  };

  return {
    blocksScrollableRef,
    setNumberRef,
    intResolution,
    blockConfigs,
    hasVerticalScroll,
    setHasVerticalScroll,
    verticalFocusedBlockIndex,
    handleNumberHorizontalScroll,
  };
}
