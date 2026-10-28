import { memo, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import {
  BlocksMinimap,
  BlocksMinimapRef,
  MinimapScrollPosition,
  uniformBoxes,
} from '@/words/ui/blocks-minimap';
import { useBitsStore } from '@/words/stores/bits-store';
import { selectSheetView, useViewStateStore } from '@/words/stores/view-state-store';
import { useFocusedIndex, useRowSigns } from '@/words/stores/number-sheet-hooks';
import { RowBlocks, RowBlocksRef } from './row-blocks';
import { markRowWidth } from './use-row-window';
import styles from './num-group.module.scss';

/** The session key of a row's horizontal position (`scroll.blocks`) */
export const rowScrollKey = (type: BlockType, bits: number) => `${type}:${bits}`;

export interface NumGroupRef {
  /**
   * Set the row's `scrollLeft` for a ScrLock sync (not reported as the user's scroll). Returns the
   * row's new position, or `null` when the row isn't shown.
   */
  syncTo(px: number): MinimapScrollPosition | null;
}

interface NumGroupProps {
  ref?: React.Ref<NumGroupRef>;
  sheetId: SheetId;
  type: BlockType;
  bits: BitIntResolution;
  blocksCount: number;
  isVisible: boolean;
  /** Bumped each time a sheet is shown: the row restores its saved position then */
  restoreKey: number;
  /** The user scrolled the row (each row passes its own type and bits) */
  onRowScroll?: (type: BlockType, bits: BitIntResolution, position: MinimapScrollPosition) => void;
}

function NumGroupComponent({
  ref,
  sheetId,
  type,
  bits,
  blocksCount,
  isVisible,
  restoreKey,
  onRowScroll,
}: NumGroupProps) {
  const bitsContainerRef = useRef<HTMLDivElement>(null);
  const minimapRef = useRef<BlocksMinimapRef>(null);
  const rowBlocksRef = useRef<RowBlocksRef>(null);
  // The portal box of a single-block row, in state: the block renders into it from its first commit
  const [singleBlockPortal, setSingleBlockPortal] = useState<HTMLDivElement | null>(null);
  const hasHorizontalScroll = useBitsStore(state => state.hasHorizontalScroll);
  const setHasHorizontalScroll = useBitsStore(state => state.setHasHorizontalScroll);
  const isIntegerGroup = type === 'integer';
  // Colour words have no sign
  const numSignMap = useRowSigns(sheetId, isIntegerGroup ? bits : 0);
  const horizontalFocusedBlockIndex = useFocusedIndex(sheetId, type, bits);
  // The boxes follow from the row: its blocks share its width equally
  const boxes = useMemo(() => uniformBoxes(type, bits, blocksCount), [type, bits, blocksCount]);
  // The saved position, read each time a sheet is shown and when the row is shown again
  const savedPosition = useMemo(
    () =>
      selectSheetView(useViewStateStore.getState(), sheetId).scroll.blocks[
        rowScrollKey(type, bits)
      ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sheetId, type, bits, restoreKey, isVisible]
  );
  // The row's scroller; when attached it gets its estimated width (the row window measures it
  // after), so the main inputs of wide blocks keep in view from the first frame
  const setScroller = useCallback(
    (scroller: HTMLDivElement | null) => {
      bitsContainerRef.current = scroller;

      if (scroller) {
        markRowWidth(scroller, type, bits);
      }
    },
    [type, bits]
  );
  const handleScroll = useCallback(
    (position: MinimapScrollPosition) => onRowScroll?.(type, bits, position),
    [type, bits, onRowScroll]
  );

  useImperativeHandle(ref, () => ({
    syncTo: (px: number) => {
      if (!bitsContainerRef.current || !minimapRef.current) {
        return null;
      }
      const position = minimapRef.current.scrollTo(px);
      // The blocks there mount now, not at the row's scroll event in the next frame
      rowBlocksRef.current?.follow(position.px);
      return position;
    },
  }));

  if (blocksCount <= 0 || !isVisible) {
    return null;
  }

  return (
    <div
      data-bits={bits}
      data-type={type}
      className={styles.group}
      style={{ '--has-scroll': hasHorizontalScroll ? '1' : '0' } as React.CSSProperties}
    >
      <BlocksMinimap
        ref={minimapRef}
        contentRef={bitsContainerRef}
        orientation="horizontal"
        boxes={boxes}
        savedPosition={savedPosition}
        restoreKey={restoreKey}
        size={23}
        hasScroll={hasHorizontalScroll}
        setHasScroll={setHasHorizontalScroll}
        containerStyle={{ borderTopLeftRadius: 4, borderTopRightRadius: 4 }}
        focusedBlockIndex={horizontalFocusedBlockIndex}
        signs={isIntegerGroup ? numSignMap : undefined}
        onScroll={handleScroll}
      />
      <div className="portal" ref={setSingleBlockPortal} />
      <div ref={setScroller} data-scrollable="true" className={styles.scroller}>
        <RowBlocks
          ref={rowBlocksRef}
          sheetId={sheetId}
          type={type}
          bits={bits}
          blocksCount={blocksCount}
          scrollerRef={bitsContainerRef}
          singleBlockPortal={singleBlockPortal}
          savedRatio={savedPosition}
          restoreKey={restoreKey}
          focusedIndex={horizontalFocusedBlockIndex}
        />
      </div>
    </div>
  );
}

export const NumGroup = memo(NumGroupComponent);
