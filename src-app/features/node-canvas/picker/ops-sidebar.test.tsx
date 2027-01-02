/**
 * The operations sidebar with a made-up tool: it lists, finds, folds, pins and adds whatever entries
 * it's given, through its props alone, and draws the tool's own parts in their slots.
 */
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import { anchorText } from '@ui/controls/hint-tooltip/hint-test-utils';
import { OpsSidebar, type OpsSidebarProps } from './ops-sidebar';
import type { SidebarEntry } from './ops-sidebar-parts';
import { defaultOpsSidebarSettings, type OpsSidebarSettings } from './ops-sidebar-settings';

// The app's texts loaded, for the buttons' names
void i18n;

const canvas = document.createElement('div');

jest.mock('../engine/engine-context', () => ({
  useNodeCanvasEngine: () => ({
    getContainer: () => canvas,
    screenToWorld: (x: number, y: number) => ({ x: x - 100, y: y - 50 }),
  }),
}));

// What jsdom lacks and the panel's scrollbar uses
beforeAll(() => {
  const nothing = () => undefined;
  window.matchMedia ??= ((media: string) => ({
    matches: false,
    media,
    addEventListener: nothing,
    removeEventListener: nothing,
  })) as unknown as typeof window.matchMedia;
  window.ResizeObserver ??= class {
    observe = nothing;
    unobserve = nothing;
    disconnect = nothing;
  } as unknown as typeof ResizeObserver;
});

interface Dish extends SidebarEntry {
  price?: number;
}

const dish = (key: string, group: string, more: Partial<Dish> = {}): Dish => ({
  key,
  title: key[0].toUpperCase() + key.slice(1),
  aliases: [],
  description: '',
  group,
  color: 'red',
  ...more,
});

const DISHES: Dish[] = [
  dish('soup', 'starters', { aliases: ['broth'] }),
  dish('salad', 'starters'),
  dish('fries', 'mains', { note: 'With salt', price: 3 }),
  dish('pie', 'mains', { dividerBefore: true, price: 5 }),
];
const GROUPS = [
  { key: 'starters', name: 'Starters' },
  { key: 'mains', name: 'Mains' },
  { key: 'desserts', name: 'Desserts' },
];

let settings: OpsSidebarSettings;
const onAdd = jest.fn();
const onDrop = jest.fn();

function Menu({
  start = {},
  ...more
}: { start?: Partial<OpsSidebarSettings> } & Partial<OpsSidebarProps<Dish>>) {
  const [kept, keep] = useState({ ...defaultOpsSidebarSettings(), ...start });
  settings = kept;
  return (
    <OpsSidebar
      entries={DISHES}
      groups={GROUPS}
      settings={kept}
      onSetting={(key, value) => keep(s => ({ ...s, [key]: value }))}
      searchAsk={0}
      onAdd={onAdd}
      onDrop={onDrop}
      {...more}
    />
  );
}

beforeEach(() => {
  onAdd.mockClear();
  onDrop.mockClear();
});

const row = (key: string) => document.querySelector(`[data-picker-entry="${key}"]`) as HTMLElement;
/** The panel as listed: each group's key and its entries' */
const listed = () =>
  [...document.querySelectorAll<HTMLElement>('[data-picker-group]')].map(g => [
    g.dataset.pickerGroup,
    [...g.querySelectorAll<HTMLElement>('[data-picker-entry]')].map(e => e.dataset.pickerEntry),
  ]);
const search = () => screen.getByRole('textbox', { name: 'Search operations' });
const type = (value: string) => fireEvent.change(search(), { target: { value } });

it('lists the groups that have entries, in their order, and takes no room while closed', () => {
  const { unmount } = render(<Menu />);
  expect(listed()).toEqual([
    ['starters', ['soup', 'salad']],
    ['mains', ['fries', 'pie']],
  ]);
  expect(document.querySelectorAll('[role="presentation"]')).toHaveLength(1);
  expect(screen.getByText('With salt')).toBeTruthy();
  expect(document.querySelector('aside')).not.toBeNull();
  unmount();
  render(<Menu start={{ open: false }} />);
  expect(document.querySelector('aside')).toBeNull();
});

it('adds the entry pressed and let go, and the focused one by Enter and Space', () => {
  render(<Menu />);
  fireEvent.mouseDown(row('salad'), { button: 0, buttons: 1 });
  fireEvent.mouseUp(window);
  expect(onAdd).toHaveBeenLastCalledWith(DISHES[1], row('salad'));
  fireEvent.keyDown(row('pie'), { key: 'Enter' });
  fireEvent.keyDown(row('fries'), { key: ' ' });
  // Held, a key adds one
  fireEvent.keyDown(row('fries'), { key: ' ', repeat: true });
  fireEvent.keyDown(row('fries'), { key: 'Enter', repeat: true });
  expect(onAdd.mock.calls.map(([entry]) => entry.key)).toEqual(['salad', 'pie', 'fries']);
  expect(onDrop).not.toHaveBeenCalled();
});

it('drags an entry to the canvas, and nowhere else', () => {
  render(<Menu />);
  let over: Element = canvas;
  document.elementFromPoint = () => over;
  const drag = () => {
    fireEvent.mouseDown(row('pie'), { button: 0, buttons: 1, clientX: 10, clientY: 10 });
    fireEvent.mouseMove(window, { buttons: 1, clientX: 300, clientY: 200 });
    fireEvent.mouseUp(window, { clientX: 300, clientY: 200 });
  };
  drag();
  expect(onDrop).toHaveBeenCalledTimes(1);
  expect(onDrop).toHaveBeenCalledWith(DISHES[3], {
    world: { x: 200, y: 150 },
    client: { x: 300, y: 200 },
  });
  over = document.body;
  drag();
  expect(onDrop).toHaveBeenCalledTimes(1);
  expect(onAdd).not.toHaveBeenCalled();
});

it('gives a dragged entry up with Escape, and the sheet hears nothing of the key', () => {
  render(<Menu />);
  document.elementFromPoint = () => canvas;
  const heard = jest.fn();
  window.addEventListener('keydown', heard);
  fireEvent.mouseDown(row('pie'), { button: 0, buttons: 1, clientX: 10, clientY: 10 });
  fireEvent.mouseMove(window, { buttons: 1, clientX: 300, clientY: 200 });
  const cover = () => document.querySelector<HTMLElement>('[data-drag-cover]');
  expect(cover()?.style.cursor).toBe('grabbing');
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(cover()).toBeNull();
  fireEvent.mouseUp(window, { clientX: 300, clientY: 200 });
  expect(onDrop).not.toHaveBeenCalled();
  expect(onAdd).not.toHaveBeenCalled();
  expect(heard).not.toHaveBeenCalled();
  window.removeEventListener('keydown', heard);
});

it('finds by name and by alias, without the thin lines; Enter adds the first; Escape clears', () => {
  render(<Menu start={{ folded: ['starters'] }} />);
  expect(listed()[0]).toEqual(['starters', []]);
  type('broth');
  expect(listed()).toEqual([['starters', ['soup']]]);
  fireEvent.keyDown(search(), { key: 'Enter' });
  expect(onAdd).toHaveBeenLastCalledWith(DISHES[0], row('soup'));
  type('pie');
  expect(listed()).toEqual([['mains', ['pie']]]);
  expect(document.querySelector('[role="presentation"]')).toBeNull();
  type('nothing like it');
  expect(listed()).toEqual([]);
  fireEvent.keyDown(search(), { key: 'Escape' });
  expect(listed()).toEqual([
    ['starters', []],
    ['mains', ['fries', 'pie']],
  ]);
});

it('folds a group by its title, and pins by the pin or P, the pinned ones on top', () => {
  render(<Menu />);
  fireEvent.click(screen.getByRole('button', { name: 'Mains' }));
  expect(settings.folded).toEqual(['mains']);
  fireEvent.click(document.querySelector('[data-picker-pin="salad"]') as HTMLElement);
  expect(settings.pinned).toEqual(['salad']);
  expect(listed()).toEqual([
    ['pinned', ['salad']],
    ['starters', ['soup', 'salad']],
    ['mains', []],
  ]);
  fireEvent.keyDown(row('soup'), { key: 'p' });
  expect(settings.pinned).toEqual(['salad', 'soup']);
  fireEvent.keyDown(row('salad'), { key: 'P' });
  expect(settings.pinned).toEqual(['soup']);
  expect(onAdd).not.toHaveBeenCalled();
});

it('moves through the titles and the rows by Up and Down, and back to the search box', () => {
  render(<Menu />);
  const key = (name: string) => fireEvent.keyDown(document.activeElement as Element, { key: name });
  search().focus();
  key('ArrowDown');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Starters' }));
  key('ArrowDown');
  expect(document.activeElement).toBe(row('soup'));
  key('ArrowUp');
  key('ArrowUp');
  expect(document.activeElement).toBe(search());
});

it('focuses the search box at each ask of the toolbar', () => {
  const { rerender } = render(<Menu />);
  expect(document.activeElement).not.toBe(search());
  rerender(<Menu searchAsk={1} />);
  expect(document.activeElement).toBe(search());
});

it('draws the tool’s parts in their slots', () => {
  render(
    <Menu
      slots={{
        mark: e => e.key === 'soup' && <i data-mark />,
        trail: e => e.price && <b>{e.price} coins</b>,
        end: e => (e.key === 'salad' ? <button type="button">More</button> : undefined),
        rowProps: e =>
          e.key === 'pie'
            ? { ownHint: true, onKeyDown: ev => ev.key === 'Enter' && ev.preventDefault() }
            : undefined,
        groupTools: group => group === 'mains' && <button type="button">Cook</button>,
        before: (e, group) => e === group.entries[1] && <hr />,
      }}
    />
  );
  expect(row('soup').querySelector('[data-mark]')).not.toBeNull();
  expect(row('fries').textContent).toContain('3 coins');
  expect(row('salad').querySelector('b')).toBeNull();
  expect(anchorText(row('pie'))).toBeUndefined();
  expect(anchorText(row('fries'), false)).toContain('With salt');
  // The pin is named only where there is one
  expect(anchorText(row('fries'))).toContain('the pin on the right');
  expect(anchorText(row('salad'))).not.toContain('the pin on the right');
  // A key the tool's handler takes isn't the sidebar's
  fireEvent.keyDown(row('pie'), { key: 'Enter' });
  expect(onAdd).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Cook' })).toBeTruthy();
  expect(document.querySelectorAll('hr')).toHaveLength(2);
});
