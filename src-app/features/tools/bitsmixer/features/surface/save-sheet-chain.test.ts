import '@i18n';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { addVersions } from '@/bitsmixer/features/library/library-actions';
import { saveSelectionChain, saveSheetChain } from './save-sheet-chain';

jest.mock('@/bitsmixer/features/library/library-actions', () => ({
  addVersions: jest.fn().mockResolvedValue(undefined),
}));

beforeEach(() => {
  jest.mocked(addVersions).mockClear();
  useSheetsStore.getState().loadAll(
    [
      {
        id: 'tab',
        displayName: 'Byte run',
        viewport: { x: 0, y: 0, zoom: 1 },
        hideSpeedNotes: false,
        frames: [],
        nodes: [{ id: 'reverse', kind: 'op', op: 'bytes.order.reverse', params: {}, x: 0, y: 0 }],
        edges: [],
      },
    ],
    'tab'
  );
});

it('gives a selection the name of a new chain, and takes its nodes alone', async () => {
  const other = useSheetStore.getState().addNode({ kind: 'input' }, { x: 300, y: 0 });
  const sheet = useSheetStore.getState();
  saveSelectionChain(['reverse']);
  expect(useDialogStore.getState()).toMatchObject({ open: true });
  await useDialogStore.getState().onConfirm?.();
  const [[[chain]]] = jest.mocked(addVersions).mock.calls;
  expect(chain.card).toEqual({ name: 'Chain 1' });
  expect(chain.sheet.nodes.map(node => node.id)).toContain('reverse');
  expect(chain.sheet.nodes.map(node => node.id)).not.toContain(other);
  expect(useSheetStore.getState()).toBe(sheet);
});

it('takes a whole sheet’s frames that have a node that goes, though a File node in one stays', async () => {
  const sheet = useSheetStore.getState();
  sheet.addNode({ kind: 'file' }, { x: -900, y: 0 });
  const made = [
    { x: -1000, y: -100, width: 1500, height: 500 },
    { x: 2000, y: 0, width: 300, height: 200 },
    { x: -950, y: -50, width: 500, height: 400 },
  ].map(place => sheet.addFrame(place));
  saveSheetChain('tab');
  await useDialogStore.getState().onConfirm?.();
  const [[[chain]]] = jest.mocked(addVersions).mock.calls;
  // Neither the one with nothing in it nor the one with the File node alone
  expect(chain.sheet.frames).toMatchObject([{ id: made[0], x: -1000, width: 1500 }]);
  // The nodes alone don’t take it
  jest.mocked(addVersions).mockClear();
  saveSelectionChain(['reverse']);
  await useDialogStore.getState().onConfirm?.();
  expect(jest.mocked(addVersions).mock.calls[0][0][0].sheet.frames).toBeUndefined();
});

it('opens a card for the sheet and adds its copy through the library without changing the document', async () => {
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
