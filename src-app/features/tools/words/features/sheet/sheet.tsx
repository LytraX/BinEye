import { Box } from '@mui/joy';
import { BlocksMinimap } from '@/words/ui/blocks-minimap';
import { NumGroup } from '../num-group';
import { SheetToolbar } from './sheet-toolbar';
import { useSheetHandler } from './use-sheet-handler';
import { SheetRef } from './types';

export function Sheet({ ref, sheetId }: { ref?: React.Ref<SheetRef>; sheetId: string }) {
  const {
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
  } = useSheetHandler({ ref });

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateRows: 'auto 1fr',
        gridTemplateColumns: '1fr auto',
        width: '100%',
      }}
    >
      <SheetToolbar sheetId={sheetId} sx={{ gridColumn: '1 / -1' }} />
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
