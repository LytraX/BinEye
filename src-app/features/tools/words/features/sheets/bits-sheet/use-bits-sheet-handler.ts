import { useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import debounce from 'lodash.debounce';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';
import { BlocksMinimapRef } from '@/words/ui/blocks-minimap/types';
import { useBitsStore } from '@/words/stores/bits-store';
import { NumGroupRef } from '../../num-group';
import { SheetRef } from '../types';
import { BlockConfig, useBlockConfigs } from './use-block-configs';

export function useBitsSheetHandler({ ref }: { ref?: React.Ref<SheetRef> }) {
  const sheetId = useBitsStore(state => state.sheetId);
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

  const setNumberRef = useCallback(
    (key: string) => (el: NumGroupRef | null) => {
      if (el) {
        numbersGroupRefs.current.set(key, el);
      } else {
        numbersGroupRefs.current.delete(key);
      }
    },
    []
  );

  const handleNumberHorizontalScroll = useCallback(
    (position: number) => {
      if (!hasFlagOption('scroll-lock-horizontal')) {
        return;
      }

      numbersGroupRefs.current.forEach(ref => {
        ref?.scrollTo(position);
      });
    },
    [hasFlagOption]
  );

  // Create a stable debounced function
  const debouncedUpdateScroll = useMemo(
    () =>
      debounce((blocks: Pick<BlockConfig, 'type' | 'bits'>[], position: number | null) => {
        updateNumbersHorizontalScroll(blocks, position);
      }, 300),
    [updateNumbersHorizontalScroll]
  );

  // Return a stable callback that uses the debounced function
  const handleNumberHorizontalUpdateScroll = useCallback(
    (type: BlockType, bits: BitIntResolution) => (position: number | null) => {
      if (hasFlagOption('scroll-lock-horizontal')) {
        debouncedUpdateScroll(blockConfigs.all, position);
      } else {
        debouncedUpdateScroll([{ type, bits }], position);
      }
    },
    [blockConfigs.all, hasFlagOption, debouncedUpdateScroll]
  );

  // Create a stable debounced function for vertical scroll
  const debouncedVerticalScroll = useMemo(
    () =>
      debounce((position: number | null) => {
        updateVerticalScroll(position);
      }, 300),
    [updateVerticalScroll]
  );

  const handleVerticalScroll = useCallback(
    (position: number | null) => {
      debouncedVerticalScroll(position);
    },
    [debouncedVerticalScroll]
  );

  return {
    sheetId,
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
