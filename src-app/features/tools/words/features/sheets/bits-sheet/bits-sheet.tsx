import { memo, useState } from 'react';
import { Box } from '@mui/joy';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { BlocksMinimap } from '@/words/ui/blocks-minimap';
import { BlocksMinimapProps } from '@/words/ui/blocks-minimap';
import { NumberRows, useFocusedRowIndex } from '@/words/stores/number-sheet-hooks';
import { BitGridColorsContext, createBitGridColorsReader } from '../../bitnum/bit-grid-colors';
import { NumGroup, rowScrollKey } from '../../num-group';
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
    shown,
    setNumberRef,
    rows,
    savedVerticalPosition,
    hasVerticalScroll,
    setHasVerticalScroll,
    handleRowScroll,
    handleVerticalScroll,
  } = useBitsSheetHandler();
  // The grids' theme colours, read once for the view (at the first grid drawn)
  const [readGridColors] = useState(createBitGridColorsReader);

  return (
    <BitGridColorsContext value={readGridColors}>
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
              ref={setNumberRef(rowScrollKey('integer', bits))}
              key={`bitnum-${bits}`}
              sheetId={sheetId}
              type="integer"
              bits={bits}
              blocksCount={blocksCount}
              isVisible={visible}
              restoreKey={shown}
              onRowScroll={handleRowScroll}
            />
          ))}
          <NumGroup
            ref={setNumberRef(rowScrollKey('color32', 32))}
            sheetId={sheetId}
            type="color32"
            bits={32}
            blocksCount={rows.color.blocksCount}
            isVisible={rows.color.visible}
            restoreKey={shown}
            onRowScroll={handleRowScroll}
          />
        </Box>
        <VerticalMinimap
          sheetId={sheetId}
          rows={rows}
          contentRef={blocksScrollableRef}
          savedPosition={savedVerticalPosition}
          restoreKey={shown}
          hasScroll={hasVerticalScroll}
          setHasScroll={setHasVerticalScroll}
          onScroll={handleVerticalScroll}
        />
      </div>
    </BitGridColorsContext>
  );
}

export const BitsSheet = memo(BitsSheetComponent);
