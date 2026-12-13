/**
 * What BitsMixer gives the shared export: the sheet shown and its name (the tab's, or the open
 * chain's), and in VS Code the editor's own protocol for the file.
 */
import '@utils/blob-test-utils';
import { request, serve, unserve } from '@/bitsmixer/features/document/vscode-host';
import { versionOf } from '@/bitsmixer/stores/chains';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { saveSheetExport, type ExportedSheet } from '@features/node-canvas/export/export-sheet';
import { saveShownSheet, vscodeFiles } from './export-sheet';

jest.mock('@/bitsmixer/features/document/vscode-host', () => ({
  ...jest.requireActual('@/bitsmixer/features/document/vscode-host'),
  request: jest.fn(),
  serve: jest.fn(),
  unserve: jest.fn(),
}));
jest.mock('@/bitsmixer/stores/chains', () => ({
  ...jest.requireActual('@/bitsmixer/stores/chains'),
  versionOf: jest.fn(),
}));
jest.mock('@features/node-canvas/export/export-sheet', () => ({
  exportSheet: jest.fn(),
  saveSheetExport: jest.fn(() => Promise.resolve({ status: 'saved', scale: null })),
}));

const asked = jest.mocked(request);
const engine = {} as NodeCanvasEngine;

afterEach(() => {
  jest.clearAllMocks();
  useOpenChain.setState({ levels: [] });
});

describe('the sheet shown', () => {
  const given = async () => {
    await saveShownSheet(engine, 'png', 3);
    const [sheet, format, scale] = jest.mocked(saveSheetExport).mock.calls[0];
    expect([format, scale]).toEqual(['png', 3]);
    return sheet as ExportedSheet & { name: string };
  };

  beforeEach(() => {
    const { tabs, activeId } = useSheetsStore.getState();
    useSheetsStore.setState({
      tabs: tabs.map(tab => (tab.id === activeId ? { ...tab, displayName: 'Κλειδιά' } : tab)),
    });
  });

  it('is the tab’s nodes, under its name', async () => {
    useSheetStore.setState({ nodes: [{ id: 'n1' }, { id: 'n2' }] as never });
    const sheet = await given();
    expect(sheet).toMatchObject({
      tool: 'bitsmixer',
      name: 'Κλειδιά',
      nodeIds: ['n1', 'n2'],
      engine,
    });
  });

  it('is an open chain’s own canvas, under the chain’s name', async () => {
    const chain = { id: 'chain-1', version: 1, hash: 'h' };
    jest.mocked(versionOf).mockReturnValue({ ...chain, card: { name: 'Unwrap the key' } } as never);
    useOpenChain.setState({ levels: [{ chain }] as never });
    expect((await given()).name).toBe('Unwrap the key');
  });

  it('is drawn without the pointer’s marks', async () => {
    useSheetStore.setState({ hoveredPortKey: 'n1:out', connectionState: {} as never });
    (await given()).clearPointer();
    const { hoveredPortKey, connectionState } = useSheetStore.getState();
    expect([hoveredPortKey, connectionState]).toEqual([null, null]);
  });
});

describe('the file in VS Code', () => {
  const filter = { name: 'PNG Image', extensions: ['.png'] };
  const picked = { name: 'Sheet 1.png', token: 't1' };

  it('is chosen in the editor’s save dialog, with the format’s filter', async () => {
    asked.mockResolvedValueOnce({ ok: true, ...picked } as never);
    await expect(vscodeFiles.pickSaveFile('Sheet 1.png', filter as never)).resolves.toEqual(picked);
    expect(asked).toHaveBeenCalledWith({
      op: 'pickSave',
      suggestedName: 'Sheet 1.png',
      filter: { name: 'PNG Image', extensions: ['png'] },
    });
  });

  it('is none when the dialog is cancelled', async () => {
    asked.mockResolvedValueOnce({ ok: true, cancelled: true } as never);
    await expect(vscodeFiles.pickSaveFile('a.png', filter as never)).resolves.toBe('cancelled');
  });

  it('is served to the extension while it writes it, and not after', async () => {
    asked.mockResolvedValueOnce({ ok: true } as never);
    const content = new Blob([Uint8Array.of(1, 2, 3)]);
    const result = await vscodeFiles.writeSaveFile(picked, content as never);
    expect(result.success).toBe(true);
    const [src, file] = jest.mocked(serve).mock.calls[0];
    expect((await file()).size).toBe(3);
    expect(asked).toHaveBeenCalledWith({ op: 'writeFile', token: 't1', src, size: 3 });
    expect(unserve).toHaveBeenCalledWith(src);
  });

  it('is served no more after a failed write, whose error goes on', async () => {
    asked.mockRejectedValueOnce(new Error('the disk is full'));
    await expect(vscodeFiles.writeSaveFile(picked, new Blob(['x']) as never)).rejects.toThrow(
      'the disk is full'
    );
    expect(unserve).toHaveBeenCalledTimes(1);
  });
});
