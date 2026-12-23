/**
 * The sidebar's own window for any tool, with two made-up ones at once: each has a state, a browser
 * name, a place, tabs and pins of its own, and nothing done with one's window reaches the other's.
 */
import '@i18n';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ContextMenu } from '@ui/menu';
import { AppWindows, showAppWindow } from '@ui/window-portal/app-windows';
import { forgetScreens } from '@ui/window-portal/window-screens';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { NodeCanvasEngineProvider } from '../engine/engine-context';
import { createReveal } from './reveal';
import { SidebarTabs } from './sidebar-store';
import {
  createSidebarWindow,
  FRAME,
  PLACE_POLL_MS,
  PLACING_MS,
  READY,
  READY_WAIT_MS,
} from './sidebar-window';
import { SidebarWindowControls, useSidebarWindowItem } from './sidebar-window-controls';
import { createSidebarWindowState, followingTabs, isWindowOpen } from './sidebar-window-state';
import { SidebarWindowView, useSidebarWindowHost } from './sidebar-window-view';

const snacks: string[] = [];
jest.mock('@shared/ui/snack', () => ({ showSnack: (text: string) => snacks.push(text) }));

/** The device: the pins by tool, place and sheet */
const device = new Map<string, readonly string[]>();
const pins = (where: string) => ({
  scope: () => 'here',
  read: (_scope: string, sheet: string) => Promise.resolve(device.get(`${where} ${sheet}`) ?? null),
  write: (_scope: string, sheet: string, kept: readonly string[]) => {
    device.set(`${where} ${sheet}`, [...kept]);
    return Promise.resolve();
  },
});
const SHEET = { doc: 'd', sheet: 's', level: '' };

/** A tool of its own: what it needs while its window is open is counted */
function makeTool(name: string) {
  const state = createSidebarWindowState();
  const tabs = {
    panel: new SidebarTabs(pins(`${name} panel`)),
    window: new SidebarTabs(pins(`${name} window`)),
  };
  const kept = { place: [] as number[] };
  const closed = jest.fn();
  const sidebarWindow = createSidebarWindow({
    tool: 'words',
    state,
    name: `test-${name}`,
    tabs,
    place: { get: () => kept.place, set: place => (kept.place = place) },
    onClosed: closed,
  });
  const running: Window[] = [];
  const needs = (win: Window) => {
    running.push(win);
    return () => void running.splice(running.indexOf(win), 1);
  };
  const draws = { count: 0 };
  function Content() {
    draws.count++;
    const { active } = tabs.window.store.getState().tabs;
    return <p data-shows={active ?? ''}>{name}</p>;
  }
  const draw = (engine: NodeCanvasEngine) => (
    <SidebarWindowView
      sidebarWindow={sidebarWindow}
      title={`doc · ${name}`}
      engine={engine}
      needs={needs}
    >
      <Content />
    </SidebarWindowView>
  );
  const reveal = createReveal(() => undefined);
  function Tool() {
    useSidebarWindowHost({ name, sidebarWindow, reveal, draw });
    const item = useSidebarWindowItem(sidebarWindow);
    return (
      <section aria-label={name}>
        <SidebarWindowControls sidebarWindow={sidebarWindow}>
          <i data-toggle="" />
        </SidebarWindowControls>
        <ContextMenu open anchorEl={document.body} onClose={() => undefined}>
          {item('b', () => undefined)}
        </ContextMenu>
      </section>
    );
  }
  return { state, tabs, kept, closed, sidebarWindow, running, draws, Tool };
}

interface Opened {
  name: string;
  features: string;
  win: Window;
  at: { screenX: number; screenY: number; outerWidth: number; outerHeight: number };
  focus: jest.Mock;
}
let opened: Opened[];
let blocked: boolean;

function openWindow(_url: string, name: string, features: string): Window | null {
  if (blocked) return null;
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const win = frame.contentWindow as Window;
  const n = (key: string) => Number(new RegExp(`${key}=(-?\\d+)`).exec(features)?.[1]);
  const at = {
    screenX: n('left'),
    screenY: n('top'),
    outerWidth: n('width') + FRAME.width,
    outerHeight: n('height') + FRAME.height,
  };
  let closed = false;
  const focus = jest.fn();
  for (const key of Object.keys(at) as (keyof typeof at)[])
    Object.defineProperty(win, key, { configurable: true, get: () => at[key] });
  Object.defineProperty(win, 'closed', { configurable: true, get: () => closed });
  Object.assign(win, {
    focus,
    close: () => void (closed = true),
    moveTo: (x: number, y: number) => Object.assign(at, { screenX: x, screenY: y }),
    resizeTo: (w: number, h: number) => Object.assign(at, { outerWidth: w, outerHeight: h }),
  });
  opened.push({ name, features, win, at, focus });
  return win;
}

const ready = (win: Window) =>
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: READY,
        origin: location.origin,
        source: win as unknown as MessageEventSource,
      })
    );
  });
const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
const textIn = (win: Window) => win.document.querySelector('[data-shows]')?.textContent;

let one: ReturnType<typeof makeTool>;
let two: ReturnType<typeof makeTool>;
const buttons = () => screen.getAllByRole('button', { hidden: true });

beforeEach(async () => {
  jest.useFakeTimers();
  opened = [];
  blocked = false;
  snacks.length = 0;
  device.clear();
  forgetScreens();
  jest.spyOn(window, 'open').mockImplementation(openWindow as typeof window.open);
  jest.spyOn(window.screen, 'availWidth', 'get').mockReturnValue(1920);
  jest.spyOn(window.screen, 'availHeight', 'get').mockReturnValue(1040);
  one = makeTool('one');
  two = makeTool('two');
  for (const { tabs } of [one, two])
    for (const place of Object.values(tabs)) place.show(SHEET, () => true);
  render(
    <>
      <NodeCanvasEngineProvider>
        <one.Tool />
      </NodeCanvasEngineProvider>
      <NodeCanvasEngineProvider>
        <two.Tool />
      </NodeCanvasEngineProvider>
      <AppWindows />
    </>
  );
  await wait(0);
});
afterEach(() => {
  act(() => {
    one.sidebarWindow.close();
    two.sidebarWindow.close();
    showAppWindow('one', null);
    showAppWindow('two', null);
  });
  cleanup();
  jest.restoreAllMocks();
  jest.useRealTimers();
  document.body.replaceChildren();
});

/** Both tools' windows, open and drawn */
async function openBoth(): Promise<[Opened, Opened]> {
  for (const { sidebarWindow } of [one, two]) {
    act(() => sidebarWindow.open());
    ready(opened[opened.length - 1].win);
  }
  await wait(PLACING_MS + PLACE_POLL_MS);
  return [opened[0], opened[1]];
}

it('opens each tool’s by a name of its own, and draws that tool in it', async () => {
  const [first, second] = await openBoth();
  expect(opened.map(o => o.name)).toEqual(['test-one', 'test-two']);
  expect([textIn(first.win), textIn(second.win)]).toEqual(['one', 'two']);
  expect([first.win.document.title, second.win.document.title]).toEqual(['doc · one', 'doc · two']);
  expect([one.running, two.running]).toEqual([[first.win], [second.win]]);
  // Shown again, only the one asked for comes to the front
  act(() => two.sidebarWindow.open());
  expect(opened).toHaveLength(2);
  expect([first.focus, second.focus].map(f => f.mock.calls.length)).toEqual([0, 1]);
});

it('closes one and leaves the other open, drawn and with what it needs', async () => {
  const [first, second] = await openBoth();
  act(() => one.sidebarWindow.close());
  expect([first.win.closed, second.win.closed]).toEqual([true, false]);
  expect([one.closed, two.closed].map(f => f.mock.calls)).toEqual([[[first.win]], []]);
  expect([isWindowOpen(one.state), isWindowOpen(two.state)]).toEqual([false, true]);
  expect([one.running, two.running]).toEqual([[], [second.win]]);
  expect(textIn(second.win)).toBe('two');
});

it('draws only the one that loaded again anew', async () => {
  const [first, second] = await openBoth();
  const before = two.draws.count;
  act(() => void first.win.dispatchEvent(new Event('pagehide')));
  await wait(0);
  expect(textIn(first.win)).toBeUndefined();
  // Loading, it still has what it needs: it isn't closed
  expect(one.running).toEqual([first.win]);
  ready(first.win);
  expect(textIn(first.win)).toBe('one');
  expect(textIn(second.win)).toBe('two');
  expect(two.draws.count).toBe(before);
  // The other's page not being there is that one's alone, too
  act(() => void first.win.dispatchEvent(new Event('pagehide')));
  await wait(READY_WAIT_MS + PLACE_POLL_MS);
  expect([first.win.closed, second.win.closed]).toEqual([true, false]);
});

it('keeps each one’s place', async () => {
  const [first, second] = await openBoth();
  Object.assign(second.at, { screenX: 700, screenY: 60 });
  await wait(PLACE_POLL_MS);
  expect(one.kept.place).toEqual([]);
  expect(two.kept.place).toEqual([700, 60, 536, 833]);
  Object.assign(first.at, { screenX: 30, screenY: 40, outerWidth: 600 });
  await wait(PLACE_POLL_MS);
  expect(one.kept.place).toEqual([30, 40, 600, 833]);
  expect(two.kept.place).toEqual([700, 60, 536, 833]);
  act(() => two.sidebarWindow.close());
  act(() => two.sidebarWindow.open());
  expect(opened[2].features).toBe('popup,left=700,top=60,width=520,height=760');
});

it('sends a selection to the places of its tool that aren’t locked, and keeps their pins apart', async () => {
  const goesTo = () => followingTabs(one.state, one.tabs);
  expect(goesTo()).toEqual([one.tabs.panel]);
  await openBoth();
  expect(goesTo()).toEqual([one.tabs.window, one.tabs.panel]);
  act(() => {
    for (const tabs of goesTo()) tabs.follow('a');
    one.tabs.window.setLocked(true);
  });
  expect(goesTo()).toEqual([one.tabs.panel]);
  expect(two.tabs.window.state.tabs.active).toBeNull();
  await wait(0);
  expect(device.get('one window s')).toEqual(['a..lock']);
  expect(device.get('one panel s') ?? []).toEqual([]);
  expect(device.get('two window s') ?? []).toEqual([]);
});

it('says in the button and the menu’s item which of them is open', () => {
  const words = () => buttons().map(b => b.getAttribute('aria-label'));
  expect(words()).toEqual(Array(2).fill('Open the monitor sidebar in a window'));
  expect(screen.getAllByText('Open in a window')).toHaveLength(2);
  fireEvent.click(buttons()[1]);
  expect(words()).toEqual(['Open the monitor sidebar in a window', 'Show the sidebar’s window']);
  expect(opened.map(o => o.name)).toEqual(['test-two']);
  fireEvent.click(screen.getByText('Show in the window'));
  expect(two.tabs.window.state.tabs.active).toBe('b');
  expect(one.tabs.window.state.tabs.active).toBeNull();
});

it('says when the browser blocks it, or its page never comes, and tries again', async () => {
  blocked = true;
  act(() => one.sidebarWindow.open());
  expect(snacks).toEqual([
    'The browser blocked the sidebar’s window. Allow pop-ups for this site, then open it again.',
  ]);
  blocked = false;
  act(() => one.sidebarWindow.open());
  await wait(READY_WAIT_MS + PLACE_POLL_MS);
  expect(snacks[1]).toBe('The sidebar’s window could not be loaded.');
  expect(opened[0].win.closed).toBe(true);
  act(() => one.sidebarWindow.open());
  ready(opened[1].win);
  expect(textIn(opened[1].win)).toBe('one');
});
