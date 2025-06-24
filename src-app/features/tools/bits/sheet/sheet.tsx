import { BitNumGroup } from '../bitnnum-group';
import { SheetToolbar } from './sheet-toolbar';
import { useSheetHandler } from './use-sheet-handler';

export function Sheet({ sheetId }: { sheetId: string }) {
  const { blockConfigs } = useSheetHandler();

  return (
    <div>
      <SheetToolbar sheetId={sheetId} />
      <div>
        {blockConfigs.map(({ bits, blocksCount }) => (
          <BitNumGroup
            key={`sheet-${sheetId}-bitnum-${bits}`}
            bits={bits}
            blocksCount={blocksCount}
          />
        ))}
      </div>
    </div>
  );
}
