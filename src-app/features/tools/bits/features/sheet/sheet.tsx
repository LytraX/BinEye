import { Box } from '@mui/joy';
import { NumGroup } from '../num-group';
import { SheetToolbar } from './sheet-toolbar';
import { useSheetHandler } from './use-sheet-handler';

export function Sheet({ sheetId }: { sheetId: string }) {
  const { intResolution, blockConfigs, setNumberRef, handleNumberHorizontalScroll } =
    useSheetHandler();

  return (
    <div style={{ display: 'grid', gridTemplateRows: 'auto 1fr' }}>
      <SheetToolbar sheetId={sheetId} />
      <Box sx={{ overflowY: 'auto', px: 1 }}>
        {blockConfigs.numbers.map(({ bits, blocksCount }) => (
          <NumGroup
            ref={setNumberRef(`int-${bits}`)}
            key={`sheet-${sheetId}-bitnum-${bits}`}
            type="integer"
            bits={bits}
            blocksCount={blocksCount}
            onHorizontalScroll={handleNumberHorizontalScroll}
          />
        ))}
        <NumGroup
          ref={setNumberRef(`color32`)}
          type="color32"
          bits={32}
          blocksCount={intResolution / 32}
          onHorizontalScroll={handleNumberHorizontalScroll}
        />
      </Box>
    </div>
  );
}
