/**
 * The calculator's monitor sidebar in a window of its own: what opens it, which calculator it shows
 * whatever the page does, its tabs, pins and lock apart from the panel's, and what is changed, undone
 * and revealed from it, the page on the calculator, on a number sheet or on something else.
 */
import '@i18n';
import { Activity, useLayoutEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import {
  fakeWindows,
  windowReady,
  type OpenedWindow,
} from '@features/node-canvas/monitor-sidebar/sidebar-window-test-utils';
import type { CalculatorSheetV2 } from '@shared/format/words';
import { createNumberSheet } from '@shared/tools/words/edit/sheets';
import { AppWindows } from '@ui/window-portal/app-windows';
import { forgetScreens } from '@ui/window-portal/window-screens';
import {
  closeDocument,
  flushHistory,
  openDocument,
  removeSheet,
  setActiveSheet,
  useCalculatorStore,
  useDocumentStore,
  useViewStateStore,
} from '@/words/stores';
import { useHistoryStore } from '@/words/stores/history';
import { PANES_KEY, PINS_KEY } from '@/words/stores/monitor-pins';
import { setMonitorsSetting, useWordsSettingsStore } from '@/words/stores/words-settings';
import { useHistoryControls } from '@/words/features/history-controls';
import { Surface } from '@/words/features/surface/surface';
import { layOut, monitorSheets } from './monitor-sidebar-test-utils';
import { newWindowTabs, windowTabs } from './monitor-tabs';
import { sidebarWindow } from './sidebar-window';

jest.mock('@/words/features/main-toolbar', () => ({ MainToolbar: () => null }));
// It measures the page with Vite's `import.meta`
jest.mock('@/words/features/calculator/export/export-sheet', () => ({
  saveCalculatorSheetExport: jest.fn(),
}));
jest.mock('@features/node-canvas/export/rasterize', () => ({ reducedPngScale: () => null }));

let count = 0;
let A = '';
let B = '';
let NUMBER = '';
let opened: OpenedWindow[];

let goTo: (path: string) => void;
function GoTo() {
  const navigate = useNavigate();
  useLayoutEffect(() => {
    goTo = path => act(() => void navigate(path));
  }, [navigate]);
  return null;
}
function Tool() {
  useHistoryControls();
  return <Surface />;
}
/** The same element each time, as the app keeps it: a tool shown again isn't rendered anew */
const TOOL = <Tool />;
function Routed() {
  const { pathname } = useLocation();
  return (
    <>
      <output>{pathname}</output>
      <Activity mode={pathname === '/tools/words' ? 'visible' : 'hidden'}>
        <main>{TOOL}</main>
      </Activity>
      <AppWindows />
    </>
  );
}

const sheet = (id = A) => useDocumentStore.getState().sheets[id] as CalculatorSheetV2;
const found = (id: string) =>
  sheet().nodes.find(n => n.id === id) as unknown as Record<string, unknown>;
const select = (id: string) => act(() => useCalculatorStore.getState().select(id, false));
const activate = (id: string) => act(() => setActiveSheet(id));
const page = () => screen.getByRole('status').textContent;
const button = () => document.querySelector('[data-words-sidebar-window-button]') as HTMLElement;
const panel = () => document.querySelector('[data-side-panel="words-monitors"]') as HTMLElement;

const latest = () => opened[opened.length - 1].win;
const column = () =>
  latest().document.querySelector('[data-monitor-sidebar-column]') as HTMLElement;
const tabsIn = (root: HTMLElement) => within(root).queryAllByRole('tab', { hidden: true });
const names = (root: HTMLElement) => tabsIn(root).map(tab => tab.textContent);
const shownIn = (root: HTMLElement) =>
  root.querySelector('[data-monitor-sidebar-body]')?.getAttribute('data-monitor-sidebar-body');
const view = () => column().querySelector('[data-words-monitor-view]') as HTMLElement;
const says = () => column().querySelector('[data-monitor-sidebar-empty]')?.textContent;
const pinIn = (root: HTMLElement) =>
  fireEvent.click(root.querySelector('[data-tab-pin]') as Element);
const lockIn = (root: HTMLElement) =>
  fireEvent.click(root.querySelector('[data-monitor-sidebar-lock]') as Element);

function openWindow(): void {
  fireEvent.click(button());
  windowReady(latest());
}
/** Undo's keys, pressed in the window */
const undoThere = () =>
  act(() => {
    const { KeyboardEvent } = latest() as typeof globalThis & Window;
    const event = { key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true };
    latest().document.body.dispatchEvent(new KeyboardEvent('keydown', event));
  });
const undoName = () => useHistoryStore.getState().undo?.name;

beforeEach(async () => {
  jest.restoreAllMocks();
  layOut(window, () => 480);
  // A tool that isn't shown has no size, so nothing pans there
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const hidden = this.closest('[style*="display: none"]');
    return { x: 0, y: 0, width: hidden ? 0 : 800, height: hidden ? 0 : 600 } as DOMRect;
  });
  forgetScreens();
  jest.spyOn(window.screen, 'availWidth', 'get').mockReturnValue(1920);
  jest.spyOn(window.screen, 'availHeight', 'get').mockReturnValue(1040);
  const windows = fakeWindows(win => layOut(win, () => 480));
  opened = windows.opened;
  jest.spyOn(window, 'open').mockImplementation(windows.open);
  count += 1;
  A = `a${count}`;
  B = `b${count}`;
  NUMBER = `n${count}`;
  act(() => {
    openDocument(
      {
        tool: 'words',
        version: 2,
        sheets: [...monitorSheets(A, B), createNumberSheet(NUMBER, NUMBER)],
      } as never,
      { name: 'a.words.bineye', path: '/a.words.bineye' }
    );
    setActiveSheet(A);
    setMonitorsSetting('open', true);
    setMonitorsSetting('windowPlace', []);
    setMonitorsSetting('windowPanes', []);
    setMonitorsSetting('windowStacked', false);
    Object.assign(windowTabs, newWindowTabs());
  });
  render(
    <MemoryRouter initialEntries={['/tools/words']}>
      <GoTo />
      <Routed />
    </MemoryRouter>
  );
  await waitFor(() => expect(document.getElementById('calc-node-num')).toBeInTheDocument());
});
afterEach(() => {
  act(() => sidebarWindow.close());
  cleanup();
  document.body.replaceChildren();
});

describe('what opens it', () => {
  it('the button before the sidebar’s toggle: a window of Words’ own, named after the document', () => {
    openWindow();
    expect(opened[0]).toMatchObject({
      url: '/sidebar-window.html#words',
      name: 'bineye-words-sidebar',
    });
    const title = () => latest().document.title;
    expect(title()).toBe('a.words.bineye · Words sidebar');
    act(() => useViewStateStore.getState().setFile({ name: 'b.words.bineye' }));
    expect(title()).toBe('b.words.bineye · Words sidebar');
    expect(button().getAttribute('aria-label')).toBe('Show the sidebar’s window');
    fireEvent.click(button());
    expect(opened).toHaveLength(1);
    expect(opened[0].focus).toHaveBeenCalledTimes(1);
  });

  it('a tab’s menu, on that tab', () => {
    select('num');
    pinIn(panel());
    select('led');
    fireEvent.contextMenu(tabsIn(panel())[0]);
    fireEvent.click(screen.getByText('Open in a window'));
    windowReady(latest());
    expect([shownIn(panel()), shownIn(column())]).toEqual(['led', 'num']);
  });

  it('the menu of each kind of monitor, and no other node’s', () => {
    const menuOf = (id: string) => {
      const at = document.getElementById(`calc-node-${id}`) as HTMLElement;
      act(() => useCalculatorStore.getState().showMoreMenu(at, found(id) as never));
      const item = screen.queryByText(/ in (a|the) window$/);
      return { item, close: () => act(() => useCalculatorStore.getState().hideMoreMenu()) };
    };
    for (const id of ['num', 'bits', 'col', 'led']) {
      const { item } = menuOf(id);
      expect(item?.textContent).toBe(id === 'num' ? 'Open in a window' : 'Show in the window');
      fireEvent.click(item as Element);
      if (id === 'num') windowReady(latest());
      expect(shownIn(column())).toBe(id);
      expect(useCalculatorStore.getState().moreMenu.node).toBeNull();
    }
    expect(opened).toHaveLength(1);
    for (const id of ['n', 'add', 'switch', 'endian', 'later']) {
      const { item, close } = menuOf(id);
      expect([id, item]).toEqual([id, null]);
      expect(screen.getByText('Remove')).toBeInTheDocument();
      close();
    }
  });
});

describe('the calculator it shows', () => {
  it('is the one shown last in the page, a number sheet or another tool in its place', async () => {
    openWindow();
    select('num');
    expect(view()).toHaveTextContent('305419896');
    const value = (int: bigint) =>
      act(() =>
        useDocumentStore.getState().setNumberNodeValue(A, 'n', {
          int,
          intResolution: 32,
          signMap: {},
        } as never)
      );
    activate(NUMBER);
    value(77n);
    expect(view()).toHaveTextContent('77');
    goTo('/settings');
    value(78n);
    expect(view()).toHaveTextContent('78');
    goTo('/tools/words');
    activate(B);
    await waitFor(() => expect(says()).toBe('Select a monitor in Words to show it here.'));
    select('other');
    expect(names(column())).toEqual(['LED Monitor']);
    activate(A);
    await waitFor(() => expect(shownIn(column())).toBe('num'));
  });

  it('is the one then shown after its own is deleted, or none', async () => {
    openWindow();
    select('num');
    // The last of the document's sheets is shown then, a number sheet
    act(() => removeSheet(A));
    expect(says()).toBe(
      'No calculator sheet is shown. Show one in Words to see its monitors here.'
    );
    activate(B);
    await waitFor(() => expect(says()).toBe('Select a monitor in Words to show it here.'));
    select('other');
    expect(shownIn(column())).toBe('other');
  });

  it('is the opened document’s, also with the page on something else; without a document none', async () => {
    openWindow();
    select('num');
    goTo('/settings');
    act(() =>
      openDocument(
        { tool: 'words', version: 2, sheets: monitorSheets(`x${A}`, `x${B}`) } as never,
        {
          name: 'x.words.bineye',
        }
      )
    );
    await waitFor(() => expect(says()).toBe('Select a monitor in Words to show it here.'));
    expect(latest().document.title).toBe('x.words.bineye · Words sidebar');
    select('led');
    expect(shownIn(column())).toBe('led');
    act(() => closeDocument());
    expect(says()).toMatch(/^No calculator sheet/);
    expect(latest().document.title).toBe('Words sidebar');
  });
});

describe('its tabs', () => {
  it('follow a selection with the panel’s; a locked place keeps its own', () => {
    openWindow();
    select('num');
    expect([shownIn(panel()), shownIn(column())]).toEqual(['num', 'num']);
    lockIn(column());
    select('led');
    expect([shownIn(panel()), shownIn(column())]).toEqual(['led', 'num']);
    lockIn(column());
    lockIn(panel());
    select('col');
    expect([shownIn(panel()), shownIn(column())]).toEqual(['led', 'col']);
    act(() => sidebarWindow.close());
    lockIn(panel());
    select('bits');
    openWindow();
    expect([shownIn(panel()), shownIn(column())]).toEqual(['bits', 'col']);
  });

  it('keep their pins beside the panel’s, in the sheet’s entry, and come back with the window', async () => {
    openWindow();
    select('num');
    pinIn(panel());
    select('led');
    lockIn(column());
    const stored = () =>
      (JSON.parse(localStorage.getItem(PINS_KEY) ?? '{}') as { sheets?: Record<string, object> })
        .sheets?.[A];
    await waitFor(() =>
      expect(stored()).toMatchObject({ pins: ['num'], windowPins: ['led..lock'] })
    );
    act(() => sidebarWindow.close());
    select('num');
    openWindow();
    expect(names(column())).toEqual(['LED Monitor']);
    fireEvent.keyDown(tabsIn(column())[0], { key: 'Delete' });
    expect(found('led')).toBeDefined();
    await waitFor(() =>
      expect(stored()).toEqual({ at: expect.any(Number) as number, pins: ['num'] })
    );
  });

  it('keep how far down each view is, apart from the panel’s', () => {
    openWindow();
    select('num2');
    const inPanel = () => panel().querySelector('[data-words-monitor-view]') as HTMLElement;
    pinIn(panel());
    pinIn(column());
    fireEvent.scroll(view(), { target: { scrollTop: 300 } });
    select('led');
    select('num2');
    expect([inPanel().scrollTop, view().scrollTop]).toEqual([0, 300]);
  });
});

describe('its panes', () => {
  const paneEls = () => [
    ...latest().document.querySelectorAll<HTMLElement>('[data-monitor-sidebar-pane]'),
  ];
  const shownNow = () => paneEls().map(shownIn);
  const split = (pane: number, tab: number, name: string) => {
    fireEvent.contextMenu(tabsIn(paneEls()[pane])[tab]);
    fireEvent.click(within(latest().document.body).getByText(name));
  };

  it('split from a tab’s menu, a selection going to the one in use, or the next not locked', () => {
    openWindow();
    select('num');
    split(0, 0, 'Split down');
    expect(shownNow()).toEqual(['', 'num']);
    select('led');
    expect(shownNow()).toEqual(['led', 'num']);
    // Its tab is there: shown, not opened again
    select('num');
    expect(shownNow()).toEqual(['led', 'num']);
    lockIn(paneEls()[0]);
    select('col');
    expect(shownNow()).toEqual(['led', 'col']);
    expect(shownIn(panel())).toBe('col');
    lockIn(paneEls()[1]);
    select('bits');
    expect([...shownNow(), shownIn(panel())]).toEqual(['led', 'col', 'bits']);
  });

  it('keep how far down a view is when its tab moves', () => {
    openWindow();
    select('led');
    split(0, 0, 'Split down');
    select('num2');
    pinIn(paneEls()[0]);
    const there = paneEls()[0].querySelector('[data-words-monitor-view]') as HTMLElement;
    fireEvent.scroll(there, { target: { scrollTop: 300 } });
    split(0, 0, 'Move to the next pane');
    expect(paneEls()).toHaveLength(1);
    expect(names(column())).toEqual(['LED Monitor', 'Number Monitor']);
    expect(view().scrollTop).toBe(300);
  });

  it('are back when the app starts again, each with its pins and its lock', async () => {
    openWindow();
    select('num');
    split(0, 0, 'Split down');
    select('led');
    lockIn(paneEls()[0]);
    const stored = (key: string) =>
      (JSON.parse(localStorage.getItem(key) ?? '{}') as { sheets?: Record<string, object> })
        .sheets?.[A];
    await waitFor(() => {
      expect(stored(PINS_KEY)).toMatchObject({ windowPins: ['led..lock', 'num'] });
      expect(stored(PANES_KEY)).toMatchObject({ panes: { led: 1, num: 2 } });
    });
    expect(useWordsSettingsStore.getState().sheets.calculator.sidebar).toMatchObject({
      windowPanes: [
        { id: 1, share: 0.5 },
        { id: 2, share: 0.5 },
      ],
      windowStacked: true,
    });
    act(() => sidebarWindow.close());
    Object.assign(windowTabs, newWindowTabs());
    act(() => setActiveSheet(B));
    act(() => setActiveSheet(A));
    openWindow();
    await waitFor(() => expect(shownNow()).toEqual(['led', 'num']));
    expect(windowTabs.state.panes[1].locked).toBe(true);
  });
});

describe('what is done in it', () => {
  const PLACES: [string, () => void][] = [
    ['the calculator', () => undefined],
    ['a number sheet', () => activate(NUMBER)],
    ['the settings', () => goTo('/settings')],
  ];

  it.each(PLACES)('is the node’s, one step each, with the page on %s', async (_, leave) => {
    openWindow();
    select('num');
    pinIn(column());
    select('led');
    act(() => flushHistory());
    leave();
    const was = found('num').converters;
    fireEvent.click(tabsIn(column())[0]);
    fireEvent.click(within(column()).getByRole('button', { name: 'Formats' }));
    fireEvent.click(within(latest().document.body).getByRole('button', { name: 'A36' }));
    act(() => flushHistory());
    expect(found('num').converters).toEqual(['A2', 'A8', 'A16', 'A36']);
    expect(undoName()).toMatchObject({ action: 'setFormats', subject: 'Number Monitor' });

    fireEvent.click(
      within(view()).getByText('SIGNED', { exact: false, selector: '*:not(:has(*))' })
    );
    act(() => flushHistory());
    expect(found('num').signed).toBe(false);

    fireEvent.click(tabsIn(column())[1]);
    const picker = within(view()).getByRole('combobox');
    fireEvent.mouseDown(picker);
    fireEvent.click(picker);
    const red = () => within(latest().document.body).getByRole('option', { name: 'Red' });
    await waitFor(() => expect(red()).toBeInTheDocument());
    fireEvent.click(red());
    act(() => flushHistory());
    expect(found('led').ledColor).toBe('red');

    undoThere();
    expect(found('led').ledColor).toBeUndefined();
    undoThere();
    expect(found('num').signed).not.toBe(false);
    undoThere();
    expect(found('num').converters).toEqual(was);
    expect(useHistoryStore.getState().undo).toBeUndefined();
  });

  it('a key that deletes or renames a node on the sheet does neither', () => {
    openWindow();
    select('num');
    for (const key of ['Delete', 'Backspace', 'F2', 'Escape']) fireEvent.keyDown(view(), { key });
    expect(found('num')).toBeDefined();
    expect(useCalculatorStore.getState().selected).toEqual(['num']);
  });

  it.each([
    ...PLACES,
    [
      'the settings, a number sheet behind them',
      () => {
        activate(NUMBER);
        goTo('/settings');
      },
    ] as [string, () => void],
  ])('Reveal shows the monitor on its sheet, the page on %s', async (_, leave) => {
    openWindow();
    select('num');
    lockIn(column());
    select('led');
    leave();
    fireEvent.contextMenu(tabsIn(column())[0]);
    const menu = within(latest().document.body);
    expect(menu.queryByText(/ in (a|the) window$/)).toBeNull();
    fireEvent.click(menu.getByText('Reveal monitor on canvas'));
    expect(page()).toBe('/tools/words');
    expect(useViewStateStore.getState().activeSheetId).toBe(A);
    const node = document.getElementById('calc-node-num') as HTMLElement;
    await waitFor(() => expect(useCalculatorStore.getState().selected).toEqual(['num']));
    await waitFor(() => expect(node.contains(document.activeElement)).toBe(true));
  });

  it('its place is kept in Words’ own settings', () => {
    openWindow();
    act(() => sidebarWindow.close());
    act(() => setMonitorsSetting('windowPlace', [30, 40, 600, 700]));
    openWindow();
    expect(opened[1].features).toBe('popup,left=30,top=40,width=584,height=627');
    expect(useWordsSettingsStore.getState().sheets.calculator.sidebar.windowPlace).toEqual([
      30, 40, 600, 700,
    ]);
  });
});
