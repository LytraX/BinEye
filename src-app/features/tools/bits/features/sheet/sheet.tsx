import { NumGroup } from '../num-group';
import { SheetToolbar } from './sheet-toolbar';
import { useSheetHandler } from './use-sheet-handler';

export function Sheet({ sheetId }: { sheetId: string }) {
  const { intResolution, blockConfigs } = useSheetHandler();

  return (
    <div>
      <SheetToolbar sheetId={sheetId} />
      <div>
        {blockConfigs.numbers.map(({ bits, blocksCount }) => (
          <NumGroup
            key={`sheet-${sheetId}-bitnum-${bits}`}
            type="integer"
            bits={bits}
            blocksCount={blocksCount}
          />
        ))}
        <NumGroup type="color32" bits={32} blocksCount={intResolution / 32} />
      </div>
    </div>
  );
}
