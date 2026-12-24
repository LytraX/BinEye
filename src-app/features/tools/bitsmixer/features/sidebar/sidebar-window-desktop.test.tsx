/**
 * The sidebar's own window on the desktop, where the host makes it: the button and the menus as on
 * the web, shown through the host's binding, its place never the page's business (no place asked
 * for, kept or looked at, no permission), and the window that was open at the quit opened again once
 * the tool is shown, without the focus. Its pins are in the host's map, under the window's place.
 */
import '@i18n';
import { MemoryRouter } from 'react-router';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { AppWindows } from '@ui/window-portal/app-windows';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { SidebarControls } from '@/bitsmixer/features/surface/panel-toggles';
import { sidebarWindow } from './sidebar-window';
import { SidebarWindowHost } from './sidebar-window-view';
import { MonitorSidebar } from './monitor-sidebar';
import { sidebarTabs, windowTabs } from './sidebar';
import { SidebarTabs } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import { hostPins, windowPins } from './pins-host';
import { useSidebarWindow } from './sidebar-window-state';

const snacks: string[] = [];
jest.mock('@shared/ui/snack', () => ({ showSnack: (text: string) => snacks.push(text) }));
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isCppBackend: true,
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: jest.fn() }) },
}));
const FILE = 'C:/docs/a.bitsmixer.bineye';
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: {
    docId: 'doc-1',
    host: 'desktop',
    saveNodeScope: () => ({ doc: 'doc-1', path: FILE, slot: '', file: null }),
  },
}));
/** The host's map: the pins by place and sheet */
const map = new Map<string, string[]>();
interface PinsRequest {
  op: string;
  doc: string;
  docPath: string;
  sheet: string;
  place?: string;
  pins?: string[];
}
jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<object>('@shared/tools/bitsmixer/client/desktop'),
  docFile: (_win: unknown, req: PinsRequest) => {
    const key = `${req.docPath} ${req.place ?? 'panel'} ${req.sheet}`;
    if (req.op === 'saveSetPins') map.set(key, req.pins ?? []);
    return Promise.resolve({ ok: true, pins: map.get(key) ?? [] });
  },
}));

const READY = 'bineye-sidebar-window-ready';
const host = globalThis as {
  raiseSidebarWindow?: jest.Mock;
  sidebarWindowWasOpen?: jest.Mock;
};
let wasOpen: boolean;
let opened: { win: Window; url: string; features: string }[];
let refused: boolean;
let controls: Record<'moveTo' | 'resizeTo' | 'focus', jest.Mock>;
let askScreens: jest.Mock;

function openWindow(url: string, _name: string, features: string): Window | null {
  if (refused) return null;
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const win = frame.contentWindow as Window;
  let closed = false;
  Object.defineProperty(win, 'closed', { configurable: true, get: () => closed });
  // Read by whoever looks where the window is
  for (const name of ['screenX', 'screenY', 'outerWidth', 'outerHeight'])
    Object.defineProperty(win, name, { configurable: true, get: looked });
  Object.assign(win, {
    ...controls,
    matchMedia: window.matchMedia,
    close: () => {
      closed = true;
    },
  });
  opened.push({ win, url, features });
  return win;
}
const looked = jest.fn(() => 100);

const settle = () => act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
const button = () => document.querySelector('[data-bm-sidebar-window-button]') as HTMLElement;
const place = () => useBmSettings.getState().sidebar.windowPlace;
const shownIn = (win: Window) =>
  win.document
    .querySelector('[data-monitor-sidebar-body]')
    ?.getAttribute('data-monitor-sidebar-body');
function ready(win: Window): void {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: READY,
        origin: location.origin,
        source: win as unknown as MessageEventSource,
      })
    );
  });
}

/** A page that just loaded, the tool shown */
async function start(): Promise<string> {
  const hex = useSheetStore.getState().addNode({ kind: 'monitor.hex' }, { x: 0, y: 0 });
  act(() => {
    useBmSettings.getState().setSidebarSetting('open', true);
    useBmSettings.getState().setSidebarSetting('windowPlace', [10, 20, 640, 600]);
  });
  const tool = (
    <MemoryRouter>
      <NodeCanvasEngineProvider>
        <SidebarControls />
        <MonitorSidebar />
        <SidebarWindowHost />
      </NodeCanvasEngineProvider>
      <AppWindows />
    </MemoryRouter>
  );
  shown = render(tool);
  await settle();
  return hex;
}
let shown: ReturnType<typeof render>;

let load = 0;
beforeEach(() => {
  opened = [];
  refused = false;
  wasOpen = false;
  snacks.length = 0;
  map.clear();
  looked.mockClear();
  sidebarWindow.forgetReopened();
  controls = { moveTo: jest.fn(), resizeTo: jest.fn(), focus: jest.fn() };
  window.matchMedia = () =>
    ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }) as never;
  askScreens = jest.fn();
  Object.assign(window, { getScreenDetails: askScreens });
  host.raiseSidebarWindow = jest.fn(() => Promise.resolve({ success: true }));
  host.sidebarWindowWasOpen = jest.fn(() => Promise.resolve({ success: true, open: wasOpen }));
  act(() => useSheetsStore.setState({ documentLoad: ++load }));
  Object.assign(sidebarTabs, new SidebarTabs(hostPins));
  Object.assign(windowTabs, new SidebarTabs(windowPins));
  jest.spyOn(window, 'open').mockImplementation(openWindow as typeof window.open);
});
afterEach(() => {
  act(() => sidebarWindow.close());
  jest.useRealTimers();
  cleanup();
  jest.restoreAllMocks();
  delete (window as { getScreenDetails?: unknown }).getScreenDetails;
  delete host.raiseSidebarWindow;
  delete host.sidebarWindowWasOpen;
  document.body.replaceChildren();
});

it('opens by the button with no place of the page’s, and is shown by the host from then on', async () => {
  await start();
  fireEvent.click(button());
  expect(opened.map(o => [o.url, o.features])).toEqual([['/sidebar-window.html', 'popup']]);
  ready(opened[0].win);
  fireEvent.click(button());
  expect(opened).toHaveLength(1);
  expect(host.raiseSidebarWindow).toHaveBeenCalledTimes(1);
  expect(host.raiseSidebarWindow).toHaveBeenCalledWith('bitsmixer');
  expect(controls.focus).not.toHaveBeenCalled();
});

it('is in a tab’s menu, which opens it on that tab', async () => {
  const hex = await start();
  act(() => {
    useSheetStore.getState().select(hex, false);
    sidebarTabs.choose(hex);
    sidebarTabs.pin(hex);
  });
  fireEvent.contextMenu(document.querySelector(`[data-tab-id="${hex}"]`) as Element);
  fireEvent.click(screen.getByText('Open in a window'));
  ready(opened[0].win);
  expect(shownIn(opened[0].win)).toBe(hex);
});

it('is neither placed nor looked at nor kept by the page, which asks for no screens', async () => {
  await start();
  jest.useFakeTimers();
  fireEvent.click(button());
  ready(opened[0].win);
  await act(() => jest.advanceTimersByTimeAsync(5000));
  act(() => sidebarWindow.close());
  expect(looked).not.toHaveBeenCalled();
  expect(controls.moveTo).not.toHaveBeenCalled();
  expect(controls.resizeTo).not.toHaveBeenCalled();
  expect(askScreens).not.toHaveBeenCalled();
  expect(place()).toEqual([10, 20, 640, 600]);
});

it('says so when the host can’t open it', async () => {
  await start();
  refused = true;
  fireEvent.click(button());
  expect(snacks).toEqual(['The sidebar’s window could not be loaded.']);
});

describe('at the start', () => {
  it('opens again, quietly, when it was open: once, with its own tabs', async () => {
    wasOpen = true;
    const sheetId = useSheetsStore.getState().activeId;
    const next = useSheetStore.getState().addNode({ kind: 'monitor.text' }, { x: 0, y: 0 });
    map.set(`${FILE} window ${sheetId}`, [next]);
    const hex = await start();
    expect(opened.map(o => [o.url, o.features])).toEqual([['/sidebar-window.html#quiet', 'popup']]);
    ready(opened[0].win);
    await settle();
    expect(windowTabs.state.tabs).toMatchObject({ pinned: [next], active: next });
    expect(shownIn(opened[0].win)).toBe(next);
    expect(controls.focus).not.toHaveBeenCalled();
    expect(host.raiseSidebarWindow).not.toHaveBeenCalled();
    // Closed by the reader, and the tool shown again: it stays closed
    act(() => sidebarWindow.close());
    shown.unmount();
    render(
      <NodeCanvasEngineProvider>
        <SidebarWindowHost />
      </NodeCanvasEngineProvider>
    );
    await settle();
    expect(opened).toHaveLength(1);
    expect(hex).not.toBe(next);
  });

  it('stays closed when it was closed, and when the reader opened it meanwhile isn’t opened twice', async () => {
    await start();
    expect(host.sidebarWindowWasOpen).toHaveBeenCalledTimes(1);
    expect(host.sidebarWindowWasOpen).toHaveBeenCalledWith('bitsmixer');
    expect(opened).toHaveLength(0);
    cleanup();
    sidebarWindow.forgetReopened();
    wasOpen = true;
    render(
      <NodeCanvasEngineProvider>
        <SidebarControls />
        <SidebarWindowHost />
      </NodeCanvasEngineProvider>
    );
    fireEvent.click(button());
    await settle();
    expect(opened).toHaveLength(1);
    expect(useSidebarWindow.getState().win).toBe(opened[0].win);
  });

  it('says nothing when the window can’t open by itself', async () => {
    wasOpen = true;
    refused = true;
    await start();
    expect(snacks).toEqual([]);
    expect(useSidebarWindow.getState().win).toBeNull();
  });
});

describe('a reload of the page', () => {
  /** The page goes, as a reload ends it, and another takes its place */
  const reload = async () => {
    act(() => void window.dispatchEvent(new Event('pagehide')));
    shown.unmount();
    sidebarWindow.forgetReopened();
    Object.assign(windowTabs, new SidebarTabs(windowPins));
    await start();
  };

  it('takes the window along, and opens it again quietly, with its pinned tabs', async () => {
    const hex = await start();
    fireEvent.click(button());
    ready(opened[0].win);
    await settle();
    act(() => {
      windowTabs.choose(hex);
      windowTabs.pin(hex);
    });
    await settle();
    // What the host answers while it was open in this process
    wasOpen = true;
    await reload();
    expect(opened[0].win.closed).toBe(true);
    expect(opened.map(o => o.url)).toEqual(['/sidebar-window.html', '/sidebar-window.html#quiet']);
    ready(opened[1].win);
    await settle();
    expect(windowTabs.state.tabs.pinned).toEqual([hex]);
    expect(shownIn(opened[1].win)).toBe(hex);
    expect(host.sidebarWindowWasOpen).toHaveBeenCalledTimes(2);
    expect(host.raiseSidebarWindow).not.toHaveBeenCalled();
  });

  it('opens none when the reader had closed it', async () => {
    wasOpen = true;
    await start();
    act(() => sidebarWindow.close());
    wasOpen = false;
    await reload();
    expect(opened).toHaveLength(1);
  });
});

it('keeps its pins in the host’s map under its own place, apart from the panel’s', async () => {
  const hex = await start();
  const sheetId = useSheetsStore.getState().activeId;
  fireEvent.click(button());
  ready(opened[0].win);
  await settle();
  act(() => {
    windowTabs.choose(hex);
    windowTabs.pin(hex);
    windowTabs.setLocked(true);
  });
  await settle();
  const [stored] = map.get(`${FILE} window ${sheetId}`) ?? [];
  expect(stored).toMatch(new RegExp(`^${hex}\\.`));
  expect(map.get(`${FILE} panel ${sheetId}`)).toBeUndefined();
});
