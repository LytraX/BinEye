import { useRef, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRowDrag } from './use-row-drag';
import { placeOf, slides, useRowMove, type RowBox } from './use-row-move';

const HEIGHTS: Record<string, number> = { a: 24, b: 60, c: 24, d: 24 };
const GAP = 2;

/** Rows under each other, as a list lays them out */
function layOut(ids: string[]): RowBox[] {
  let top = 0;
  return ids.map(id => {
    const box = { top, height: HEIGHTS[id] };
    top += box.height + GAP;
    return box;
  });
}

const moved = jest.fn();
let change: (ids: string[]) => void;

function List({ line = false }) {
  const list = useRef<HTMLDivElement>(null);
  const [ids, setIds] = useState(['a', 'b', 'c', 'd']);
  change = setIds;
  const move = useRowMove(list, 'data-row', ids, (row, index) => {
    moved(row, index);
    const others = ids.filter(id => id !== row);
    setIds([...others.slice(0, index), row, ...others.slice(index)]);
  });
  const drag = useRowDrag(
    list,
    'data-row',
    ids,
    (_, rows) => ({ target: 0, edge: rows[rows.length - 1].rect.bottom }),
    moved
  );
  return (
    <div ref={list} data-testid="list">
      {ids.map(id => (
        <div key={id} data-row={id} onMouseDown={e => (line ? drag.start : move)(id, e)} />
      ))}
      {drag.state?.lineY != null && <i data-testid="line" style={{ top: drag.state.lineY }} />}
    </div>
  );
}

const rowEls = () => [...document.querySelectorAll<HTMLElement>('[data-row]')];
const order = () => rowEls().map(el => el.dataset.row);
const places = () => rowEls().map(el => el.style.transform);
const cover = () => document.querySelector<HTMLElement>('[data-drag-cover]');
const press = (id: string, clientY: number) => {
  const row = rowEls().find(el => el.dataset.row === id);
  if (row) fireEvent.mouseDown(row, { button: 0, clientX: 5, clientY });
};
const to = (clientY: number) => fireEvent.mouseMove(window, { buttons: 1, clientX: 5, clientY });
const release = (clientY: number) => fireEvent.mouseUp(window, { clientX: 5, clientY });

/** What the rows' animations wait for, while a test holds them */
let rest: Promise<void> | null = null;

beforeEach(() => {
  moved.mockClear();
  rest = null;
  const height = 144;
  jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height);
  jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
  jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(height);
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const { row } = this.dataset;
    if (!row) return new DOMRect(0, 0, 100, height);
    const box = layOut(order().map(String))[order().indexOf(row)];
    return new DOMRect(0, box.top, 100, box.height);
  });
  HTMLElement.prototype.getAnimations = () =>
    rest ? [{ finished: rest } as unknown as Animation] : [];
});
afterEach(() => {
  jest.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations');
});

test('a row takes the place of a neighbour once its edge is past that one’s middle', () => {
  const boxes = layOut(['a', 'b', 'c', 'd']);
  // The short row's lower edge, from 24: the tall one's middle is at 56
  expect([0, 32, 33, 80].map(top => placeOf(boxes, 0, top))).toEqual([0, 0, 1, 2]);
  // The tall row's: over a short one and back it changes at one point, not at two
  expect([26, 40, 41, 40, 26].map(top => placeOf(boxes, 1, top))).toEqual([1, 1, 2, 1, 1]);
  expect([13, 12, 11].map(top => placeOf(boxes, 1, top))).toEqual([1, 1, 0]);
});

test.each([
  [0, 3],
  [3, 0],
  [1, 2],
  [2, 1],
  [2, 2],
])('row %i held at place %i: every row lies where the new order puts it', (from, place) => {
  const ids = ['a', 'b', 'c', 'd'];
  const boxes = layOut(ids);
  const at = slides(boxes, from, place).map((by, i) => boxes[i].top + by);
  const others = ids.filter((_, i) => i !== from);
  const next = [...others.slice(0, place), ids[from], ...others.slice(place)];
  const want = layOut(next);
  expect(at).toEqual(ids.map(id => want[next.indexOf(id)].top));
});

test('the rows move while it is dragged, and the list changes once it has settled', async () => {
  let settle: (() => void) | undefined;
  const settled = new Promise<void>(resolve => {
    settle = resolve;
  });
  rest = settled;
  render(<List />);
  press('a', 10);
  expect(cover()?.style.cursor).toBe('grabbing');
  to(50);
  expect(places()).toEqual(['translateY(40px)', 'translateY(-26px)', '', '']);
  expect(order()).toEqual(['a', 'b', 'c', 'd']);
  release(50);
  expect(places()).toEqual(['translateY(62px)', 'translateY(-26px)', '', '']);
  expect(moved).not.toHaveBeenCalled();
  await act(() => {
    settle?.();
    return settled;
  });
  expect(moved.mock.calls).toEqual([['a', 1]]);
  expect(order()).toEqual(['b', 'a', 'c', 'd']);
  expect(places()).toEqual(['', '', '', '']);
  expect(cover()).toBeNull();
});

test.each([
  ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
  ['the window losing the focus', () => fireEvent.blur(window)],
  ['a release outside', () => fireEvent.mouseUp(window, { clientX: -5, clientY: 50 })],
  ['a change of the rows', () => act(() => change(['a', 'c', 'b', 'd']))],
])('%s gives it up', (_, end) => {
  render(<List />);
  press('a', 10);
  to(50);
  end();
  expect(moved).not.toHaveBeenCalled();
  expect(places()).toEqual(['', '', '', '']);
  expect(cover()).toBeNull();
  release(50);
  expect(moved).not.toHaveBeenCalled();
});

test('a line under the last row lies in the list', () => {
  render(<List line />);
  press('a', 10);
  jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(138);
  to(100);
  expect(screen.getByTestId('line').style.top).toBe('136px');
  act(() => change(['a']));
  expect(screen.queryByTestId('line')).toBeNull();
  expect(cover()).toBeNull();
});
