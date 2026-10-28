import { memo } from 'react';
import { Box } from '@mui/joy';
import { BlocksMinimap } from '@/words/ui/blocks-minimap';
import { NumGroup } from '../../num-group';
import { BitsSheetToolbar } from './bits-sheet-toolbar';
import { useBitsSheetHandler } from './use-bits-sheet-handler';
import { SheetProps } from '../types';

function BitsSheetComponent({ ref }: SheetProps) {
  const {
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
  } = useBitsSheetHandler({ ref });

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateRows: 'auto 1fr',
        gridTemplateColumns: '1fr auto',
        width: '100%',
      }}
    >
      <BitsSheetToolbar sheetId={sheetId} sx={{ gridColumn: '1 / -1' }} />
      <Box
        ref={blocksScrollableRef}
        data-scrollable="true"
        sx={{
          overflowY: 'auto',
          scrollbarWidth: 'none',
          msOverflowStyle: 'none',
          px: 1,
        }}
      >
        {blockConfigs.numbers.map(({ bits, blocksCount, visible }) => (
          <NumGroup
            ref={setNumberRef(`int-${bits}`)}
            key={`bitnum-${bits}`}
            type="integer"
            bits={bits}
            blocksCount={blocksCount}
            isVisible={visible}
            onHorizontalScroll={handleNumberHorizontalScroll}
            onHorizontalUpdateScroll={handleNumberHorizontalUpdateScroll('integer', bits)}
          />
        ))}
        <NumGroup
          ref={setNumberRef(`color32`)}
          type="color32"
          bits={32}
          blocksCount={intResolution / 32}
          isVisible={blockConfigs.colorRgb.visible}
          onHorizontalScroll={handleNumberHorizontalScroll}
          onHorizontalUpdateScroll={handleNumberHorizontalUpdateScroll('color32', 32)}
        />
      </Box>
      <BlocksMinimap
        ref={minimapRef}
        contentRef={blocksScrollableRef}
        orientation="vertical"
        initialPosition={scrollMap.vertical}
        size={32}
        hasScroll={hasVerticalScroll}
        setHasScroll={setHasVerticalScroll}
        rotateLabels
        focusedBlockIndex={verticalFocusedBlockIndex}
        containerStyle={{ borderLeft: '1px solid var(--control-border-color)' }}
        onUpdateScroll={handleVerticalScroll}
      />
    </div>
  );
}

export const BitsSheet = memo(BitsSheetComponent);
