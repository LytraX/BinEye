/**
 * VS Code's pins: an Untitled document's stay the session's (nothing reaches the extension's map,
 * whose owner would be the untitled URI), and its first save writes them under its file.
 */
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { SidebarTabs } from './sidebar-store';
import { hostPins } from './pins-host';

const requests: { op: string; sheet?: string; pins?: string[] }[] = [];

jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: {
    host: 'vscode',
    saveNodeScope: () => ({ doc: 'doc-1', path: '', slot: '', file: null }),
  },
}));
jest.mock('@/bitsmixer/features/document/vscode-host', () => ({
  request: (req: { op: string; sheet?: string; pins?: string[] }) => {
    requests.push(req);
    return Promise.resolve(req.op === 'saveNodePins' ? { pins: [] } : {});
  },
}));
jest.mock('@/bitsmixer/features/document/web-storage', () => ({}));
jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({}));

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeEach(() => {
  requests.length = 0;
  useDocStore.getState().set({ path: null, hasFile: false });
});

it('gives an Untitled document no scope, and a saved one its file’s', () => {
  expect(hostPins.scope()).toBeNull();
  useDocStore.getState().set({ path: 'C:/docs/a.bitsmixer.bineye', hasFile: true });
  expect(hostPins.scope()).toBe('vscode\ndoc-1\nC:/docs/a.bitsmixer.bineye');
  // Save As: another file, another scope
  useDocStore.getState().set({ path: 'C:/docs/b.bitsmixer.bineye' });
  expect(hostPins.scope()).toBe('vscode\ndoc-1\nC:/docs/b.bitsmixer.bineye');
});

it('keeps an Untitled document’s pins off the device until its first save writes them', async () => {
  const tabs = new SidebarTabs(hostPins);
  tabs.show({ doc: 'doc-1#1', sheet: 'sheet-1', level: '' }, () => true);
  tabs.choose('n2');
  tabs.pin('n2');
  await settle();
  expect(requests).toEqual([]);
  // The first save gives it a file
  useDocStore.getState().set({ path: 'C:/docs/a.bitsmixer.bineye', hasFile: true });
  tabs.identityChanged();
  await settle();
  expect(requests).toEqual([
    { op: 'saveNodeSetPins', doc: 'doc-1', sheet: 'sheet-1', pins: ['n2'] },
  ]);
});
