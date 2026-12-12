/**
 * The sidebar's own window: opened by its button or a tab's menu and shown again by them, its tabs,
 * pins and modes its own over the same sheet, a selection going to it while it's open, drawn again
 * after its own reload, closed with the page, and its place kept on the device.
 */
import fs from 'node:fs';
import path from 'node:path';
import '@i18n';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppWindows } from '@ui/window-portal/app-windows';
import { forgetScreens } from '@ui/window-portal/window-screens';
import type { OwnerWindow } from '@ui/owner-window';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { MonitorSidebar } from './monitor-sidebar';
import { SidebarWindowHost } from './sidebar-window-view';
import { showInSidebar, sidebarTabs, windowTabs } from './sidebar';
import { SidebarTabs } from './sidebar-store';
import { hostPins, windowPins } from './pins-host';
import {
  closeSidebarWindow,
  PLACE_POLL_MS,
  PLACING_MS,
  READY,
  READY_WAIT_MS,
} from './sidebar-window';
import { useSidebarWindow } from './sidebar-window-state';

const snacks: string[] = [];
jest.mock('@shared/ui/snack', () => ({ showSnack: (text: string) => snacks.push(text) }));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: jest.fn() }) },
}));
jest.mock('@/bitsmixer/features/document/document', () => ({ documents: { docId: 'doc-1' } }));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  NodeCanvasEngineProvider: ({ children }: { children: React.ReactNode }) => children,
  useNodeCanvasEngine: () => null,
  useNodeLayout: () => null,
}));
/** The device: the panel's pins and the window's, each under a key of its own */
jest.mock('./pins-host', () => {
  const device = new Map<string, readonly string[]>();
  const backend = (prefix: string) => ({
    scope: () => 'file',
    read: (_file: string, sheet: string) => Promise.resolve(device.get(prefix + sheet) ?? null),
    write: (_file: string, sheet: string, pins: readonly string[]) => {
      device.set(prefix + sheet, [...pins]);
      return Promise.resolve();
    },
  });
  return { device, hostPins: backend('pins:'), windowPins: backend('window-pins:') };
});
const { device } = jest.requireMock<{ device: Map<string, readonly string[]> }>('./pins-host');

beforeAll(() => {
  window.matchMedia = () =>
    ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }) as never;
});

/** A window a browser opened: an iframe's, with the place and the controls of a real one */
interface Opened {
  win: OwnerWindow;
  features: string;
  at: { screenX: number; screenY: number; innerWidth: number; innerHeight: number };
  focus: jest.Mock;
}
let opened: Opened[];
/** What the next `window.open` does in place of opening one */
let blocked: boolean;
let open: jest.SpyInstance;

function openWindow(_url: unknown, _name: unknown, features = ''): Window | null {
  if (blocked) return null;
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const win = frame.contentWindow as OwnerWindow;
  const n = (name: string) => Number(new RegExp(`${name}=(-?\\d+)`).exec(features)?.[1]);
  const at = {
    screenX: n('left'),
    screenY: n('top'),
    innerWidth: n('width'),
    innerHeight: n('height'),
  };
  let closed = false;
  const focus = jest.fn();
  const define = (name: string, get: () => unknown) =>
    Object.defineProperty(win, name, { configurable: true, get });
  for (const name of Object.keys(at) as (keyof typeof at)[]) define(name, () => at[name]);
  define('outerWidth', () => at.innerWidth + 16);
  define('outerHeight', () => at.innerHeight + 74);
  define('closed', () => closed);
  Object.assign(win, {
    focus,
    matchMedia: window.matchMedia,
    close: () => {
      closed = true;
    },
    moveTo: (x: number, y: number) => Object.assign(at, { screenX: x, screenY: y }),
    resizeTo: (w: number, h: number) =>
      Object.assign(at, { innerWidth: w - 16, innerHeight: h - 74 }),
  });
  opened.push({ win, features, at, focus });
  return win;
}

const sheet = useSheetStore.getState;
const place = () => useBmSettings.getState().sidebar.windowPlace;
const latest = () => opened[opened.length - 1];
const button = () => document.querySelector('[data-bm-sidebar-window-button]') as HTMLElement;
const inWindow = () => latest().win.document.querySelector('[data-bm-sidebar-column]');
const shownIn = (doc: Document, root: string) =>
  doc.querySelector(`${root} [data-bm-sidebar-body]`)?.getAttribute('data-bm-sidebar-body');
const windowShows = () => shownIn(latest().win.document, '[data-bm-sidebar-column]');

/** The window's page says it's ready, as it does at each load */
function ready(from: Window = latest().win) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: READY,
        origin: location.origin,
        source: from as unknown as MessageEventSource,
      })
    );
  });
}
const settle = () => act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

/** The page with the sidebar open, and a sheet of three monitors */
function setup(): string[] {
  const ids = [
    { kind: 'monitor.report' as const },
    { kind: 'monitor.hex' as const },
    { kind: 'monitor.hex' as const },
  ].map(node => sheet().addNode(node, { x: 0, y: 0 }));
  act(() => {
    useBmSettings.getState().setSidebarSetting('open', true);
    useBmSettings.getState().setSidebarSetting('windowPlace', []);
  });
  render(
    <>
      <MonitorSidebar />
      <SidebarWindowHost />
      <AppWindows />
    </>
  );
  return ids;
}
/** A click on the canvas that selects one node */
const select = (id: string) => act(() => sheet().select(id, false));

let load = 0;
beforeEach(() => {
  opened = [];
  blocked = false;
  snacks.length = 0;
  device.clear();
  forgetScreens();
  act(() => {
    useDocStore.getState().set({ name: 'a.bitsmixer.bineye', busy: null });
    useSheetsStore.setState({ documentLoad: ++load });
  });
  Object.assign(sidebarTabs, new SidebarTabs(hostPins));
  Object.assign(windowTabs, new SidebarTabs(windowPins));
  jest.spyOn(window.screen, 'availWidth', 'get').mockReturnValue(1920);
  jest.spyOn(window.screen, 'availHeight', 'get').mockReturnValue(1040);
  open = jest.spyOn(window, 'open').mockImplementation(openWindow as typeof window.open);
});
afterEach(() => {
  act(() => closeSidebarWindow());
  jest.useRealTimers();
  cleanup();
  jest.restoreAllMocks();
  delete (window as { getScreenDetails?: unknown }).getScreenDetails;
  document.body.replaceChildren();
});

it('has a page that says the word the app waits for, on the app’s own background', () => {
  const repo = path.resolve(__dirname, '../../../../../..');
  const page = fs.readFileSync(path.join(repo, 'src-app/public/sidebar-window.html'), 'utf8');
  const bgcolor = /bgcolor: '(#\w+)'/.exec(fs.readFileSync(path.join(repo, 'app.yaml'), 'utf8'));
  expect(page).toContain(`postMessage('${READY}'`);
  expect(page).toContain(`<body bgcolor="${bgcolor?.[1]}">`);
});

describe('the button', () => {
  it('opens the window in the click, and shows the open one from then on, never closing it', () => {
    setup();
    expect(button().getAttribute('aria-label')).toBe('Open in a window');
    fireEvent.click(button());
    expect(open).toHaveBeenCalledWith(
      '/sidebar-window.html',
      'bineye-sidebar',
      expect.stringMatching(/^popup,left=-?\d+,top=-?\d+,width=520,height=\d+$/)
    );
    expect(button().getAttribute('aria-label')).toBe('Show the window');
    fireEvent.click(button());
    expect(open).toHaveBeenCalledTimes(1);
    expect(latest().focus).toHaveBeenCalledTimes(1);
    expect(latest().win.closed).toBe(false);
  });

  it('is in a tab’s menu too, which opens the window on that tab', () => {
    const [, hex, other] = setup();
    select(hex);
    act(() => sidebarTabs.pin(hex));
    select(other);
    fireEvent.contextMenu(document.querySelector(`[data-tab-id="${hex}"]`) as Element);
    fireEvent.click(screen.getByText('Open in a window'));
    ready();
    expect(windowShows()).toBe(hex);
    expect(shownIn(document, 'body')).toBe(other);
    // The window's own tabs have no such item, and its strip no such button
    expect(latest().win.document.querySelector('[data-bm-sidebar-window-button]')).toBeNull();
  });

  it('says so when the browser blocks the window, and stays a button that opens it', () => {
    setup();
    blocked = true;
    fireEvent.click(button());
    expect(snacks).toEqual([expect.stringContaining('blocked')]);
    expect(button().getAttribute('aria-label')).toBe('Open in a window');
    blocked = false;
    fireEvent.click(button());
    expect(opened).toHaveLength(1);
  });
});

describe('the window', () => {
  it('is drawn once its page is ready, titled after the document', () => {
    setup();
    fireEvent.click(button());
    expect(inWindow()).toBeNull();
    // Another window's word isn't its own
    ready(window);
    expect(inWindow()).toBeNull();
    ready();
    expect(inWindow()).not.toBeNull();
    expect(latest().win.document.title).toBe('a.bitsmixer.bineye · Sidebar');
    act(() => useDocStore.getState().set({ name: 'b.bitsmixer.bineye' }));
    expect(latest().win.document.title).toBe('b.bitsmixer.bineye · Sidebar');
  });

  it('is drawn again after its own reload, its tabs and pins kept', () => {
    const [report, hex] = setup();
    fireEvent.click(button());
    ready();
    select(report);
    act(() => windowTabs.pin(report));
    select(hex);
    for (let i = 0; i < 3; i++) {
      const { win } = latest();
      act(() => void win.dispatchEvent(new win.Event('pagehide')));
      expect(inWindow()).toBeNull();
      expect(button().getAttribute('aria-label')).toBe('Show the window');
      ready();
      expect(windowShows()).toBe(hex);
      expect(latest().win.document.querySelectorAll('[data-tab-id]')).toHaveLength(2);
    }
  });

  it('closed by its own button is gone within a moment, and the button opens it again', async () => {
    jest.useFakeTimers();
    setup();
    fireEvent.click(button());
    ready();
    latest().win.close();
    await wait(PLACE_POLL_MS);
    expect(useSidebarWindow.getState().win).toBeNull();
    expect(button().getAttribute('aria-label')).toBe('Open in a window');
    fireEvent.click(button());
    expect(opened).toHaveLength(2);
  });

  it('closes with the page', () => {
    setup();
    fireEvent.click(button());
    ready();
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(latest().win.closed).toBe(true);
    expect(useSidebarWindow.getState().win).toBeNull();
  });

  it('whose page never comes is closed, with words', async () => {
    jest.useFakeTimers();
    setup();
    fireEvent.click(button());
    await wait(READY_WAIT_MS + 2 * PLACE_POLL_MS);
    expect(latest().win.closed).toBe(true);
    expect(snacks).toEqual(['The sidebar’s window could not be loaded.']);
  });

  it('stays while the sheet isn’t drawn: the page shows the settings', () => {
    const content = (sheetShown: boolean) => (
      <>
        {sheetShown && (
          <>
            <MonitorSidebar />
            <SidebarWindowHost />
          </>
        )}
        <AppWindows />
      </>
    );
    const hex = sheet().addNode({ kind: 'monitor.hex' }, { x: 0, y: 0 });
    const { rerender } = render(content(true));
    act(() => useBmSettings.getState().setSidebarSetting('open', true));
    fireEvent.click(button());
    ready();
    const drawn = inWindow();
    rerender(content(false));
    expect(inWindow()).toBe(drawn);
    select(hex);
    expect(windowShows()).toBe(hex);
  });
});

describe('its own tabs', () => {
  it('take a selection and Show in sidebar while it’s open, the panel’s after it closes', () => {
    const [report, hex, other] = setup();
    select(report);
    expect(shownIn(document, 'body')).toBe(report);
    fireEvent.click(button());
    ready();
    // With no tab of its own yet it starts on the panel's
    expect(windowShows()).toBe(report);
    select(hex);
    expect(windowShows()).toBe(hex);
    expect(windowTabs.state.tabs.temporary).toBe(hex);
    expect(shownIn(document, 'body')).toBe(report);
    act(() => useBmSettings.getState().setSidebarSetting('open', false));
    act(() => showInSidebar(other));
    expect(windowShows()).toBe(other);
    expect(useBmSettings.getState().sidebar.open).toBe(false);
    expect(sidebarTabs.state.tabs.active).toBe(report);

    act(() => closeSidebarWindow());
    select(hex);
    expect(sidebarTabs.state.tabs.active).toBe(hex);
    expect(windowTabs.state.tabs.active).toBe(other);
  });

  it('keep their pins under the window’s key, back when it opens again', async () => {
    const [report, hex, other] = setup();
    select(other);
    act(() => sidebarTabs.pin(other));
    fireEvent.click(button());
    ready();
    for (const id of [report, hex]) {
      select(id);
      act(() => windowTabs.pin(id));
    }
    await settle();
    const { activeId } = useSheetsStore.getState();
    expect([...device]).toEqual([
      [`pins:${activeId}`, [other]],
      [`window-pins:${activeId}`, [report, hex]],
    ]);
    act(() => closeSidebarWindow());
    // The app started again over the same device
    Object.assign(windowTabs, new SidebarTabs(windowPins));
    fireEvent.click(button());
    act(() => showInSidebar(hex));
    await settle();
    expect(windowTabs.state.tabs.pinned).toEqual([report, hex]);
    expect(sidebarTabs.state.tabs.pinned).toEqual([other]);
  });

  it('have a Report’s mode of their own, apart from the panel’s tab and the node', async () => {
    const size = { configurable: true, get: () => 600 };
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', size);
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', size);
    const [report] = setup();
    select(report);
    fireEvent.click(button());
    const { win } = latest();
    Object.defineProperty(win.HTMLElement.prototype, 'clientWidth', size);
    Object.defineProperty(win.HTMLElement.prototype, 'clientHeight', size);
    ready();
    const modeIn = (doc: Document) =>
      doc.querySelector('[data-bm-report]')?.getAttribute('data-bm-report-mode');
    await waitFor(() => expect(modeIn(win.document)).toBeTruthy());
    const node = () => sheet().nodes.find(n => n.id === report) as { mode?: string };
    const before = { panel: modeIn(document), node: node().mode };
    const to = before.panel === 'preview' ? 'Edit' : 'Preview';
    fireEvent.click(
      win.document.querySelector('[data-bm-check-chip="report-mode"]') as HTMLElement
    );
    fireEvent.click(within(win.document.body).getByRole('option', { name: to }));
    await waitFor(() => expect(modeIn(win.document)).toBe(to.toLowerCase()));
    expect({ panel: modeIn(document), node: node().mode }).toEqual(before);
  });
});

describe('its place', () => {
  const screen2 = { availLeft: -1280, availTop: 0, availWidth: 1280, availHeight: 984 };
  const setScreens = (ask: jest.Mock) =>
    Object.assign(window, { getScreenDetails: ask }) as unknown;
  beforeEach(() => void jest.useFakeTimers());
  const store = (saved: number[]) =>
    act(() => useBmSettings.getState().setSidebarSetting('windowPlace', saved));

  it('is kept when the reader moves or resizes it, and opened again there', async () => {
    setup();
    fireEvent.click(button());
    ready();
    await wait(PLACING_MS + 2 * PLACE_POLL_MS);
    // What the page itself did is no move
    expect(place()).toEqual([]);
    Object.assign(latest().at, { screenX: 300, screenY: 120, innerWidth: 640, innerHeight: 600 });
    await wait(PLACE_POLL_MS);
    expect(place()).toEqual([300, 120, 640, 600]);
    // A minimized window is far off the screens: that's not its place
    Object.assign(latest().at, { screenX: -32000, screenY: -32000 });
    await wait(PLACE_POLL_MS);
    expect(place()).toEqual([300, 120, 640, 600]);
    act(() => closeSidebarWindow());
    fireEvent.click(button());
    expect(latest().features).toBe('popup,left=300,top=120,width=640,height=600');
  });

  it('is put right when the browser opens it a pixel off, and not kept so', async () => {
    setup();
    store([300, 120, 640, 600]);
    fireEvent.click(button());
    latest().at.innerHeight = 599;
    await wait(PLACING_MS + 2 * PLACE_POLL_MS);
    expect(latest().at.innerHeight).toBe(600);
    expect(place()).toEqual([300, 120, 640, 600]);
  });

  it('isn’t corrected by the page’s own size, which a window just opened can tell for its own', async () => {
    setup();
    store([300, 120, 640, 600]);
    fireEvent.click(button());
    latest().at.innerHeight = 599;
    const outer = { configurable: true, get: () => 1900 };
    Object.defineProperty(latest().win, 'outerWidth', outer);
    Object.defineProperty(latest().win, 'outerHeight', outer);
    await wait(PLACING_MS + 2 * PLACE_POLL_MS);
    expect(latest().at).toMatchObject({ innerWidth: 640, innerHeight: 599 });
  });

  it('on the page’s screen asks for nothing; off every screen it’s pulled back', () => {
    const ask = jest.fn();
    setScreens(ask);
    Object.defineProperty(window.screen, 'isExtended', { configurable: true, value: false });
    setup();
    store([300, 120, 640, 600]);
    fireEvent.click(button());
    act(() => closeSidebarWindow());
    store([9000, 120, 640, 600]);
    fireEvent.click(button());
    expect(latest().features).toBe('popup,left=632,top=180,width=640,height=600');
    expect(ask).not.toHaveBeenCalled();
    delete (window.screen as { isExtended?: boolean }).isExtended;
  });

  it('on another screen asks in the click before the window opens, then moves it there', async () => {
    const order: string[] = [];
    const ask = jest.fn(() => {
      order.push('ask');
      return Promise.resolve({
        screens: [{ ...screen2, availLeft: 0, availWidth: 1920 }, screen2],
      });
    });
    setScreens(ask);
    open.mockImplementation((...args: Parameters<typeof openWindow>) => {
      order.push('open');
      return openWindow(...args);
    });
    setup();
    store([-1200, 100, 640, 600]);
    fireEvent.click(button());
    expect(order).toEqual(['ask', 'open']);
    await wait(PLACING_MS + 2 * PLACE_POLL_MS);
    expect(latest().at).toEqual({
      screenX: -1200,
      screenY: 100,
      innerWidth: 640,
      innerHeight: 600,
    });
    expect(place()).toEqual([-1200, 100, 640, 600]);
    // Known from then on: opened there, with no question
    act(() => closeSidebarWindow());
    fireEvent.click(button());
    expect(latest().features).toBe('popup,left=-1200,top=100,width=640,height=600');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('on another screen, refused: beside the page, asked once in the session, the place kept', async () => {
    const ask = jest.fn(() => Promise.reject(new Error('NotAllowedError')));
    setScreens(ask);
    setup();
    store([-1200, 100, 640, 600]);
    for (let i = 0; i < 2; i++) {
      fireEvent.click(button());
      await wait(PLACING_MS + 2 * PLACE_POLL_MS);
      expect(latest().at.screenX).toBeGreaterThanOrEqual(0);
      expect(place()).toEqual([-1200, 100, 640, 600]);
      act(() => closeSidebarWindow());
    }
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
