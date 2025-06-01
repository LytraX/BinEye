import { useRef } from 'react';
import { Box } from '@mui/joy';
import { BitIntResolution } from '@data-access/bitint';
import { useBitsStore } from '../bits-store';
import { BitNum } from '../bitnum';
import { Minimap } from './minimap';

interface BitNumGroupProps {
  bits: BitIntResolution;
  blocksCount: number;
}

export function BitNumGroup({ bits, blocksCount }: BitNumGroupProps) {
  const bitsContainerRef = useRef<HTMLDivElement>(null);
  const singleBlockPortalRef = useRef<HTMLDivElement>(null);
  const hasScroll = useBitsStore(state => state.hasScroll);

  if (blocksCount <= 0) {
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
        bits={bits}
        contentRef={bitsContainerRef}
        height={23}
        thumbColor="rgba(100, 100, 100, 0.2)"
        thumbHoverColor="rgba(100, 100, 100, 0.4)"
        blockCount={blocksCount}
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
        {Array.from({ length: blocksCount }, (_, index) => (
          <BitNum
            key={`number${bits}-block${index}`}
            index={index}
            bits={bits}
            blocksCount={blocksCount}
            singleBlockPortalRef={
              blocksCount === 1 ? singleBlockPortalRef : undefined
            }
          />
        ))}
      </Box>
    </Box>
  );
}
