/** The monitor sidebar with a small tool of its own: what it does for any tool on the node canvas */
import '@i18n';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ContextMenu } from '@ui/menu';
import { noDragSelect } from '@ui/no-drag-select';
import { MonitorSidebarPanel } from './monitor-sidebar';
import { defaultMonitorSidebarSettings } from './monitor-sidebar-settings';
import { MonitorSidebarToggle } from './monitor-sidebar-toggle';
import { MonitorViewBox } from './monitor-view-box';
import { SidebarTabs, type PinsBackend } from './sidebar-store';
import { editorTab } from './tab-model';

/** The tool's monitors: a gauge shows its number */
interface Gauge {
  title: string;
  value: number;
  from?: string;
}

const COLORS = { background: '#101010', text: '#eeeeee', title: '#ffffff' };
const SHEET = { doc: 'd', sheet: 's1', level: '' };

let gauges: Record<string, Gauge>;
let stored: Map<string, readonly string[]>;
let tabs: SidebarTabs;
let drawn: string[];
const onReveal = jest.fn();

const device: PinsBackend = {
  scope: () => 'here',
  read: (scope, sheet) => Promise.resolve(stored.get(`${scope} ${sheet}`) ?? null),
  write: (scope, sheet, pins) => {
    stored.set(`${scope} ${sheet}`, [...pins]);
    return Promise.resolve();
  },
};

const live = (id: string) => id in gauges;
function openPinned(id: string) {
  tabs.choose(id);
  tabs.pin(id);
}
const flush = () => act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
const change = (what: () => unknown) =>
  act(async () => {
    await what();
  });

function GaugeView({ id, width }: { id: string; width: number }) {
  drawn.push(id);
  return (
    <div>
      <div data-monitor-tools="" />
      <output aria-label="Gauge">{`${gauges[id].value} in ${width}`}</output>
    </div>
  );
}

function Tool({ menuItem = false }: { menuItem?: boolean }) {
  const [open, setOpen] = useState(true);
  const [focusAsk, setFocusAsk] = useState(0);
  return (
    <>
      <MonitorSidebarToggle
        open={open}
        onOpenChange={setOpen}
        onFocusAsk={() => setFocusAsk(n => n + 1)}
      />
      <MonitorSidebarPanel
        tabs={tabs}
        place="panel"
        settings={{ ...defaultMonitorSidebarSettings(), open }}
        onWidthChange={() => undefined}
        beside={0}
        focusAsk={focusAsk}
        dataName="gauges"
        colors={COLORS}
        empty="Select a gauge."
        onReveal={onReveal}
        tabOf={id => ({ title: gauges[id]?.title ?? '' })}
        sourceOf={id => (gauges[id]?.from ? { node: gauges[id].from, output: 'Out' } : null)}
        view={id =>
          id in gauges && (
            <MonitorViewBox id={id} kind="gauge" wired={!!gauges[id].from}>
              {box => <GaugeView id={id} width={box.width} />}
            </MonitorViewBox>
          )
        }
        menuItems={
          menuItem
            ? (id, close) => <ContextMenu.Item label={`Tune ${id}`} onAction={close} />
            : undefined
        }
      />
    </>
  );
}

const tab = (name: RegExp | string) => screen.getByRole('tab', { name });
const tabNames = () => screen.queryAllByRole('tab').map(el => el.textContent);
const gauge = () => screen.queryByLabelText('Gauge')?.textContent;
const pinsOf = (sheet: string) => stored.get(`here ${sheet}`);

beforeAll(() => {
  window.ResizeObserver = class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  for (const [name, size] of [
    ['clientWidth', 480],
    ['clientHeight', 600],
  ] as const)
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => size });
});

beforeEach(async () => {
  gauges = {
    a: { title: 'Speed', value: 10, from: 'Motor' },
    b: { title: 'Speed', value: 20, from: 'Wheel' },
    c: { title: 'Heat', value: 30 },
  };
  stored = new Map();
  drawn = [];
  onReveal.mockClear();
  tabs = new SidebarTabs(device);
  tabs.show(SHEET, live);
  await flush();
});
afterEach(cleanup);

test('the tool’s words without a tab, and no lock', () => {
  render(<Tool />);
  expect(screen.getByText('Select a gauge.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Lock this view' })).toBeNull();
});

test('only the active tab’s view is drawn, with its box', async () => {
  openPinned('a');
  tabs.choose('b');
  render(<Tool />);
  expect(gauge()).toBe('20 in 480');
  expect(new Set(drawn)).toEqual(new Set(['b']));
  await change(() => fireEvent.click(tab(/Motor/)));
  expect(gauge()).toBe('10 in 480');
});

test('tabs of one title say where their input comes from', async () => {
  openPinned('a');
  tabs.choose('b');
  render(<Tool />);
  expect(tabNames()).toEqual([expect.stringContaining('Motor'), expect.stringContaining('Wheel')]);
  await change(() => tabs.choose('c'));
  expect(tabNames()[0]).not.toContain('Motor');
});

test('a monitor with nothing wired in says so', () => {
  tabs.choose('c');
  render(<Tool />);
  expect(screen.getByText('Connect an input.')).toBeTruthy();
  expect(gauge()).toBeUndefined();
});

test('the lock keeps the view, and is stored with its pin', async () => {
  tabs.choose('a');
  render(<Tool />);
  const lock = screen.getByRole('button', { name: 'Lock this view' });
  await change(() => fireEvent.click(lock));
  await change(() => tabs.follow('b'));
  expect(gauge()).toBe('10 in 480');
  expect(lock.getAttribute('aria-pressed')).toBe('true');
  await flush();
  expect(pinsOf('s1')).toEqual(['a..lock']);
  await change(() => fireEvent.click(lock));
  await change(() => tabs.follow('b'));
  expect(gauge()).toBe('20 in 480');
});

test('the tab menu pins, closes, reveals, and ends with the tool’s own items', async () => {
  tabs.choose('a');
  render(<Tool menuItem />);
  const menu = async () => {
    await change(() => fireEvent.contextMenu(screen.getAllByRole('tab')[0]));
    return within(await screen.findByRole('menu'));
  };
  await change(async () => fireEvent.click((await menu()).getByText('Pin tab')));
  await flush();
  expect(pinsOf('s1')).toEqual(['a']);

  await change(async () => fireEvent.click((await menu()).getByText('Reveal monitor on canvas')));
  expect(onReveal).toHaveBeenCalledWith('a');

  await change(async () => fireEvent.click((await menu()).getByText('Tune a')));
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

  await change(async () => fireEvent.click((await menu()).getByText('Close tab')));
  await flush();
  expect(tabNames()).toEqual([]);
  expect(pinsOf('s1')).toEqual([]);
});

test('the tab that edits a node has nothing to pin, and a selection leaves it', async () => {
  const editor = editorTab('n');
  gauges[editor] = { title: 'Input', value: 40, from: 'Keys' };
  tabs.choose(editor);
  render(<Tool />);
  await change(() => tabs.follow('a'));
  expect(tabNames()).toEqual([expect.stringContaining('Input'), expect.stringContaining('Speed')]);
  const strip = tab(/Input/).closest('[data-tab-id]') as HTMLElement;
  expect(strip.querySelector('[data-tab-pin], [data-tab-unpin]')).toBeNull();
  expect(strip.querySelector('[data-tab-close]')).toBeTruthy();

  await change(() => fireEvent.contextMenu(tab(/Input/)));
  const items = within(await screen.findByRole('menu')).getAllByRole('menuitem');
  expect(items.map(item => item.textContent)).toEqual(['Close tab', 'Reveal on canvas']);
});

test('Delete on a tab closes it', async () => {
  openPinned('a');
  tabs.choose('b');
  render(<Tool />);
  await change(() => fireEvent.keyDown(tab(/Wheel/), { key: 'Delete' }));
  expect(tabNames()).toHaveLength(1);
  expect(gauge()).toBe('10 in 480');
});

test('a monitor deleted takes its tab, and each sheet has its own tabs', async () => {
  openPinned('a');
  tabs.choose('b');
  render(<Tool />);
  delete gauges.b;
  await change(() => tabs.setLive(live));
  expect(tabNames()).toHaveLength(1);

  await change(() => tabs.show({ ...SHEET, sheet: 's2' }, live));
  expect(tabNames()).toEqual([]);
  await change(() => tabs.show(SHEET, live));
  expect(tabNames()).toHaveLength(1);
});

test('after a restart the stored pins are back, those of missing monitors dropped', async () => {
  stored.set('here s1', ['a', 'gone', 'b..lock']);
  tabs = new SidebarTabs(device);
  tabs.show(SHEET, live);
  render(<Tool />);
  await flush();
  expect(tabNames()).toHaveLength(2);
  expect(gauge()).toBe('20 in 480');
  expect(tabs.state.tabs.locked).toBe(true);
});

test('the toggle closes the panel, and opened from the keys gives the active tab the focus', async () => {
  tabs.choose('a');
  render(<Tool />);
  await change(() =>
    fireEvent.click(screen.getByRole('button', { name: 'Close the monitor sidebar' }))
  );
  expect(gauge()).toBeUndefined();
  const toggle = screen.getByRole('button', { name: 'Open the monitor sidebar' });
  await change(() => toggle.focus());
  await change(() => fireEvent.click(toggle, { detail: 0 }));
  await waitFor(() => expect(document.activeElement).toBe(tab(/Speed/)));
});

test('a drag selects within a value of a view alone, as on the sheet', async () => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  const stop = noDragSelect();
  try {
    render(<Tool />);
    await change(() => openPinned('a'));
    const value = screen.getByLabelText('Gauge');
    fireEvent.mouseDown(value);
    const select = new Event('selectstart', { bubbles: true, cancelable: true });
    expect(value.dispatchEvent(select)).toBe(false);
  } finally {
    stop();
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
  }
});
