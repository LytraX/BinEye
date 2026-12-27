/** What is added to the sheet between VS Code's request for a save and its word that it's written */
import '@i18n';
import { waitFor } from '@testing-library/react';
import { isEmbedded } from '@shared/format/bitsmixer';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type * as Containers from './container-test-utils';
import { containerOf } from './container-test-utils';
import { Documents } from './document';
import * as host from './vscode-host';

/** The editor's folder: a file's name -> what it holds */
const mockFolder = new Map<string, string>();
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isVSCode: true,
}));
jest.mock('@/bitsmixer/engine/runtime', () => {
  const { documentsOver } = jest.requireActual<typeof Containers>('./container-test-utils');
  const { client } = documentsOver({
    read: file => mockFolder.get(file) ?? '',
    write: (file, content) => void mockFolder.set(file, content),
  });
  const openFile = ({ name }: { name: string }) => Promise.resolve({ file: name });
  const all = { ...client, openFile, closeFile: () => Promise.resolve() };
  return { runtime: { ensureClient: () => Promise.resolve(all) } };
});
jest.mock('./vscode-host', () => ({
  connect: jest.fn(),
  request: () => Promise.resolve({}),
  onAsk: jest.fn(),
  onEvent: jest.fn(),
  serve: jest.fn(),
  unserve: jest.fn(),
}));
jest.mock('./web-storage', () => ({
  editorHandle: (name: string) => Promise.resolve({ name }),
  removeEditorEntry: (name: string) => Promise.resolve(mockFolder.delete(name)),
  sweepEditors: () => Promise.resolve(),
}));

it('a Report’s picture added while VS Code writes the file is in the next save', async () => {
  jest.mocked(host.connect).mockResolvedValue({
    name: 'Untitled-1.bitsmixer.bineye',
    path: '/sheets/Untitled-1.bitsmixer.bineye',
    untitled: true,
    trusted: true,
    platform: 'posix',
    file: null,
    backup: null,
  });
  const doc = new Documents();
  doc.start();
  await waitFor(() => expect(host.onAsk).toHaveBeenCalled());
  await doc.flush();
  const [[ask]] = jest.mocked(host.onAsk).mock.calls;
  const report = useSheetStore.getState().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });

  /** What VS Code pulled, with something done before it says that the file is written */
  async function save(during?: () => void): Promise<string> {
    const { src } = await ask({ op: 'save', saveAs: false });
    const name = String(src);
    const file = mockFolder.get(name) ?? '';
    during?.();
    await ask({ op: 'saved', src: name, saveAs: false, ok: true, size: 1 });
    await doc.flush();
    return file;
  }

  await save(() => {
    const picture = doc.embedBytes('src-1', 'a.png', Buffer.from('picture'));
    useSourceStore.getState().put('src-1', picture);
    const images = [{ url: 'a.png', source: 'src-1', size: 7 }];
    useSheetStore.getState().editReport(report, { images });
    flushHistory();
  });
  expect(useSourceStore.getState().sources['src-1'].state).toBe('ready');
  expect(useDocStore.getState().message).toBeNull();
  const { ref } = useSourceStore.getState().sources['src-1'];
  const { entries } = containerOf(await save());
  expect(entries.get(isEmbedded(ref) ? ref.entry : '')).toBe('picture');
  doc.retire();
});
