import { memo } from 'react';
import { Box } from '@mui/joy';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { BlocksMinimap } from '@/words/ui/blocks-minimap';
import { BlocksMinimapProps } from '@/words/ui/blocks-minimap/types';
import { NumberRows, useFocusedRowIndex } from '@/words/stores/number-sheet-hooks';
import { NumGroup } from '../../num-group';
import { BitsSheetToolbar } from './bits-sheet-toolbar';
import { useBitsSheetHandler } from './use-bits-sheet-handler';

const VERTICAL_MINIMAP_STYLE = { borderLeft: '1px solid var(--control-border-color)' };

/** The vertical minimap: the only part of the sheet that follows the focused row */
function VerticalMinimapComponent({
  sheetId,
  rows,
  ...props
}: Omit<BlocksMinimapProps, 'orientation' | 'size' | 'focusedBlockIndex'> & {
  sheetId: SheetId;
  rows: NumberRows;
}) {
  const focusedBlockIndex = useFocusedRowIndex(sheetId, rows);

  return (
    <BlocksMinimap
      {...props}
      orientation="vertical"
      size={32}
      rotateLabels
      focusedBlockIndex={focusedBlockIndex}
      containerStyle={VERTICAL_MINIMAP_STYLE}
    />
  );
}

const VerticalMinimap = memo(VerticalMinimapComponent);

function BitsSheetComponent() {
  const {
    sheetId,
    blocksScrollableRef,
    setNumberRef,
    rows,
    scroll,
    hasVerticalScroll,
    setHasVerticalScroll,
    handleNumberHorizontalScroll,
    handleNumberHorizontalUpdateScroll,
    handleVerticalScroll,
  } = useBitsSheetHandler();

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
        {rows.integers.map(({ bits, blocksCount, visible }) => (
          <NumGroup
            ref={setNumberRef(`int-${bits}`)}
            key={`bitnum-${bits}`}
            sheetId={sheetId}
            type="integer"
            bits={bits}
            blocksCount={blocksCount}
            isVisible={visible}
            initialPosition={scroll.blocks[`integer:${bits}`]}
            onHorizontalScroll={handleNumberHorizontalScroll}
            onHorizontalUpdateScroll={handleNumberHorizontalUpdateScroll}
          />
        ))}
        <NumGroup
          ref={setNumberRef(`color32`)}
          sheetId={sheetId}
          type="color32"
          bits={32}
          blocksCount={rows.color.blocksCount}
          isVisible={rows.color.visible}
          initialPosition={scroll.blocks['color32:32']}
          onHorizontalScroll={handleNumberHorizontalScroll}
          onHorizontalUpdateScroll={handleNumberHorizontalUpdateScroll}
        />
      </Box>
      <VerticalMinimap
        sheetId={sheetId}
        rows={rows}
        contentRef={blocksScrollableRef}
        initialPosition={scroll.vertical}
        hasScroll={hasVerticalScroll}
        setHasScroll={setHasVerticalScroll}
        onUpdateScroll={handleVerticalScroll}
      />
    </div>
  );
}

export const BitsSheet = memo(BitsSheetComponent);
