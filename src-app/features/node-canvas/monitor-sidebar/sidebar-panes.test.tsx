/**
 * The panes of a sidebar's window with a small tool of its own: the menus that split, move and close,
 * the splitter, which pane is in use, and where the focus goes with a tab or a pane
 */
import '@i18n';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ContextMenu } from '@ui/menu';
import { MonitorViewBox } from './monitor-view-box';
import type { PaneLayout } from './panes';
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

const paneEls = () => [...document.querySelectorAll<HTMLElement>('[data-monitor-sidebar-pane]')];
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
