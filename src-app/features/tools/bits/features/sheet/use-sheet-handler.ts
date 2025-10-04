import { useEffect, useRef } from 'react';
import { useBitsStore } from '@/bits/stores/bits-store';
import { NumGroupRef } from '../num-group';
import { useBlockConfigs } from './use-block-configs';

export function useSheetHandler() {
  const intResolution = useBitsStore(state => state.intResolution);
  const hasFlagOption = useBitsStore(state => state.hasFlagOption);
  const blockConfigs = useBlockConfigs(intResolution);
  const numbersGroupRefs = useRef<Map<string, NumGroupRef | null>>(new Map());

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
    intResolution,
    blockConfigs,
    setNumberRef,
    handleNumberHorizontalScroll,
  };
}
