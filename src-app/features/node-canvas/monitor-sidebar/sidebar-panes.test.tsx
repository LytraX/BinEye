/**
 * The panes of a sidebar's window with a small tool of its own: the menus that split, move and close,
 * the splitter, which pane is in use, where the focus goes with a tab or a pane, and a tab dragged over
 * the panes
 */
import '@i18n';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ContextMenu } from '@ui/menu';
import { MonitorViewBox } from './monitor-view-box';
import { paneArea, type PaneLayout } from './panes';
import { MonitorSidebarColumn } from './sidebar-panes';
import { SidebarTabs, type PinsBackend } from './sidebar-store';

const COLORS = { background: '#101010', text: '#eeeeee', title: '#ffffff' };
const NAMES: Record<string, string> = { a: 'Speed', b: 'Heat', c: 'Speed', d: 'Load', e: 'Oil' };
const device: PinsBackend = {
  scope: () => null,
  read: () => Promise.resolve(null),
  write: () => Promise.resolve(),
};

let size: { width: number; height: number };
let stored: PaneLayout;
let tabs: SidebarTabs;
let open: ((key: string) => boolean) | undefined;

const onOpenTabs = (isOpen: (key: string) => boolean) => void (open = isOpen);
const draw = () =>
  render(
    <MonitorSidebarColumn
      tabs={tabs}
      place="window"
      colors={COLORS}
      empty="Select a gauge."
      onReveal={() => undefined}
      tabOf={id => ({ title: NAMES[id] })}
      sourceOf={id => ({ node: `Motor ${id}`, output: 'Out' })}
      view={id => (
        <MonitorViewBox id={id} kind="gauge" wired>
          {() => <input aria-label={`Gauge ${id}`} />}
        </MonitorViewBox>
      )}
      menuItems={(id, close) => <ContextMenu.Item label={`Tune ${id}`} onAction={close} />}
      onOpenTabs={onOpenTabs}
    />
  );

const madePanes = () => [...document.querySelectorAll<HTMLElement>('[data-monitor-sidebar-pane]')];
/** As they are seen: in the page they stand as they were made */
const paneEls = () => madePanes().sort((a, b) => Number(a.style.order) - Number(b.style.order));
/** The strip's free space takes its own right-click */
const strip = (pane: number) => within(paneEls()[pane]).getByRole('tablist');
const tabEls = (pane: number) => within(paneEls()[pane]).queryAllByRole('tab');
/** The panes in their order, each with its tabs' monitors */
const drawnPanes = () => {
  const { layout, panes } = tabs.state;
  expect(paneEls().map(el => Number(el.dataset.monitorSidebarPane))).toEqual(
    layout.panes.map(pane => pane.id)
  );
  return layout.panes.map(({ id }, at) => {
    const { pinned = [], temporary = null } = panes[id] ?? {};
    const ids = temporary === null ? pinned : [...pinned, temporary];
    expect(tabEls(at).map(el => el.textContent)).toEqual(
      ids.map(tab => expect.stringContaining(NAMES[tab]) as string)
    );
    return ids.join('');
  });
};
const shares = (...of: number[]) => of.map((share, i) => ({ id: i + 1, share }));
const inUse = () => paneEls().findIndex(el => el.dataset.inUse === 'true');
const change = (what: () => unknown) =>
  act(async () => {
    await what();
  });

async function menuOf(el: Element) {
  await change(() => fireEvent.contextMenu(el));
  return within(await screen.findByRole('menu'));
}
/** An item of a tab's menu taken */
async function take(pane: number, tab: number, name: string) {
  const menu = await menuOf(tabEls(pane)[tab]);
  await change(() => fireEvent.click(menu.getByText(name)));
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
}
const itemsOf = async (pane: number, tab = 0) => {
  const menu = await menuOf(tabEls(pane)[tab]);
  const items = menu
    .getAllByRole('menuitem')
    .map(el => `${el.getAttribute('aria-disabled') === 'true' ? '-' : ''}${el.textContent}`);
  await change(() => fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' }));
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  return items.slice(2, -2);
};

beforeAll(() => {
  window.ResizeObserver = class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  for (const [name, side] of [
    ['clientWidth', 'width'],
    ['clientHeight', 'height'],
  ] as const)
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get: () => size[side],
    });
});

beforeEach(async () => {
  size = { width: 1000, height: 600 };
  stored = { stacked: false, panes: [{ id: 1, share: 1 }] };
  tabs = new SidebarTabs(device, [], {
    read: () => stored,
    write: layout => void (stored = layout),
  });
  tabs.show({ doc: 'd', sheet: 's1', level: '' }, id => id in NAMES);
  for (const id of ['a', 'b', 'c']) {
    tabs.choose(id);
    tabs.pin(id);
  }
  await act(() => Promise.resolve());
});
afterEach(cleanup);

test('one pane has the split items alone, no splitter and no pane menu', async () => {
  draw();
  expect(await itemsOf(0)).toEqual(['Split right', 'Split down']);
  expect(screen.queryByRole('separator', { name: /pane/i })).toBeNull();
  await change(() => fireEvent.contextMenu(strip(0)));
  expect(screen.queryByRole('menu')).toBeNull();
});

test('a split takes the tab to a pane after its own; the old one stays in use, empty too', async () => {
  draw();
  await take(0, 1, 'Split right');
  expect(drawnPanes()).toEqual(['ac', 'b']);
  expect([inUse(), stored.stacked]).toEqual([0, false]);
  expect(await itemsOf(0)).toEqual([
    'Split right',
    'Split down',
    'Move to the next pane',
    'Close pane',
  ]);
  expect(await itemsOf(1)).toEqual([
    'Split right',
    'Split down',
    'Move to the previous pane',
    'Close pane',
  ]);

  await take(1, 0, 'Split right');
  expect(drawnPanes()).toEqual(['ac', '', 'b']);
  expect(within(paneEls()[1]).getByText('Select a gauge.')).toBeTruthy();
  await change(() => tabs.follow('e'));
  expect(drawnPanes()).toEqual(['ac', 'e', 'b']);
});

test('a split in the other direction turns every pane', async () => {
  size = { width: 1000, height: 900 };
  draw();
  await take(0, 0, 'Split right');
  await take(0, 0, 'Split down');
  expect(stored.stacked).toBe(true);
  expect(screen.getAllByRole('separator').map(el => el.getAttribute('aria-orientation'))).toEqual([
    'horizontal',
    'horizontal',
  ]);
});

test('where another pane has no room its item says so, and four are the most', async () => {
  size = { width: 1000, height: 319 };
  draw();
  expect(await itemsOf(0)).toEqual(['Split right', '-Split downThe window is too small']);
  await take(0, 0, 'Split right');
  await take(0, 0, 'Split right');
  for (const id of ['d', 'e']) await change(() => (tabs.choose(id), tabs.pin(id)));
  await take(0, 0, 'Split right');
  const both = ['-Split rightAt most 4 panes', '-Split downAt most 4 panes'];
  expect((await itemsOf(0)).slice(0, 2)).toEqual(both);
});

test('a tab moves on and back, and its pane goes with the last one', async () => {
  draw();
  await take(0, 2, 'Split right');
  await take(0, 0, 'Move to the next pane');
  expect(drawnPanes()).toEqual(['b', 'ca']);
  await take(1, 0, 'Move to the previous pane');
  expect(drawnPanes()).toEqual(['bc', 'a']);
  await take(1, 0, 'Move to the previous pane');
  expect(drawnPanes()).toEqual(['bca']);
  expect(stored.panes).toEqual([{ id: 1, share: 1, had: [2] }]);
});

test('Close pane in the menu of a tab and of the strip gives the tabs to the pane before', async () => {
  draw();
  await take(0, 1, 'Split right');
  await take(1, 0, 'Close pane');
  expect(drawnPanes()).toEqual(['acb']);

  await take(0, 1, 'Split right');
  const menu = await menuOf(strip(0));
  expect(menu.getAllByRole('menuitem').map(el => el.textContent)).toEqual(['Close pane']);
  await change(() => fireEvent.click(menu.getByText('Close pane')));
  expect(drawnPanes()).toEqual(['abc']);
});

test('an empty pane has a × in the lock’s place', async () => {
  draw();
  await take(0, 1, 'Split right');
  await take(1, 0, 'Split right');
  const empty = within(paneEls()[1]);
  expect(empty.queryByRole('button', { name: 'Lock this view' })).toBeNull();
  await change(() => fireEvent.click(empty.getByRole('button', { name: 'Close pane' })));
  expect(drawnPanes()).toEqual(['ac', 'b']);
});

test('a click or the focus in a pane puts it in use', async () => {
  draw();
  await take(0, 1, 'Split right');
  expect(inUse()).toBe(0);
  await change(() => fireEvent.pointerDown(screen.getByLabelText('Gauge b')));
  expect(inUse()).toBe(1);
  await change(() => screen.getByLabelText('Gauge c').focus());
  expect(inUse()).toBe(0);
  // A menu is drawn outside its pane
  await menuOf(tabEls(1)[0]);
  await change(() => fireEvent.pointerDown(screen.getByText('Tune b')));
  expect(inUse()).toBe(1);
});

test('each pane has its own lock', async () => {
  draw();
  await take(0, 1, 'Split right');
  const lock = (pane: number) =>
    within(paneEls()[pane]).getByRole('button', { name: 'Lock this view' });
  await change(() => fireEvent.click(lock(1)));
  expect([0, 1].map(pane => lock(pane).getAttribute('aria-pressed'))).toEqual(['false', 'true']);
  await change(() => fireEvent.click(lock(0)));
  await change(() => tabs.follow('d'));
  expect(drawnPanes()).toEqual(['ac', 'b']);
});

test('the splitter by the keys and by a double click, the sizes kept as shares', async () => {
  draw();
  await take(0, 1, 'Split right');
  const splitter = screen.getByRole('separator');
  const value = () => Number(splitter.getAttribute('aria-valuenow'));
  expect([
    value(),
    splitter.getAttribute('aria-valuemin'),
    splitter.getAttribute('aria-valuemax'),
  ]).toEqual([500, '220', '780']);
  await change(() => fireEvent.keyDown(splitter, { key: 'ArrowRight' }));
  expect([value(), stored.panes.map(pane => pane.share)]).toEqual([516, [0.516, 0.484]]);
  await change(() => fireEvent.keyDown(splitter, { key: 'Home' }));
  expect(value()).toBe(220);
  await change(() => fireEvent.doubleClick(splitter));
  expect(stored.panes.map(pane => pane.share)).toEqual([0.5, 0.5]);
});

test('the splitter changes nothing where it can’t move', async () => {
  draw();
  await take(0, 1, 'Split right');
  await change(() => tabs.resize({ ...stored, panes: shares(0.75, 0.25) }));
  cleanup();
  // Too narrow for two, and no whole number of pixels for each
  size = { width: 401, height: 600 };
  draw();
  const splitter = screen.getByRole('separator');
  const at = ['min', 'now', 'max'].map(name => Number(splitter.getAttribute(`aria-value${name}`)));
  expect(new Set(at).size).toBe(1);
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End'])
    await change(() => fireEvent.keyDown(splitter, { key }));
  await change(() => fireEvent.mouseDown(splitter, { button: 0, clientX: 200 }));
  for (const clientX of [260, 90, 200])
    await change(() => fireEvent.mouseMove(window, { buttons: 1, clientX }));
  await change(() => fireEvent.mouseUp(window));
  expect(stored.panes).toEqual(shares(0.75, 0.25));
});

test('Escape in the menu of the strip’s free space leaves the focus in the pane', async () => {
  draw();
  await take(0, 1, 'Split right');
  await take(1, 0, 'Split right');
  // With a tab, and without
  for (const [pane, focused] of [
    [2, () => tabEls(2)[0]],
    [1, () => within(paneEls()[1]).getByText('Select a gauge.')],
  ] as const) {
    (document.activeElement as HTMLElement | null)?.blur();
    await menuOf(strip(pane));
    await change(() => fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' }));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(focused()));
    expect(inUse()).toBe(pane);
  }
});

test('monitors of one title in two panes say where their inputs come from', async () => {
  draw();
  await take(0, 2, 'Split right');
  expect([tabEls(0)[0].textContent, tabEls(1)[0].textContent]).toEqual([
    expect.stringContaining('Motor a'),
    expect.stringContaining('Motor c'),
  ]);
});

test('every pane’s tabs are open ones for the tool', async () => {
  draw();
  await take(0, 1, 'Split right');
  const keys = ['a', 'b', 'c', 'd'].map(id => `window\nd\ns1\n\n${id}`);
  expect(keys.map(key => open?.(key))).toEqual([true, true, true, false]);
});

test('the focus of a tab that went is in the pane in use', async () => {
  draw();
  await take(0, 2, 'Split right');
  await change(() => tabEls(1)[0].focus());
  await change(() => fireEvent.keyDown(tabEls(1)[0], { key: 'Delete' }));
  expect(drawnPanes()).toEqual(['ab']);
  await waitFor(() => expect(document.activeElement).toBe(tabEls(0)[1]));
});

describe('a tab dragged over the panes', () => {
  const STRIP = 30;
  const TAB = 80;
  beforeAll(() => {
    Element.prototype.scrollTo = () => undefined;
    // Each pane as the layout has it, its strip above its content
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element
    ) {
      const pane = this.closest<HTMLElement>('[data-monitor-sidebar-pane]');
      if (!pane) return new DOMRect(0, 0, size.width, size.height);
      const id = Number(pane.dataset.monitorSidebarPane);
      const { left, top, width, height } = paneArea(tabs.state.layout, id, size);
      if (this === pane) return new DOMRect(left, top, width, height);
      if (this.getAttribute('role') === 'tab') {
        const at = [...(this.parentElement?.children ?? [])].indexOf(this);
        return new DOMRect(left + at * TAB, top, TAB, STRIP);
      }
      return this.closest('[data-tab-strip]')
        ? new DOMRect(left, top, width, STRIP)
        : new DOMRect(left, top + STRIP, width, height - STRIP);
    });
  });
  afterAll(() => jest.restoreAllMocks());

  const cover = () => document.querySelector<HTMLElement>('[data-drag-cover]');
  const line = () => document.querySelector<HTMLElement>('[data-tab-drop-line]')?.style.left;
  const area = () => {
    const el = document.querySelector<HTMLElement>('[data-monitor-sidebar-drop]');
    return el && [el.style.left, el.style.top, el.style.width, el.style.height].map(parseFloat);
  };
  /** A tab taken by the mouse to a point; gives what is shown there */
  async function drag(pane: number, tab: number, x: number, y: number) {
    const el = tabEls(pane)[tab];
    const { left, top } = el.getBoundingClientRect();
    const from = { button: 0, buttons: 1, clientX: left + 5, clientY: top + 5 };
    await change(() => fireEvent.mouseDown(el, from));
    await change(() => fireEvent.mouseMove(el, { ...from, clientX: from.clientX + 6 }));
    return over(x, y);
  }
  async function over(x: number, y: number) {
    await change(() =>
      fireEvent.mouseMove(cover() ?? document.body, { buttons: 1, clientX: x, clientY: y })
    );
    return { area: area(), line: line(), cursor: cover()?.style.cursor };
  }
  const letGo = (x: number, y: number) =>
    change(() =>
      fireEvent.mouseUp(cover() ?? document.body, { button: 0, clientX: x, clientY: y })
    );

  test('to a place in another strip, by the line there', async () => {
    draw();
    await take(0, 2, 'Split right');
    expect(drawnPanes()).toEqual(['ab', 'c']);
    expect(await drag(0, 0, 510, 10)).toEqual({ area: null, line: '500px', cursor: 'grabbing' });
    await letGo(510, 10);
    expect(drawnPanes()).toEqual(['b', 'ac']);
    expect(tabs.state.panes[2].active).toBe('a');
    expect([area(), line(), cover()]).toEqual([null, undefined, null]);
  });

  test('to another pane over its middle, last there; its own changes nothing', async () => {
    draw();
    await take(0, 2, 'Split right');
    expect(await drag(0, 0, 250, 300)).toEqual({ area: null, line: undefined, cursor: 'grabbing' });
    expect(await over(750, 300)).toEqual({
      area: [500, 0, 500, 600],
      line: undefined,
      cursor: 'grabbing',
    });
    await letGo(750, 300);
    expect(drawnPanes()).toEqual(['b', 'ca']);
  });

  test('to an edge, where the overlay is what the new pane gets', async () => {
    draw();
    expect((await drag(0, 1, 20, 300)).area).toEqual([0, 0, 500, 600]);
    expect((await over(500, 580)).area).toEqual([0, 300, 1000, 300]);
    expect((await over(980, 300)).area).toEqual([500, 0, 500, 600]);
    await letGo(980, 300);
    expect(drawnPanes()).toEqual(['ac', 'b']);

    expect((await drag(0, 0, 520, 300)).area).toEqual([500, 0, 250, 600]);
    await letGo(520, 300);
    expect(drawnPanes()).toEqual(['c', 'a', 'b']);
    expect(stored.panes.map(pane => pane.share)).toEqual([0.5, 0.25, 0.25]);
  });

  test('nowhere without the room for another pane, nor outside the window', async () => {
    size = { width: 1000, height: 319 };
    draw();
    const nowhere = { area: null, line: undefined, cursor: 'not-allowed' };
    expect(await drag(0, 0, 500, 310)).toEqual(nowhere);
    await letGo(500, 310);
    expect(await drag(0, 0, 1200, 100)).toEqual(nowhere);
    await letGo(1200, 100);
    expect(drawnPanes()).toEqual(['abc']);
  });

  test('Escape leaves every pane, its size and its tabs', async () => {
    draw();
    await take(0, 2, 'Split right');
    await change(() => tabs.resize({ ...stored, panes: shares(0.7, 0.3) }));
    const before = tabs.state;
    expect((await drag(0, 0, 980, 300)).area).not.toBeNull();
    await change(() => fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' }));
    expect([area(), cover()]).toEqual([null, null]);
    await change(() => fireEvent.mouseUp(document.body, { button: 0, clientX: 980, clientY: 300 }));
    expect(tabs.state).toBe(before);
  });

  /** The place of a pane as the window draws it */
  const placeOf = (id: number) => {
    const { left, top, width, height } = paneArea(tabs.state.layout, id, size);
    return [left, top, width, height];
  };

  test('at an edge it can’t have it’s the pane’s middle; where its pane is already, nothing', async () => {
    draw();
    for (const tab of [0, 0]) await take(0, tab, 'Split right');
    expect(drawnPanes()).toEqual(['c', 'b', 'a']);
    // Three side by side: none above
    const [first] = stored.panes;
    expect(await drag(1, 0, 110, 40)).toEqual({
      area: placeOf(first.id),
      line: undefined,
      cursor: 'grabbing',
    });
    const [left] = placeOf(stored.panes[1].id);
    const before = tabs.state.layout;
    expect(await over(left - 5, 300)).toEqual({ area: null, line: undefined, cursor: 'grabbing' });
    await letGo(left - 5, 300);
    expect(tabs.state.layout).toBe(before);
  });

  test('another sheet with the same monitors ends it', async () => {
    draw();
    await take(0, 2, 'Split right');
    expect((await drag(0, 0, 980, 300)).area).not.toBeNull();
    await change(() => {
      tabs.show({ doc: 'd', sheet: 's2', level: '' }, id => id in NAMES);
      for (const id of ['a', 'b']) {
        tabs.choose(id);
        tabs.pin(id);
      }
    });
    expect([area(), cover()]).toEqual([null, null]);
    const before = tabs.state;
    await letGo(980, 300);
    expect(tabs.state).toBe(before);
  });

  test('no pane is put elsewhere in the page, whichever moves', async () => {
    draw();
    await drag(0, 1, 20, 300);
    await letGo(20, 300);
    await drag(1, 1, 980, 300);
    await letGo(980, 300);
    expect(drawnPanes()).toEqual(['b', 'a', 'c']);
    const put = jest.fn();
    const seen = new MutationObserver(records => {
      for (const { addedNodes, removedNodes } of records)
        for (const node of [...addedNodes, ...removedNodes])
          if (node instanceof HTMLElement && node.dataset.monitorSidebarPane) put(node);
    });
    seen.observe(document.body, { childList: true, subtree: true });
    const were = madePanes();
    await drag(0, 0, 995, 300);
    await letGo(995, 300);
    expect(drawnPanes()).toEqual(['a', 'c', 'b']);
    await drag(2, 0, 5, 300);
    await letGo(5, 300);
    expect(drawnPanes()).toEqual(['b', 'a', 'c']);
    await act(() => Promise.resolve());
    expect([madePanes(), put.mock.calls]).toEqual([were, []]);
    seen.disconnect();
  });

  test('Tab goes on in the pane that is seen next', async () => {
    draw();
    await drag(0, 1, 20, 300);
    await letGo(20, 300);
    expect(drawnPanes()).toEqual(['b', 'ac']);
    expect(madePanes()).toEqual(paneEls().reverse());
    /** Where the browser's own step starts after the press */
    const from = (el: Element, shiftKey = false) => {
      act(() => (el as HTMLElement).focus());
      fireEvent.keyDown(el, { key: 'Tab', shiftKey });
      return document.activeElement as HTMLElement;
    };
    const splitter = screen.getByRole('separator');
    const input = (id: string) => screen.getByLabelText(`Gauge ${id}`);
    // Not at the pane's end: the browser's
    expect(from(input('b'))).toBe(input('b'));
    expect(from(splitter)).toBe(paneEls()[1].firstElementChild);
    expect(from(tabEls(1)[1], true)).toBe(paneEls()[0].lastElementChild);
    // Around at the ends
    expect(from(input('c'))).toBe(paneEls()[0].firstElementChild);
    expect(from(tabEls(0)[0], true)).toBe(paneEls()[1].lastElementChild);
    await waitFor(() => expect(paneEls()[1].lastElementChild?.tagName).not.toBe('SPAN'));
    expect(paneEls().every(el => el.lastElementChild?.tagName !== 'SPAN')).toBe(true);
  });

  test('what is shown is what is done, over random drags', async () => {
    let seed = 7;
    const rnd = (below: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * below);
    };
    const tabsNow = () => [tabs.state.layout, tabs.state.panes];
    const kinds = { area: 0, line: 0, own: 0, no: 0 };
    draw();
    for (let i = 0; i < 200; i++) {
      if (i % 25 === 0) {
        size = { width: [1000, 700, 1400][rnd(3)], height: [600, 900, 330][rnd(3)] };
        cleanup();
        draw();
      }
      if (rnd(6) === 0) await change(() => tabs.setLocked(rnd(2) === 0));
      if (rnd(6) === 0) await change(() => tabs.choose('abcde'[rnd(5)]));
      const { panes } = tabs.state.layout;
      const pane = panes.findIndex(({ id }) => (tabs.state.panes[id]?.pinned.length ?? 0) > 0);
      const from = rnd(3) ? rnd(panes.length) : pane;
      if (!tabEls(from).length) continue;
      const tab = rnd(tabEls(from).length);
      const id = tabEls(from)[tab].dataset.tabId as string;
      const before = tabsNow();
      const own = Number(paneEls()[from].dataset.monitorSidebarPane);
      const were = new Map(panes.map(pane => [pane.id, placeOf(pane.id)]));
      const [x, y] = [rnd(size.width), rnd(4) ? rnd(size.height) : rnd(STRIP)];
      const shown = await drag(from, tab, x, y);
      expect(tabsNow()).toEqual(before);
      await letGo(x, y);
      expect([area(), line(), cover()]).toEqual([null, undefined, null]);
      if (!shown.area && shown.line === undefined) {
        kinds[shown.cursor === 'grabbing' ? 'own' : 'no']++;
        expect(tabsNow()).toEqual(before);
        continue;
      }
      expect(shown.cursor).toBe('grabbing');
      const el = document.querySelector(`[data-tab-id="${id}"]`);
      const now = Number(
        el?.closest<HTMLElement>('[data-monitor-sidebar-pane]')?.dataset.monitorSidebarPane
      );
      if (shown.area) {
        kinds.area++;
        // Another pane is shown as it was: it's larger when the one the tab leaves closes
        const place = (now !== own && were.get(now)) || placeOf(now);
        place.forEach((n, at) => expect(n).toBeCloseTo(shown.area?.[at] as number, 3));
      } else {
        kinds.line++;
        const [left] = were.get(now) as number[];
        const place = Math.round((parseFloat(shown.line as string) - left) / TAB);
        const strip = [...(el?.parentElement?.children ?? [])];
        expect(strip.indexOf(el as Element)).toBe(now === own && place > tab ? place - 1 : place);
      }
    }
    for (const count of Object.values(kinds)) expect(count).toBeGreaterThan(5);
  });
});
