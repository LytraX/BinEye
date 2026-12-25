/**
 * The sidebar's own window: opened by its button or a tab's menu and shown again by them, its tabs,
 * pins and modes its own over the same sheet, a selection going to it while it's open, drawn again
 * after its own reload, closed with the page, and its place kept on the device. What works in it
 * while the page shows something else: undo, the typing's steps and *Reveal*.
 */
import fs from 'node:fs';
import path from 'node:path';
import '@i18n';
import { Activity, useLayoutEffect, useRef } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  NodeCanvasEngineProvider,
  useNodeCanvasEngine,
} from '@features/node-canvas/engine/engine-context';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { shortcutManager } from '@services/shortcut-manager';
import { AppWindows } from '@ui/window-portal/app-windows';
import { forgetScreens } from '@ui/window-portal/window-screens';
import type { OwnerWindow } from '@ui/owner-window';
import { useHistoryControls } from '@/bitsmixer/features/document/history-controls';
import { flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { SidebarControls } from '@/bitsmixer/features/surface/panel-toggles';
import { NodeMenu } from '@/bitsmixer/features/nodes/node-menu';
import { MonitorSidebar } from './monitor-sidebar';
import { SidebarWindowHost } from './sidebar-window-view';
import { newWindowTabs, showInSidebar, sidebarTabs, windowTabs } from './sidebar';
import { SidebarTabs } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import { hostPins, windowPins } from './pins-host';
import {
  FRAME,
  PLACE_POLL_MS,
  PLACING_MS,
  READY,
  READY_WAIT_MS,
} from '@features/node-canvas/monitor-sidebar/sidebar-window';
import { sidebarWindow } from './sidebar-window';
import { useSidebarWindow } from './sidebar-window-state';

const snacks: string[] = [];
jest.mock('@shared/ui/snack', () => ({ showSnack: (text: string) => snacks.push(text) }));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: jest.fn() }) },
}));
jest.mock('@/bitsmixer/features/document/document', () => ({ documents: { docId: 'doc-1' } }));
/** The device: the panel's pins and the window's, each under a key of its own */
jest.mock('./pins-host', () => {
  const device = new Map<string, readonly string[]>();
  const panesOf: Record<string, Record<string, number>> = {};
  const backend = (prefix: string) => ({
    scope: () => 'file',
    read: (_file: string, sheet: string) => Promise.resolve(device.get(prefix + sheet) ?? null),
    write: (_file: string, sheet: string, pins: readonly string[]) => {
      device.set(prefix + sheet, [...pins]);
      return Promise.resolve();
    },
    placesOf: (_file: string, sheet: string) => panesOf[prefix + sheet] ?? {},
    writePlaces: (_file: string, sheet: string, places: Record<string, number>) =>
      void (panesOf[prefix + sheet] = places),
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
  at: { screenX: number; screenY: number; outerWidth: number; outerHeight: number };
  focus: jest.Mock;
}
let opened: Opened[];
/** What the next `window.open` does in place of opening one */
let blocked: boolean;
/** The browser's zoom of the page: the content's own size is in its pixels, nothing else is */
let zoom: number;
/** What the browser adds to each size asked for: a screen scaled by a fraction */
let rounds: [width: number, height: number];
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
    outerWidth: n('width') + FRAME.width + rounds[0],
    outerHeight: n('height') + FRAME.height + rounds[1],
  };
  let closed = false;
  const focus = jest.fn();
  const define = (name: string, get: () => unknown) =>
    Object.defineProperty(win, name, { configurable: true, get });
  for (const name of Object.keys(at) as (keyof typeof at)[]) define(name, () => at[name]);
  define('innerWidth', () => Math.round((at.outerWidth - FRAME.width) / zoom));
  define('innerHeight', () => Math.round((at.outerHeight - FRAME.height) / zoom));
  define('closed', () => closed);
  Object.assign(win, {
    focus,
    matchMedia: window.matchMedia,
    close: () => {
      closed = true;
    },
    moveTo: (x: number, y: number) => Object.assign(at, { screenX: x, screenY: y }),
    resizeTo: (w: number, h: number) =>
      Object.assign(at, { outerWidth: w + rounds[0], outerHeight: h + rounds[1] }),
  });
  opened.push({ win, features, at, focus });
  return win;
}

const sheet = useSheetStore.getState;
const place = () => useBmSettings.getState().sidebar.windowPlace;
const latest = () => opened[opened.length - 1];
const button = () => document.querySelector('[data-bm-sidebar-window-button]') as HTMLElement;
const inWindow = () => latest().win.document.querySelector('[data-monitor-sidebar-column]');
const shownIn = (doc: Document, root: string) =>
  doc
    .querySelector(`${root} [data-monitor-sidebar-body]`)
    ?.getAttribute('data-monitor-sidebar-body');
const windowShows = () => shownIn(latest().win.document, '[data-monitor-sidebar-column]');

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
  render(<Page />);
  return ids;
}

/** The sheet's canvas as far as the engine needs it: shown it has a size, hidden it has none */
let canvas: NodeCanvasEngine;
/** The nodes as the canvas last drew them: hidden, it doesn't follow the sheet */
let drawn: ReturnType<typeof sheet>['nodes'];
function Canvas() {
  const engine = useNodeCanvasEngine();
  const nodes = useSheetStore(s => s.nodes);
  useLayoutEffect(() => {
    drawn = nodes;
  }, [nodes]);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    canvas = engine;
    const el = ref.current as HTMLDivElement;
    el.getBoundingClientRect = () => {
      const hidden = !!el.closest('[style*="display: none"]');
      return { x: 0, y: 0, width: hidden ? 0 : 800, height: hidden ? 0 : 600 } as DOMRect;
    };
    engine.attachContainer(el);
    return () => engine.attachContainer(null);
  }, [engine]);
  return <div ref={ref} data-canvas="" />;
}

function Tool() {
  useHistoryControls();
  return (
    <NodeCanvasEngineProvider>
      <div>
        <SidebarControls />
        <Canvas />
        <MonitorSidebar />
        <SidebarWindowHost />
      </div>
    </NodeCanvasEngineProvider>
  );
}

/** The same element each time, as the app keeps it: a tool shown again isn't rendered anew */
const TOOL = <Tool />;
/** The app: the tool kept mounted and hidden while the page shows something else */
function Routed() {
  const shown = useLocation().pathname === '/tools/bitsmixer';
  return (
    <>
      <p data-page={shown ? 'sheet' : 'other'} />
      <Activity mode={shown ? 'visible' : 'hidden'}>{TOOL}</Activity>
      <AppWindows />
    </>
  );
}
const Page = () => (
  <MemoryRouter initialEntries={['/tools/bitsmixer']}>
    <GoTo />
    <Routed />
  </MemoryRouter>
);
/** Goes to another page of the app */
let goTo: (path: string) => void;
function GoTo() {
  const navigate = useNavigate();
  useLayoutEffect(() => {
    goTo = path => act(() => void navigate(path));
  }, [navigate]);
  return null;
}
/** A click on the canvas that selects one node */
const select = (id: string) => act(() => sheet().select(id, false));

let load = 0;
beforeEach(() => {
  opened = [];
  blocked = false;
  zoom = 1;
  rounds = [0, 0];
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
  act(() => sidebarWindow.close());
  jest.useRealTimers();
  cleanup();
  jest.restoreAllMocks();
  delete (window as { getScreenDetails?: unknown }).getScreenDetails;
  document.body.replaceChildren();
});

it('draws nothing for a tab whose id is no monitor of the sheet', () => {
  const [, hex] = setup();
  act(() => showInSidebar(hex));
  const panel = '[data-side-panel]';
  expect(document.querySelector(`${panel} [data-bm-monitor-icon]`)).not.toBeNull();
  act(() => {
    useDocStore.getState().set({ busy: 'opening' });
    const op = { kind: 'op' as const, op: 'bits.logic.xor', opVersion: 1, params: {}, forms: {} };
    useSheetStore.setState(s => ({ nodes: s.nodes.map(({ id, x, y }) => ({ ...op, id, x, y })) }));
  });
  expect(sidebarTabs.state.tabs.active).toBe(hex);
  expect(document.querySelector('[role=tab]')).not.toBeNull();
  expect(document.querySelector('[data-bm-monitor-icon]')).toBeNull();
  act(() => useDocStore.getState().set({ busy: null }));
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
    expect(button().getAttribute('aria-label')).toBe('Open the monitor sidebar in a window');
    fireEvent.click(button());
    expect(open).toHaveBeenCalledWith(
      '/sidebar-window.html',
      'bineye-sidebar',
      expect.stringMatching(/^popup,left=-?\d+,top=-?\d+,width=520,height=760$/)
    );
    expect(button().getAttribute('aria-label')).toBe('Show the sidebar’s window');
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

  it('is there with the panel closed', () => {
    setup();
    act(() => useBmSettings.getState().setSidebarSetting('open', false));
    fireEvent.click(button());
    expect(opened).toHaveLength(1);
  });

  it('is in a monitor’s own menu, which opens the window on it, and shows it in the open one', () => {
    const [, hex, other] = setup();
    const menu = (id: string) =>
      render(<NodeMenu nodeId={id} at={{ anchor: { x: 0, y: 0 } }} onClose={() => undefined} />, {
        wrapper: MemoryRouter,
      });
    const first = menu(hex);
    fireEvent.click(screen.getByText('Open in a window'));
    first.unmount();
    ready();
    expect(windowShows()).toBe(hex);
    menu(other);
    fireEvent.click(screen.getByText('Show in the window'));
    expect(windowShows()).toBe(other);
    expect(opened).toHaveLength(1);
    expect(latest().focus).toHaveBeenCalledTimes(1);
  });

  it('says so when the browser blocks the window, and stays a button that opens it', () => {
    setup();
    blocked = true;
    fireEvent.click(button());
    expect(snacks).toEqual([expect.stringContaining('blocked')]);
    expect(button().getAttribute('aria-label')).toBe('Open the monitor sidebar in a window');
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
    expect(latest().win.document.title).toBe('a.bitsmixer.bineye · BitsMixer sidebar');
    act(() => useDocStore.getState().set({ name: 'b.bitsmixer.bineye' }));
    expect(latest().win.document.title).toBe('b.bitsmixer.bineye · BitsMixer sidebar');
  });

  it('with no tab names BitsMixer, as it stays open beside Words; the panel needn’t', () => {
    setup();
    fireEvent.click(button());
    ready();
    act(() => {
      for (const tabs of [sidebarTabs, windowTabs]) {
        const { active } = tabs.state.tabs;
        if (active !== null) tabs.close(active);
      }
    });
    const says = (doc: Document) => doc.querySelector('[data-monitor-sidebar-empty]')?.textContent;
    expect(says(latest().win.document)).toBe('Select a monitor in BitsMixer to show it here.');
    expect(says(document)).toBe('Select a monitor to show it here.');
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
      expect(button().getAttribute('aria-label')).toBe('Show the sidebar’s window');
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
    expect(button().getAttribute('aria-label')).toBe('Open the monitor sidebar in a window');
    fireEvent.click(button());
    expect(opened).toHaveLength(2);
  });

  it('closed a moment ago is opened again by the next press, not shown', () => {
    setup();
    fireEvent.click(button());
    ready();
    latest().win.close();
    fireEvent.click(button());
    expect(opened).toHaveLength(2);
    expect(opened[0].focus).not.toHaveBeenCalled();
    ready();
    expect(inWindow()).not.toBeNull();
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
    const [, hex] = setup();
    fireEvent.click(button());
    ready();
    const drawn = inWindow();
    goTo('/settings');
    expect(document.querySelector('[data-page="other"]')).not.toBeNull();
    expect(inWindow()).toBe(drawn);
    select(hex);
    expect(windowShows()).toBe(hex);
  });
});

describe('its own tabs', () => {
  it('follow a selection and Show in sidebar with the panel’s, the panel’s alone after it closes', () => {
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
    expect(shownIn(document, 'body')).toBe(hex);
    act(() => useBmSettings.getState().setSidebarSetting('open', false));
    act(() => showInSidebar(other));
    expect(windowShows()).toBe(other);
    expect(useBmSettings.getState().sidebar.open).toBe(false);
    expect(sidebarTabs.state.tabs.active).toBe(other);

    act(() => sidebarWindow.close());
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
    act(() => sidebarWindow.close());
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

describe('its panes', () => {
  beforeEach(() => {
    const { setSidebarSetting } = useBmSettings.getState();
    act(() => {
      setSidebarSetting('windowPanes', []);
      setSidebarSetting('windowStacked', false);
    });
    Object.assign(windowTabs, newWindowTabs());
  });

  const panes = () =>
    [...latest().win.document.querySelectorAll('[data-monitor-sidebar-pane]')].map(pane => ({
      tabs: [...pane.querySelectorAll('[data-tab-id]')].map(el => el.getAttribute('data-tab-id')),
      shows: pane
        .querySelector('[data-monitor-sidebar-body]')
        ?.getAttribute('data-monitor-sidebar-body'),
      inUse: pane.hasAttribute('data-in-use'),
    }));
  function splitOff(id: string) {
    const { win } = latest();
    Object.defineProperty(
      (win as Window & typeof globalThis).HTMLElement.prototype,
      'clientWidth',
      {
        configurable: true,
        get: () => 900,
      }
    );
    act(() => void win.dispatchEvent(new win.Event('pagehide')));
    ready();
    const { document: doc } = win;
    fireEvent.contextMenu(doc.querySelector(`[data-tab-id="${id}"]`) as Element);
    fireEvent.click(within(doc.body).getByText('Split right'));
  }

  it('split from a tab’s menu, a selection going to the one in use, or the next not locked', () => {
    const [report, hex, other] = setup();
    fireEvent.click(button());
    ready();
    select(hex);
    splitOff(hex);
    expect(panes()).toEqual([
      { tabs: [], shows: '', inUse: true },
      { tabs: [hex], shows: hex, inUse: false },
    ]);
    select(report);
    expect(panes()[0]).toEqual({ tabs: [report], shows: report, inUse: true });
    act(() => windowTabs.setLocked(true));
    select(other);
    expect(panes().map(pane => pane.shows)).toEqual([report, other]);
    // It follows alone
    expect(shownIn(document, 'body')).toBe(other);
  });

  it('are back when the app starts again, each with its pins', async () => {
    const [report, hex] = setup();
    fireEvent.click(button());
    ready();
    select(hex);
    splitOff(hex);
    select(report);
    act(() => windowTabs.pin(report));
    await settle();
    const { activeId } = useSheetsStore.getState();
    expect(device.get(`window-pins:${activeId}`)).toEqual([report, hex]);
    act(() => sidebarWindow.close());
    Object.assign(windowTabs, newWindowTabs());
    fireEvent.click(button());
    ready();
    act(() => showInSidebar(hex));
    await settle();
    expect(panes().map(pane => pane.tabs)).toEqual([[report], [hex]]);
  });
});

describe('the lock on the view shown', () => {
  const lockIn = (doc: Document) => doc.querySelector<HTMLElement>('[data-monitor-sidebar-lock]');
  const pressed = (doc: Document) => lockIn(doc)?.getAttribute('aria-pressed');

  it('is at each strip’s end while it has a tab, and says its state', () => {
    const [report] = setup();
    expect(lockIn(document)).toBeNull();
    select(report);
    expect(pressed(document)).toBe('false');
    fireEvent.click(lockIn(document) as HTMLElement);
    expect(pressed(document)).toBe('true');
    expect(sidebarTabs.state.tabs.pinned).toEqual([report]);
    act(() => sidebarTabs.close(report));
    expect(lockIn(document)).toBeNull();
  });

  it('keeps a monitor in the panel while the window follows the selection', () => {
    const [report, hex, other] = setup();
    fireEvent.click(button());
    ready();
    select(report);
    expect([windowShows(), shownIn(document, 'body')]).toEqual([report, report]);
    fireEvent.click(lockIn(document) as HTMLElement);
    for (const id of [hex, other, hex]) {
      select(id);
      expect([windowShows(), shownIn(document, 'body')]).toEqual([id, report]);
    }
  });

  it('keeps a Report in the window while the panel follows the selection, and the reverse', () => {
    const [report, hex, other] = setup();
    select(report);
    act(() => useBmSettings.getState().setSidebarSetting('open', false));
    fireEvent.click(button());
    ready();
    const { document: doc } = latest().win;
    fireEvent.click(lockIn(doc) as HTMLElement);
    for (const id of [hex, other, hex]) {
      select(id);
      expect([windowShows(), sidebarTabs.state.tabs.active]).toEqual([report, id]);
    }
    // The panel followed closed, and opens only for what's asked for by name
    expect(useBmSettings.getState().sidebar.open).toBe(false);
    act(() => showInSidebar(other));
    expect(useBmSettings.getState().sidebar.open).toBe(true);
    expect([windowShows(), shownIn(document, 'body')]).toEqual([report, other]);
    // Both locked: a selection goes nowhere, and Show in sidebar to the window
    fireEvent.click(lockIn(document) as HTMLElement);
    select(hex);
    expect([windowShows(), shownIn(document, 'body')]).toEqual([report, other]);
    act(() => showInSidebar(hex));
    expect([windowShows(), shownIn(document, 'body')]).toEqual([hex, other]);
    expect(pressed(doc)).toBe('true');
    // The window free again: it follows, the panel keeps its monitor
    fireEvent.click(lockIn(doc) as HTMLElement);
    expect(windowShows()).toBe(hex);
    select(report);
    expect([windowShows(), shownIn(document, 'body')]).toEqual([report, other]);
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
    Object.assign(latest().at, { screenX: 300, screenY: 120, outerWidth: 640, outerHeight: 600 });
    await wait(PLACE_POLL_MS);
    expect(place()).toEqual([300, 120, 640, 600]);
    // A minimized window is far off the screens: that's not its place
    Object.assign(latest().at, { screenX: -32000, screenY: -32000 });
    await wait(PLACE_POLL_MS);
    expect(place()).toEqual([300, 120, 640, 600]);
    act(() => sidebarWindow.close());
    fireEvent.click(button());
    expect(latest().features).toBe('popup,left=300,top=120,width=624,height=527');
  });

  it('is put right when the browser opens it a pixel off, and not kept so', async () => {
    setup();
    store([300, 120, 640, 600]);
    fireEvent.click(button());
    latest().at.outerHeight = 599;
    await wait(PLACING_MS + 2 * PLACE_POLL_MS);
    expect(latest().at.outerHeight).toBe(600);
    expect(place()).toEqual([300, 120, 640, 600]);
  });

  it('isn’t taken for the page’s own, whose size a window just opened can say for its own', async () => {
    setup();
    store([300, 120, 640, 600]);
    fireEvent.click(button());
    const { at } = latest();
    const own = { screenX: 0, screenY: 0, outerWidth: 1024, outerHeight: 768 };
    expect(own).toMatchObject({ outerWidth: window.outerWidth, outerHeight: window.outerHeight });
    Object.defineProperty(latest().win, 'resizeTo', { value: () => undefined });
    const real = { ...at };
    Object.assign(at, own);
    await wait(PLACE_POLL_MS);
    Object.assign(at, real);
    await wait(PLACING_MS + 2 * PLACE_POLL_MS);
    expect(place()).toEqual([300, 120, 640, 600]);
  });

  it.each([0.8, 1.25, 1.5])(
    'comes back as it was at a browser zoom of %s, time after time',
    async by => {
      zoom = by;
      setup();
      fireEvent.click(button());
      await wait(PLACING_MS);
      Object.assign(latest().at, { outerWidth: 700, outerHeight: 640 });
      await wait(PLACE_POLL_MS);
      for (let x = 310; x <= 350; x += 10) {
        act(() => sidebarWindow.close());
        fireEvent.click(button());
        expect(latest().at).toMatchObject({ outerWidth: 700, outerHeight: 640 });
        await wait(PLACING_MS);
        Object.assign(latest().at, { screenX: x });
        await wait(PLACE_POLL_MS);
        expect(place()).toEqual([x, expect.any(Number), 700, 640]);
      }
    }
  );

  it('is the reader’s from the first move or resize after the window stands', async () => {
    setup();
    store([300, 120, 640, 600]);
    fireEvent.click(button());
    await wait(150);
    Object.assign(latest().at, { screenX: 420, outerWidth: 800 });
    await wait(PLACING_MS + 2 * PLACE_POLL_MS);
    expect(latest().at).toMatchObject({ screenX: 420, outerWidth: 800 });
    expect(place()).toEqual([420, 120, 800, 600]);
  });

  it('comes back within a pixel on a screen whose sizes the browser rounds up', async () => {
    rounds = [1, 2];
    setup();
    store([300, 120, 701, 641]);
    for (let x = 310; x <= 350; x += 10) {
      fireEvent.click(button());
      await wait(PLACING_MS);
      const { at } = latest();
      expect(Math.abs(at.outerWidth - 701)).toBeLessThanOrEqual(1);
      expect(Math.abs(at.outerHeight - 641)).toBeLessThanOrEqual(1);
      // Moved, a size left alone is told a pixel off
      Object.assign(at, { screenX: x, outerWidth: at.outerWidth + 1 });
      await wait(PLACE_POLL_MS);
      expect(place()).toEqual([x, 120, 701, 641]);
      act(() => sidebarWindow.close());
    }
  });

  it('keeps a size the browser rounds as it was asked for', async () => {
    setup();
    store([300, 120, 640, 600]);
    fireEvent.click(button());
    const { at, win } = latest();
    Object.assign(at, { outerWidth: 641 });
    Object.assign(win, { resizeTo: () => undefined });
    await wait(PLACING_MS);
    Object.assign(at, { screenX: 420 });
    await wait(PLACE_POLL_MS);
    expect(place()).toEqual([420, 120, 640, 600]);
  });

  it('on the page’s screen asks for nothing; off every screen it’s pulled back', () => {
    const ask = jest.fn();
    setScreens(ask);
    Object.defineProperty(window.screen, 'isExtended', { configurable: true, value: false });
    setup();
    store([300, 120, 640, 600]);
    fireEvent.click(button());
    act(() => sidebarWindow.close());
    store([9000, 120, 640, 600]);
    fireEvent.click(button());
    expect(latest().features).toBe('popup,left=640,top=220,width=624,height=527');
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
      outerWidth: 640,
      outerHeight: 600,
    });
    expect(place()).toEqual([-1200, 100, 640, 600]);
    // Known from then on: opened there, with no question
    act(() => sidebarWindow.close());
    fireEvent.click(button());
    expect(latest().features).toBe('popup,left=-1200,top=100,width=624,height=527');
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
      act(() => sidebarWindow.close());
    }
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('on another screen, the reader having moved the window while the browser asked: theirs', async () => {
    let allow: () => void = () => undefined;
    const screens = [{ ...screen2, availLeft: 0, availWidth: 1920 }, screen2];
    setScreens(jest.fn(() => new Promise(resolve => (allow = () => resolve({ screens })))));
    setup();
    store([-1200, 100, 640, 600]);
    fireEvent.click(button());
    await wait(PLACING_MS);
    Object.assign(latest().at, { screenX: 500, screenY: 80 });
    allow();
    await wait(PLACING_MS + PLACE_POLL_MS);
    expect(latest().at).toMatchObject({ screenX: 500, screenY: 80 });
    expect(place()).toEqual([500, 80, 640, 600]);
  });
});

describe('whatever the page shows', () => {
  const size = { configurable: true, get: () => 600 };
  const inPage = (event: KeyboardEvent) => shortcutManager.handleKeyDown(event);
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', size);
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', size);
    window.addEventListener('keydown', inPage);
  });
  afterEach(() => window.removeEventListener('keydown', inPage));
  const key = (win: OwnerWindow | Window, init: KeyboardEventInit) =>
    act(
      () =>
        void win.document.body.dispatchEvent(
          new (win as OwnerWindow).KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            ...init,
          })
        )
    );
  const undo = (win: OwnerWindow | Window) => key(win, { key: 'z' });
  const redo = (win: OwnerWindow | Window) => key(win, { key: 'y' });
  const xOf = (id: string) => sheet().nodes.find(n => n.id === id)?.x;

  /** The window open, and a monitor moved twice: two steps */
  function movedTwice(): string {
    const [, hex] = setup();
    fireEvent.click(button());
    ready();
    act(() => {
      resetHistory();
      for (const x of [10, 20]) {
        sheet().moveNode(hex, x, 0);
        flushHistory();
      }
    });
    return hex;
  }

  it('one undo is one step, in the window and in the page, the sheet shown', () => {
    const hex = movedTwice();
    undo(latest().win);
    expect(xOf(hex)).toBe(10);
    undo(window);
    expect(xOf(hex)).toBe(0);
    redo(latest().win);
    expect(xOf(hex)).toBe(10);
  });

  it.each(['/settings', '/tools/words'])(
    'undo and redo work in the window with the page on %s, and not in that page',
    path => {
      const hex = movedTwice();
      goTo(path);
      undo(window);
      expect(xOf(hex)).toBe(20);
      undo(latest().win);
      expect(xOf(hex)).toBe(10);
      undo(latest().win);
      redo(latest().win);
      expect(xOf(hex)).toBe(10);
      redo(window);
      expect(xOf(hex)).toBe(10);
      // Back on the sheet, still one listener each
      goTo('/tools/bitsmixer');
      undo(latest().win);
      expect(xOf(hex)).toBe(0);
      redo(window);
      expect(xOf(hex)).toBe(10);
    }
  );

  it('a word typed in the window is one step with the page on the settings', async () => {
    const [report] = setup();
    act(() => void sheet().editReport(report, { mode: 'edit', text: 'Was' }));
    select(report);
    fireEvent.click(button());
    const { win } = latest();
    Object.defineProperty(win.HTMLElement.prototype, 'clientWidth', size);
    Object.defineProperty(win.HTMLElement.prototype, 'clientHeight', size);
    ready();
    const area = await waitFor(() => {
      const found = win.document.querySelector<HTMLTextAreaElement>('[data-bm-report-text]');
      expect(found).not.toBeNull();
      return found as HTMLTextAreaElement;
    });
    goTo('/settings');
    act(() => {
      flushHistory();
      resetHistory();
    });
    for (const text of ['Was i', 'Was is', 'Was isn']) {
      fireEvent.input(area, { target: { value: text } });
      await settle();
    }
    const textOf = () => (sheet().nodes.find(n => n.id === report) as { text?: string }).text;
    expect(textOf()).toBe('Was isn');
    undo(win);
    expect(textOf()).toBe('Was');
    redo(win);
    expect(textOf()).toBe('Was isn');
  });

  /** The window's tab of a monitor far down the sheet, revealed by its menu */
  function revealFar(path?: string, meanwhile?: (far: string) => void): string {
    setup();
    let far = '';
    act(() => {
      far = sheet().addNode({ kind: 'monitor.hex' }, { x: 3000, y: 2000 });
    });
    jest.spyOn(canvas, 'getNodeRect').mockImplementation(id => {
      const node = id === far ? drawn.find(n => n.id === id) : undefined;
      return node ? { x: node.x, y: node.y, width: 400, height: 300 } : null;
    });
    select(far);
    fireEvent.click(button());
    ready();
    act(() => showInSidebar(far));
    act(() => sheet().clearSelection());
    if (path) goTo(path);
    act(() => meanwhile?.(far));
    const doc = latest().win.document;
    fireEvent.contextMenu(doc.querySelector(`[data-tab-id="${far}"]`) as Element);
    fireEvent.click(within(doc.body).getByText('Reveal monitor on canvas'));
    return far;
  }
  /** The far monitor's right and bottom edges 24 px inside the canvas's 800 by 600 */
  const revealed = { x: 800 - 24 - 3400, y: 600 - 24 - 2300, zoom: 1 };

  it('Reveal in the window moves the page’s own canvas', () => {
    const far = revealFar();
    expect(canvas.getViewport()).toEqual(revealed);
    expect(sheet().selected).toEqual([far]);
  });

  it.each(['/settings', '/tools/words'])(
    'Reveal with the page on %s goes to the sheet, then pans by the canvas’s real size',
    async path => {
      const far = revealFar(path);
      expect(document.querySelector('[data-page="sheet"]')).not.toBeNull();
      await waitFor(() => expect(canvas.getViewport()).toEqual(revealed));
      expect(sheet().selected).toEqual([far]);
    }
  );

  it('Reveal goes to where the monitor is now, moved while the page showed the settings', async () => {
    revealFar('/settings', far => sheet().moveNode(far, 5000, 4000));
    const moved = { x: revealed.x - 2000, y: revealed.y - 2000, zoom: 1 };
    await waitFor(() => expect(canvas.getViewport()).toEqual(moved));
  });
});
