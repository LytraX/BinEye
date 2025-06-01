import { BitNumGroup } from '../bitnnum-group';
import { useSheetHandler } from './use-sheet-handler';

export function Sheet({ sheetId }: { sheetId: string }) {
  const {
    blocksCount128,
    blocksCount64,
    blocksCount32,
    blocksCount16,
    blocksCount8,
  } = useSheetHandler();
  return (
    <div>
      {/* <BitNumGroup bits={128} blocksCount={blocksCount128} /> */}
      <BitNumGroup bits={64} blocksCount={blocksCount64} />
      <BitNumGroup bits={32} blocksCount={blocksCount32} />
      <BitNumGroup bits={16} blocksCount={blocksCount16} />
      <BitNumGroup bits={8} blocksCount={blocksCount8} />
    </div>
  );
}
