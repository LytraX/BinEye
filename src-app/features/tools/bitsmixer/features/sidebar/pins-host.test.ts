/**
 * VS Code's pins: an Untitled document's stay the session's (nothing reaches the extension's map,
 * whose owner would be the untitled URI); its Save As carries them to the saved file's editor.
 */
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { ReportTabs as SidebarTabs } from './report-tabs';
import { documents } from '@/bitsmixer/features/document/document';
import { hostPins } from './pins-host';

const requests: { op: string; sheet?: string; pins?: string[] }[] = [];

jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: {
    host: 'vscode',
    saveNodeScope: () => ({ doc: 'doc-1', path: '', slot: '', file: null }),
    pinsHandedOff: false,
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
  documents.pinsHandedOff = false;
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

it('keeps an Untitled document’s pins off the device, and stores none after its Save As', async () => {
  const tabs = new SidebarTabs(hostPins);
  tabs.show({ doc: 'doc-1#1', sheet: 'sheet-1', level: '' }, () => true);
  tabs.choose('n2');
  tabs.pin('n2');
  await settle();
  expect(requests).toEqual([]);
  // Its first save is a Save As: the answer carried the pins to the saved file's own editor, and
  // this page, the untitled editor's, writes nothing under its owner
  documents.pinsHandedOff = true;
  useDocStore.getState().set({ path: 'C:/docs/a.bitsmixer.bineye', hasFile: true });
  tabs.identityChanged();
  tabs.unpin('n2');
  await settle();
  expect(hostPins.scope()).toBeNull();
  expect(requests).toEqual([]);
});

it('gives every sheet’s pins of the session, for a Save As to carry to the saved file', () => {
  const tabs = new SidebarTabs(hostPins);
  tabs.show({ doc: 'doc-1#1', sheet: 'sheet-1', level: '' }, () => true);
  tabs.choose('n2');
  tabs.pin('n2');
  tabs.show({ doc: 'doc-1#1', sheet: 'sheet-2', level: '' }, () => true);
  tabs.choose('n7');
  tabs.pin('n7');
  tabs.choose('n8');
  // A chain level's tabs are the session's only
  tabs.show({ doc: 'doc-1#1', sheet: 'sheet-2', level: 'chain-1' }, () => true);
  tabs.choose('n9');
  tabs.pin('n9');
  expect(tabs.sessionPins()).toEqual({ 'sheet-1': ['n2'], 'sheet-2': ['n7'] });
  expect(requests).toEqual([]);
});
