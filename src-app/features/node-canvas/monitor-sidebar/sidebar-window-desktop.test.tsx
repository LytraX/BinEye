/**
 * The desktop's windows of two tools at once: each asked of the host by its own address, shown and
 * asked about by its own name, and each opened again on its own once its tool is shown.
 */
import '@i18n';
import type { Tool } from '@shared/domain/tools';
import { SidebarTabs } from './sidebar-store';
import { createSidebarWindow } from './sidebar-window';
import { createSidebarWindowState } from './sidebar-window-state';
import { fakeWindows } from './sidebar-window-test-utils';

jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isCppBackend: true,
}));

const pins = {
  scope: () => null,
  read: () => Promise.resolve(null),
  write: () => Promise.resolve(),
};
const windowOf = (tool: Tool) =>
  createSidebarWindow({
    tool,
    state: createSidebarWindowState(),
    name: tool,
    tabs: { panel: new SidebarTabs(pins), window: new SidebarTabs(pins) },
    place: { get: () => [], set: () => undefined },
  });

const host = globalThis as { raiseSidebarWindow?: jest.Mock; sidebarWindowWasOpen?: jest.Mock };
/** The tools whose windows were open when the app quit */
let wereOpen: Tool[];
let opened: ReturnType<typeof fakeWindows>['opened'];
let bitsmixer: ReturnType<typeof windowOf>;
let words: ReturnType<typeof windowOf>;
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  wereOpen = [];
  const windows = fakeWindows();
  opened = windows.opened;
  jest.spyOn(window, 'open').mockImplementation(windows.open);
  host.raiseSidebarWindow = jest.fn(() => Promise.resolve({ success: true }));
  host.sidebarWindowWasOpen = jest.fn((tool: Tool) =>
    Promise.resolve({ success: true, open: wereOpen.includes(tool) })
  );
  bitsmixer = windowOf('bitsmixer');
  words = windowOf('words');
});
afterEach(() => {
  bitsmixer.close();
  words.close();
  delete host.raiseSidebarWindow;
  delete host.sidebarWindowWasOpen;
  jest.restoreAllMocks();
  document.body.replaceChildren();
});

it('opens and shows each by its tool', () => {
  bitsmixer.open();
  words.open();
  expect(opened.map(o => o.url)).toEqual(['/sidebar-window.html', '/sidebar-window.html#words']);
  words.show();
  expect(host.raiseSidebarWindow?.mock.calls).toEqual([['words']]);
  bitsmixer.show();
  expect(host.raiseSidebarWindow?.mock.calls).toEqual([['words'], ['bitsmixer']]);
});

it('opens each again as its own tool is first shown, only the ones that were open', async () => {
  wereOpen = ['words', 'bitsmixer'];
  words.prepare();
  await settle();
  expect(opened.map(o => o.url)).toEqual(['/sidebar-window.html#words&quiet']);
  bitsmixer.prepare();
  words.prepare();
  await settle();
  expect(opened.map(o => o.url)).toEqual([
    '/sidebar-window.html#words&quiet',
    '/sidebar-window.html#quiet',
  ]);
  expect(host.sidebarWindowWasOpen?.mock.calls).toEqual([['words'], ['bitsmixer']]);
});

it('leaves closed the one that was', async () => {
  wereOpen = ['bitsmixer'];
  words.prepare();
  bitsmixer.prepare();
  await settle();
  expect(opened.map(o => o.url)).toEqual(['/sidebar-window.html#quiet']);
});
