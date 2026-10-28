import { memo, useCallback, useImperativeHandle, useMemo, useRef } from 'react';
import { Box } from '@mui/joy';
import { BitIntResolution, BlockType, BlockTypes } from '@shared/tools/words/domain/blocks';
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
import { BitNum } from '../bitnum';
import { ColorNum } from '../colornum';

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
  const singleBlockPortalRef = useRef<HTMLDivElement>(null);
  const hasHorizontalScroll = useBitsStore(state => state.hasHorizontalScroll);
  const setHasHorizontalScroll = useBitsStore(state => state.setHasHorizontalScroll);
  const isIntegerGroup = type === 'integer';
  const isColorGroup = type === 'color32';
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
  const handleScroll = useCallback(
    (position: MinimapScrollPosition) => onRowScroll?.(type, bits, position),
    [type, bits, onRowScroll]
  );

  useImperativeHandle(ref, () => ({
    syncTo: (px: number) =>
      bitsContainerRef.current && minimapRef.current ? minimapRef.current.scrollTo(px) : null,
  }));

  if (blocksCount <= 0 || !isVisible) {
    return null;
  }

  return (
    <Box
      data-bits={bits}
      data-type={type}
      sx={{
        mb: 1,
        borderRadius: 4,
        border: '1px solid var(--control-border-color)',
        'div[data-scrollable="true"]::-webkit-scrollbar': {
          display: 'none',
        },
        '--has-scroll': hasHorizontalScroll ? '1' : '0',
      }}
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
      <Box className="portal" ref={singleBlockPortalRef} />
      <Box
        ref={bitsContainerRef}
        data-scrollable="true"
        sx={{
          display: 'flex',
          flexDirection: 'row',
          overflowX: 'auto',
          scrollbarWidth: 'none',
          msOverflowStyle: 'none',
          borderBottomLeftRadius: 4,
          borderBottomRightRadius: 4,
        }}
      >
        {isIntegerGroup &&
          Array.from({ length: blocksCount }, (_, index) => (
            <BitNum
              key={`number${bits}-block${index}`}
              sheetId={sheetId}
              data-bits={bits}
              data-type={BlockTypes.Integer}
              index={index}
              bits={bits}
              blocksCount={blocksCount}
              singleBlockPortalRef={blocksCount === 1 ? singleBlockPortalRef : undefined}
              showBits={isIntegerGroup}
              showBases={isIntegerGroup}
            />
          ))}
        {isColorGroup &&
          Array.from({ length: blocksCount }, (_, index) => (
            <ColorNum
              key={`color-${index}`}
              sheetId={sheetId}
              data-bits={bits}
              data-type={BlockTypes.Color32}
              // type="RGBA"
              index={index}
              bits={32}
              blocksCount={blocksCount}
            />
          ))}
      </Box>
    </Box>
  );
}

export const NumGroup = memo(NumGroupComponent);
