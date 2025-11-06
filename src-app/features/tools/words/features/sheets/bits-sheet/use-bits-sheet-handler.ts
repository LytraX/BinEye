import { useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import debounce from 'lodash.debounce';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';
import { BlocksMinimapRef } from '@/words/ui/blocks-minimap/types';
import { useBitsStore } from '@/words/stores/bits-store';
import { NumGroupRef } from '../../num-group';
import { useBlockConfigs } from './use-block-configs';
import { SheetRef } from '../types';

export function useBitsSheetHandler({ ref }: { ref?: React.Ref<SheetRef> }) {
  const intResolution = useBitsStore(state => state.intResolution);
  const hasFlagOption = useBitsStore(state => state.hasFlagOption);
  const hasVerticalScroll = useBitsStore(state => state.hasVerticalScroll);
  const setHasVerticalScroll = useBitsStore(state => state.setHasVerticalScroll);
  const focusedBlock = useBitsStore(state => state.focusedBlock);
  const scrollMap = useBitsStore(state => state.scrollMap);
  const updateVerticalScroll = useBitsStore(state => state.updateVerticalScroll);
  const updateNumbersHorizontalScroll = useBitsStore(state => state.updateNumbersHorizontalScroll);
  const blockConfigs = useBlockConfigs(intResolution);
  const minimapRef = useRef<BlocksMinimapRef>(null);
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

  useImperativeHandle(ref, () => ({
    reset: () => {
      minimapRef.current?.reset();
      numbersGroupRefs.current.forEach(ref => {
        ref?.scrollTo(0);
      });
    },
  }));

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

  const handleNumberHorizontalUpdateScroll = useMemo(
    () => (type: BlockType, bits: BitIntResolution) =>
      debounce((position: number | null) => {
        if (hasFlagOption('scroll-lock-horizontal')) {
          updateNumbersHorizontalScroll(blockConfigs.all, position);
        } else {
          updateNumbersHorizontalScroll([{ type, bits }], position);
        }
      }, 300),
    [blockConfigs.all, hasFlagOption, updateNumbersHorizontalScroll]
  );

  const handleVerticalScroll = useMemo(
    () =>
      debounce((position: number) => {
        updateVerticalScroll(position);
      }, 300),
    [updateVerticalScroll]
  );

  return {
    blocksScrollableRef,
    minimapRef,
    setNumberRef,
    intResolution,
    blockConfigs,
    scrollMap,
    hasVerticalScroll,
    setHasVerticalScroll,
    verticalFocusedBlockIndex,
    handleNumberHorizontalScroll,
    handleNumberHorizontalUpdateScroll,
    handleVerticalScroll,
  };
}
