/** The calculator's monitor sidebar, on the tool's own page */
import '@i18n';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { SidebarTabs } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import {
  computeBitsMapperLayout,
  getBitsMapperCanvasSize,
} from '@ui/controls/bits-mapper/bits-mapper';
import type { CalculatorSheetV2 } from '@shared/format/words';
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';
import {
  applyHistory,
  flushHistory,
  openDocument,
  setActiveSheet,
  useCalculatorStore,
  useDocumentStore,
  useViewStateStore,
} from '@/words/stores';
import { selectionSettled } from '@/words/stores/calculator-store';
import { useHistoryStore } from '@/words/stores/history';
import { createMonitorPinsStore, PINS_KEY, pinsBackend } from '@/words/stores/monitor-pins';
import { setMonitorsSetting } from '@/words/stores/words-settings';
import { Surface } from '@/words/features/surface/surface';

jest.mock('@/words/features/main-toolbar', () => ({ MainToolbar: () => null }));
// It measures the page with Vite's `import.meta`
jest.mock('@/words/features/calculator/export/export-sheet', () => ({
  saveCalculatorSheetExport: jest.fn(),
}));
jest.mock('@features/node-canvas/export/rasterize', () => ({ reducedPngScale: () => null }));

/** What every element measures: jsdom lays nothing out */
let width = 480;
/** Each test's sheets are its own: the pins of a sheet are kept on the device */
let count = 0;
let A = '';
let B = '';
const writeText = jest.fn((_text: string) => Promise.resolve());

const node = (id: string, type: string, more = {}) => ({ id, type, x: 0, y: 0, ...more });
const number = (id: string, int: bigint, intResolution: number, more = {}) =>
  node(id, 'number', { refId: null, int, intResolution, signMap: {}, ...more });
const wire = (from: string, to: string) => ({
  id: `${from}-${to}`,
  from: { node: from, port: 'output' },
  to: { node: to, port: 'input' },
});
const calc = (id: string, nodes: object[], edges: object[] = []) => ({
  ...createCalculatorSheet(id, id),
  nodes,
  edges,
});
const DOCUMENT = () => [
  calc(
    A,
    [
      number('n', 0x12345678n, 32),
      number('wide', 5n, 1024, { name: 'Wide' }),
      node('num', 'monitor', { monitorType: 'number' }),
      node('num2', 'monitor', { monitorType: 'number' }),
      node('bits', 'monitor', { monitorType: 'bits' }),
      node('col', 'monitor', { monitorType: 'color' }),
      node('led', 'monitor', { monitorType: 'led' }),
      node('free', 'monitor', { monitorType: 'number', name: 'Free' }),
    ],
    [wire('n', 'num'), wire('wide', 'num2'), wire('n', 'bits'), wire('n', 'col'), wire('n', 'led')]
  ),
  calc(
    B,
    [number('m', 1n, 8), node('other', 'monitor', { monitorType: 'led' })],
    [wire('m', 'other')]
  ),
];

const load = (sheets: object[] = DOCUMENT(), active = A) =>
  act(() => {
    openDocument({ tool: 'words', version: 2, sheets } as never);
    setActiveSheet(active);
  });
const sheet = (id = A) => useDocumentStore.getState().sheets[id] as CalculatorSheetV2;
const found = (id: string) =>
  sheet().nodes.find(n => n.id === id) as unknown as Record<string, unknown>;
const select = (id: string, add = false) =>
  act(() => useCalculatorStore.getState().select(id, add));
const panel = () => document.querySelector('[data-side-panel="words-monitors"]') as HTMLElement;
const tabs = () => within(panel()).queryAllByRole('tab');
const names = () => tabs().map(tab => tab.textContent);
const shown = () => tabs().find(tab => tab.getAttribute('aria-selected') === 'true')?.textContent;
const view = () => panel().querySelector('[data-words-monitor-view]') as HTMLElement;
const button = (name: RegExp | string) => within(panel()).getByRole('button', { name });
const pin = () => fireEvent.click(panel().querySelector('[data-tab-pin]') as Element);
const lock = () => fireEvent.click(panel().querySelector('[data-monitor-sidebar-lock]') as Element);
const stored = () =>
  (
    JSON.parse(localStorage.getItem(PINS_KEY) ?? '{}') as {
      sheets?: Record<string, { pins: string[] }>;
    }
  ).sheets;
/** The pins' write comes a moment after the change */
const pinsStored = (sheetId: string, pins: string[] | undefined) =>
  waitFor(() => expect(stored()?.[sheetId]?.pins).toEqual(pins));
const undo = () => {
  act(() => flushHistory());
  act(() => void applyHistory('undo'));
};

beforeAll(() => {
  window.PointerEvent ??= MouseEvent as unknown as typeof PointerEvent;
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  window.matchMedia ??= (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  // What isn't hidden is on the screen (a closed select's list is hidden)
  jest.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    const hidden = this.closest('[style*="display: none"]');
    return (hidden ? [] : [{}]) as unknown as DOMRectList;
  });
  for (const [name, get] of [
    ['clientWidth', () => width],
    ['clientHeight', () => 600],
  ] as const)
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get });
  // A canvas that takes every call, so its size is the one it would be drawn at
  jest
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(
      () => new Proxy({}, { get: () => () => ({ addColorStop: () => undefined }) }) as never
    );
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});
afterAll(() => jest.restoreAllMocks());

beforeEach(async () => {
  width = 480;
  writeText.mockClear();
  count += 1;
  A = `a${count}`;
  B = `b${count}`;
  load();
  act(() => setMonitorsSetting('open', true));
  render(
    <MemoryRouter>
      <main>
        <Surface />
      </main>
    </MemoryRouter>
  );
  await waitFor(() => expect(document.getElementById('calc-node-num')).toBeInTheDocument());
});

describe('the tabs', () => {
  it('a selection of exactly one monitor shows it, in one temporary tab', () => {
    expect(panel()).toHaveTextContent('Select a monitor to show it here.');
    select('num');
    expect(names()).toEqual(['Number Monitor']);
    expect(view()).toHaveTextContent('305419896');
    select('led');
    expect(names()).toEqual(['LED Monitor']);
    // Neither a node that is no monitor, nor two monitors
    select('n');
    select('num');
    select('bits', true);
    expect(names()).toEqual(['Number Monitor']);
    act(() => {
      useCalculatorStore.getState().setSelected(['led', 'bits']);
      selectionSettled();
    });
    expect(names()).toEqual(['Number Monitor']);
  });

  it('pins, the lock and closing, the canvas then followed or not', async () => {
    select('num');
    pin();
    select('col');
    expect(names()).toEqual(['Number Monitor', 'Color Monitor']);
    lock();
    await pinsStored(A, ['num', 'col..lock']);
    select('led');
    expect(shown()).toBe('Color Monitor');
    lock();
    select('led');
    expect(shown()).toBe('LED Monitor');
    fireEvent.keyDown(tabs()[2], { key: 'Delete' });
    expect(names()).toEqual(['Number Monitor', 'Color Monitor']);
    expect(found('led')).toBeDefined();
    await pinsStored(A, ['num', 'col']);
  });

  it('tells two tabs of one title by where their values come from', () => {
    select('num');
    pin();
    select('num2');
    expect(names()).toEqual([
      expect.stringMatching(/^Number Monitor.*Number/),
      expect.stringMatching(/^Number Monitor.*Wide/),
    ]);
  });

  it('are each sheet’s own, and there again with the sheet', async () => {
    select('num');
    pin();
    select('led');
    act(() => setActiveSheet(B));
    await waitFor(() => expect(names()).toEqual([]));
    select('other');
    act(() => setActiveSheet(A));
    await waitFor(() => expect(names()).toEqual(['Number Monitor', 'LED Monitor']));
    expect(shown()).toBe('LED Monitor');
  });

  it('come back from the pins with the document, and when the app starts again', async () => {
    const mine = DOCUMENT();
    select('num');
    pin();
    select('bits');
    lock();
    await pinsStored(A, ['num', 'bits..lock']);
    load([calc(`x${A}`, [node('y', 'monitor', { monitorType: 'led' })])], `x${A}`);
    await waitFor(() => expect(names()).toEqual([]));
    // The other document's sheets aren't these: their pins stay
    expect(stored()?.[A]).toBeDefined();
    load(mine);
    await waitFor(() => expect(names()).toEqual(['Number Monitor', 'Bits Monitor']));
    expect(shown()).toBe('Bits Monitor');

    const restarted = new SidebarTabs(pinsBackend(createMonitorPinsStore()));
    restarted.show({ doc: '1', sheet: A, level: '' }, () => false);
    restarted.setLive(id => found(id) !== undefined);
    await waitFor(() =>
      expect(restarted.state.tabs).toMatchObject({
        pinned: ['num', 'bits'],
        active: 'bits',
        locked: true,
      })
    );
  });

  it('stay as they are when an older copy without one of the monitors is only looked at', async () => {
    const mine = DOCUMENT();
    select('num');
    pin();
    select('led');
    pin();
    await pinsStored(A, ['num', 'led']);
    const [first, ...others] = DOCUMENT();
    load([
      { ...first, nodes: first.nodes.filter(n => (n as { id: string }).id !== 'led') },
      ...others,
    ]);
    await waitFor(() => expect(names()).toEqual(['Number Monitor']));
    load(mine);
    await waitFor(() => expect(names()).toEqual(['Number Monitor', 'LED Monitor']));
    expect(stored()?.[A]?.pins).toEqual(['num', 'led']);
  });

  it('a document opened again starts from its pins alone, on its first one', async () => {
    const mine = DOCUMENT();
    select('num');
    pin();
    select('led');
    await pinsStored(A, ['num']);
    load(mine);
    await waitFor(() => expect(names()).toEqual(['Number Monitor']));
    expect(shown()).toBe('Number Monitor');
  });

  it('a deleted monitor’s tab goes, and an undo that brings it back can show it again', async () => {
    select('num');
    pin();
    select('led');
    pin();
    act(() => useCalculatorStore.getState().removeNode('led'));
    expect(names()).toEqual(['Number Monitor']);
    await pinsStored(A, ['num']);
    undo();
    expect(found('led')).toBeDefined();
    select('led');
    expect(names()).toEqual(['Number Monitor', 'LED Monitor']);
  });

  it('a view shown again is where it was scrolled to; a tab closed forgets it', () => {
    select('num2');
    pin();
    fireEvent.scroll(view(), { target: { scrollTop: 300 } });
    select('led');
    expect(view().scrollTop).toBe(0);
    fireEvent.click(tabs()[0]);
    expect(view().scrollTop).toBe(300);

    select('bits');
    fireEvent.scroll(view(), { target: { scrollTop: 200 } });
    select('led');
    select('bits');
    expect(view().scrollTop).toBe(0);
  });

  it('are no edit: no unsaved mark and no undo step', () => {
    act(() => flushHistory());
    act(() => useViewStateStore.setState({ isUnsaved: false }));
    const before = useHistoryStore.getState().undo;
    select('num');
    pin();
    lock();
    act(() => flushHistory());
    expect(useHistoryStore.getState().undo).toBe(before);
    expect(useViewStateStore.getState().isUnsaved).toBe(false);
  });
});

describe('the keys pressed in the sidebar', () => {
  it.each(['Delete', 'Backspace', 'F2', 'Escape', ' '])('%j does nothing to the sheet', key => {
    select('num');
    const box = view();
    act(() => box.focus());
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(box, { key });
    expect(found('num')).toBeDefined();
    expect(useCalculatorStore.getState().selected).toEqual(['num']);
    expect(document.querySelector('input[placeholder="Number Monitor"]')).toBeNull();
  });

  it('Alt+R turns no dot', () => {
    load(
      [
        calc(`r${A}`, [
          node('dot', 'reroute', { angleIn: 180, angleOut: 0 }),
          node('m', 'monitor', { monitorType: 'led' }),
        ]),
      ],
      `r${A}`
    );
    select('m');
    act(() => useCalculatorStore.getState().setSelected(['dot']));
    fireEvent.keyDown(tabs()[0], { key: 'r', code: 'KeyR', altKey: true });
    expect(sheet(`r${A}`).nodes[0]).toMatchObject({ angleIn: 180, angleOut: 0 });
  });

  it('nor after a press there that left the focus on nothing; one on the canvas gives them back', () => {
    select('num');
    fireEvent.pointerDown(view());
    fireEvent.pointerUp(view());
    fireEvent.keyDown(document.body, { key: 'Delete' });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(found('num')).toBeDefined();
    expect(useCalculatorStore.getState().selected).toEqual(['num']);
    const node = document.getElementById('calc-node-num') as Element;
    fireEvent.pointerDown(node);
    fireEvent.mouseDown(node);
    fireEvent.pointerUp(node);
    fireEvent.mouseUp(node);
    fireEvent.keyDown(document.body, { key: 'Delete' });
    expect(found('num')).toBeUndefined();
  });
});

describe('the views', () => {
  it.each([
    [280, '256px'],
    [900, '876px'],
  ])('a Number uses the panel’s %d px for its rows', (px, row) => {
    width = px;
    select('num2');
    const rows = [...view().querySelectorAll<HTMLElement>('[style*="width"]')].map(
      el => el.style.width
    );
    expect(rows).toContain(row);
    expect(panel()).toHaveTextContent('1024 bits');
  });

  it.each([
    [280, 8],
    [480, 16],
    [900, 32],
  ])('at %d px the Bits grid has %d bits a row', (px, aRow) => {
    width = px;
    select('bits');
    const canvas = within(view()).getByRole('img');
    const layout = computeBitsMapperLayout(32, px, true);
    expect(layout.bitsPerRow).toBe(aRow);
    expect(canvas.style.width).toBe(`${getBitsMapperCanvasSize(layout).width}px`);
    expect(panel()).toHaveTextContent('32 bits');
  });

  it.each([280, 900])('at %d px a Color has its four values, a LED its light and colour', px => {
    width = px;
    select('col');
    for (const value of ['120', '86', '52', '18']) expect(view()).toHaveTextContent(value);
    select('led');
    expect(view()).toHaveTextContent('305419896');
    expect(within(view()).getByRole('combobox')).toHaveTextContent('Green');
  });

  it('without a wire it asks for one, and without a value it says what the node says', () => {
    select('free');
    expect(panel()).toHaveTextContent('Connect an input.');
    act(() => useCalculatorStore.getState().connectNodes('n', 'output', 'free', 'input'));
    expect(view()).toHaveTextContent('305419896');
  });
});

describe('the bar', () => {
  /** One step for the change, and an undo that takes it back */
  const isOneStep = (value: () => unknown, was: unknown, now: unknown) => {
    expect(value()).toEqual(now);
    undo();
    expect(value()).toEqual(was);
  };

  it('copies what the node’s Copy All Values does', () => {
    select('num');
    fireEvent.click(button('Copy'));
    expect(writeText.mock.calls[0][0]).toContain('305419896');
    expect(writeText.mock.calls[0][0]).toContain('12345678');
  });

  it('only a Number has formats: one picked there is the node’s, in one step', () => {
    select('led');
    expect(within(panel()).queryByRole('button', { name: 'Formats' })).toBeNull();
    select('num');
    const was = found('num').converters;
    fireEvent.click(button('Formats'));
    fireEvent.click(screen.getByRole('button', { name: 'A36' }));
    expect(view()).toHaveTextContent(/base 36/i);
    expect(document.getElementById('calc-node-num')).toHaveTextContent(/base 36/i);
    isOneStep(() => found('num').converters, was, ['A2', 'A8', 'A16', 'A36']);
  });

  it('the sign changed in the tab is the node’s, in one step', () => {
    select('num');
    fireEvent.click(
      within(view()).getByText('SIGNED', { exact: false, selector: '*:not(:has(*))' })
    );
    expect(document.getElementById('calc-node-num')).toHaveTextContent(/unsigned/i);
    undo();
    expect(document.getElementById('calc-node-num')).not.toHaveTextContent(/unsigned/i);
  });

  it('the LED’s colour changed in the tab is the node’s, in one step', async () => {
    select('led');
    fireEvent.mouseDown(within(view()).getByRole('combobox'));
    fireEvent.click(within(view()).getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: 'Red' }));
    isOneStep(() => found('led').ledColor, undefined, 'red');
  });
});
