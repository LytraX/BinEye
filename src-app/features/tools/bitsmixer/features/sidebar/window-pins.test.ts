/**
 * The pins of the sidebar's window in the desktop app: every pane's in the one list the document's
 * map keeps, a list an older version reads whole, and each one's pane beside it in the settings
 */
import { usePanePlaces } from '@/bitsmixer/stores/pane-places';
import { newWindowTabs } from './sidebar';

const map: Record<string, string[]> = {};
const asked: object[] = [];

jest.mock('@/bitsmixer/engine/runtime', () => ({ runtime: {} }));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: {
    host: 'desktop',
    docId: 'doc-1',
    saveNodeScope: () => ({ doc: 'doc-1', path: 'C:/docs/a.bitsmixer.bineye', slot: '' }),
  },
}));
jest.mock('@/bitsmixer/features/document/vscode-host', () => ({}));
jest.mock('@/bitsmixer/features/document/web-storage', () => ({}));
jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  docFile: (_: unknown, ask: { op: string; sheet: string; pins?: string[] }) => {
    asked.push(ask);
    if (ask.pins) map[ask.sheet] = ask.pins;
    return Promise.resolve({ pins: map[ask.sheet] ?? [] });
  },
}));

const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const isMonitor = (id: string) => /^n\d$/.test(id);
const SHEET = { doc: 'doc-1#1', sheet: 'sheet-1', level: '' };

it('are one list in the panes’ order, back in their panes in the next session', async () => {
  const tabs = newWindowTabs();
  tabs.show(SHEET, isMonitor);
  await settle();
  for (const id of ['n1', 'n2', 'n3']) {
    tabs.choose(id);
    tabs.pin(id);
  }
  tabs.split('n1', false);
  tabs.setLocked(true, 2);
  await settle();
  expect(map).toEqual({ 'sheet-1': ['n2', 'n3', 'n1..lock'] });
  expect(asked.at(-1)).toEqual({
    op: 'saveSetPins',
    doc: 'doc-1',
    docPath: 'C:/docs/a.bitsmixer.bineye',
    sheet: 'sheet-1',
    pins: ['n2', 'n3', 'n1..lock'],
    place: 'window',
  });
  expect(usePanePlaces.getState().sheets).toEqual({
    'doc-1 sheet-1': { at: expect.any(Number) as number, panes: { n1: 2, n2: 1, n3: 1 } },
  });

  const again = newWindowTabs();
  again.show(SHEET, isMonitor);
  await settle();
  expect(again.state.panes).toMatchObject({
    1: { pinned: ['n2', 'n3'], locked: false },
    2: { pinned: ['n1'], active: 'n1', locked: true },
  });

  again.closePane(2);
  await settle();
  const last = newWindowTabs();
  last.show(SHEET, isMonitor);
  await settle();
  expect(last.state.panes).toMatchObject({ 1: { pinned: ['n2', 'n3', 'n1'] } });
});
