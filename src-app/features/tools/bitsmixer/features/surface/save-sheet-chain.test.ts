import '@i18n';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { addVersions } from '@/bitsmixer/features/library/library-actions';
import { saveSheetChain } from './save-sheet-chain';

jest.mock('@/bitsmixer/features/library/library-actions', () => ({
  addVersions: jest.fn().mockResolvedValue(undefined),
}));

it('opens a card for the sheet and adds its copy through the library without changing the document', async () => {
  useSheetsStore.getState().loadAll(
    [
      {
        id: 'tab',
        displayName: 'Byte run',
        viewport: { x: 0, y: 0, zoom: 1 },
        hideSpeedNotes: false,
        nodes: [{ id: 'reverse', kind: 'op', op: 'bytes.order.reverse', params: {}, x: 0, y: 0 }],
        edges: [],
      },
    ],
    'tab'
  );
  const sheet = useSheetStore.getState();
  const tabs = useSheetsStore.getState();
  const versions = useChainsStore.getState().versions;

  saveSheetChain('tab');
  const dialog = useDialogStore.getState();
  expect(dialog).toMatchObject({ open: true, title: 'Save as a chain in the library…' });
  expect(addVersions).not.toHaveBeenCalled();
  await dialog.onConfirm?.();

  expect(addVersions).toHaveBeenCalledWith(
    [
      expect.objectContaining({
        card: { name: 'Byte run' },
        outputs: [{ port: 'o1', node: 'c1' }],
      }),
    ],
    { sheet: { versions } }
  );
  expect(useSheetStore.getState()).toBe(sheet);
  expect(useSheetsStore.getState()).toBe(tabs);
  expect(useChainsStore.getState().versions).toBe(versions);
});
