import { memo, useImperativeHandle, useMemo, useRef } from 'react';
import { Box } from '@mui/joy';
import { BitIntResolution, BlockType, BlockTypes } from '@shared/tools/words/domain/blocks';
import { BlocksMinimap } from '@/words/ui/blocks-minimap';
import { useBitsStore, useNumberSignes } from '@/words/stores/bits-store';
import { BitNum } from '../bitnum';
import { ColorNum } from '../colornum';

export interface NumGroupRef {
  scrollTo(position: number): void;
}

interface NumGroupProps {
  ref?: React.Ref<NumGroupRef>;
  type: BlockType;
  bits: BitIntResolution;
  blocksCount: number;
  isVisible: boolean;
  onHorizontalScroll?: (position: number) => void;
  onHorizontalUpdateScroll?: (position: number | null) => void;
}

function NumGroupComponent({
  ref,
  type,
  bits,
  blocksCount,
  isVisible,
  onHorizontalScroll,
  onHorizontalUpdateScroll,
}: NumGroupProps) {
  const bitsContainerRef = useRef<HTMLDivElement>(null);
  const singleBlockPortalRef = useRef<HTMLDivElement>(null);
  const hasHorizontalScroll = useBitsStore(state => state.hasHorizontalScroll);
  const setHasHorizontalScroll = useBitsStore(state => state.setHasHorizontalScroll);
  const scrollMap = useBitsStore(state => state.scrollMap);
  const numSignMap = useNumberSignes(bits, blocksCount);
  const focusedBlock = useBitsStore(state => state.focusedBlock);
  const horizontalFocusedBlockIndex = useMemo(() => {
    const [focusType, focusBits, focusIndex] = focusedBlock;

    if (focusType === type && focusBits === bits) {
      return focusIndex;
    }

    return null;
  }, [type, bits, focusedBlock]);

  const isIntegerGroup = type === 'integer';
  const isColorGroup = type === 'color32';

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
        initialPosition={scrollMap.blocks.get(type, bits)}
        size={23}
        hasScroll={hasHorizontalScroll}
        setHasScroll={setHasHorizontalScroll}
        containerStyle={{ borderTopLeftRadius: 4, borderTopRightRadius: 4 }}
        focusedBlockIndex={horizontalFocusedBlockIndex}
        signes={isIntegerGroup ? numSignMap : undefined}
        onScroll={onHorizontalScroll}
        onUpdateScroll={onHorizontalUpdateScroll}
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
