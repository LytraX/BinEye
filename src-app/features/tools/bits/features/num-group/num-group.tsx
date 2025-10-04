import { useImperativeHandle, useRef } from 'react';
import { Box } from '@mui/joy';
import { BitIntResolution, BlockType } from '@domain/types';
import { useBitsStore } from '@/bits/stores/bits-store';
import { BitNum } from '../bitnum';
import { Minimap } from './minimap';
import { ColorNum } from '../colornum';

export interface NumGroupRef {
  scrollTo(position: number): void;
}

interface NumGroupProps {
  ref?: React.Ref<NumGroupRef>;
  type: BlockType;
  bits: BitIntResolution;
  blocksCount: number;
  onHorizontalScroll?: (position: number) => void;
}

export function NumGroup({ ref, type, bits, blocksCount, onHorizontalScroll }: NumGroupProps) {
  const bitsContainerRef = useRef<HTMLDivElement>(null);
  const singleBlockPortalRef = useRef<HTMLDivElement>(null);
  const intResolution = useBitsStore(state => state.intResolution);
  const hasScroll = useBitsStore(state => state.hasScroll);
  const numberDefinitions = useBitsStore(state => state.numberDefinitions);
  const isVisible = numberDefinitions.some(
    def =>
      (def.type === 'integer' && intResolution === bits) ||
      (def.type === type && def.bits === bits && def.visible)
  );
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
      sx={{
        mb: 1,
        borderRadius: 4,
        border: '1px solid var(--control-border-color)',
        'div[data-scrollable="true"]::-webkit-scrollbar': {
          display: 'none',
        },
        '--has-scroll': hasScroll ? '1' : '0',
      }}
    >
      <Minimap
        type={type}
        bits={bits}
        contentRef={bitsContainerRef}
        blockCount={blocksCount}
        onScroll={onHorizontalScroll}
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
              type="RGBA"
              index={index}
              bits={32}
              blocksCount={blocksCount}
            />
          ))}
      </Box>
    </Box>
  );
}
