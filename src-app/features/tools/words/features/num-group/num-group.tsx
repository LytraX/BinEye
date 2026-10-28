import { memo, useCallback, useImperativeHandle, useRef } from 'react';
import { Box } from '@mui/joy';
import { BitIntResolution, BlockType, BlockTypes } from '@shared/tools/words/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { BlocksMinimap } from '@/words/ui/blocks-minimap';
import { useBitsStore } from '@/words/stores/bits-store';
import { useFocusedIndex, useRowSigns } from '@/words/stores/number-sheet-hooks';
import { BitNum } from '../bitnum';
import { ColorNum } from '../colornum';

export interface NumGroupRef {
  scrollTo(position: number): void;
}

interface NumGroupProps {
  ref?: React.Ref<NumGroupRef>;
  sheetId: SheetId;
  type: BlockType;
  bits: BitIntResolution;
  blocksCount: number;
  isVisible: boolean;
  /** The saved horizontal position to start from (ratio; `null` scrolls to 0, absent keeps it) */
  initialPosition?: number | null;
  onHorizontalScroll?: (position: number) => void;
  /** A row's scroll position changed (each row passes its own type and bits) */
  onHorizontalUpdateScroll?: (
    type: BlockType,
    bits: BitIntResolution,
    position: number | null
  ) => void;
}

function NumGroupComponent({
  ref,
  sheetId,
  type,
  bits,
  blocksCount,
  isVisible,
  initialPosition,
  onHorizontalScroll,
  onHorizontalUpdateScroll,
}: NumGroupProps) {
  const bitsContainerRef = useRef<HTMLDivElement>(null);
  const singleBlockPortalRef = useRef<HTMLDivElement>(null);
  const hasHorizontalScroll = useBitsStore(state => state.hasHorizontalScroll);
  const setHasHorizontalScroll = useBitsStore(state => state.setHasHorizontalScroll);
  const isIntegerGroup = type === 'integer';
  const isColorGroup = type === 'color32';
  // Colour words have no sign
  const numSignMap = useRowSigns(sheetId, isIntegerGroup ? bits : 0);
  const horizontalFocusedBlockIndex = useFocusedIndex(sheetId, type, bits);
  const handleUpdateScroll = useCallback(
    (position: number | null) => onHorizontalUpdateScroll?.(type, bits, position),
    [type, bits, onHorizontalUpdateScroll]
  );

  useImperativeHandle(ref, () => ({
    scrollTo: (position: number) => {
      if (bitsContainerRef.current) {
        bitsContainerRef.current.scrollLeft = position;
      }
    },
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
        contentRef={bitsContainerRef}
        orientation="horizontal"
        initialPosition={initialPosition}
        size={23}
        hasScroll={hasHorizontalScroll}
        setHasScroll={setHasHorizontalScroll}
        containerStyle={{ borderTopLeftRadius: 4, borderTopRightRadius: 4 }}
        focusedBlockIndex={horizontalFocusedBlockIndex}
        signes={isIntegerGroup ? numSignMap : undefined}
        onScroll={onHorizontalScroll}
        onUpdateScroll={handleUpdateScroll}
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
