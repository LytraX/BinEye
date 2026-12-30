import { fireEvent } from '@testing-library/react';
import { trackPointer, type PointerSession } from './pointer-session';

const cover = () => document.querySelector<HTMLElement>('[data-drag-cover]');
const move = (clientX: number, buttons = 1) =>
  fireEvent.mouseMove(document.body, { clientX, buttons });

const start = (more: Partial<PointerSession> = {}) => {
  const onEnd = jest.fn(() => cover());
  trackPointer(
    {
      cursor: { from: { clientX: 10, clientY: 0 }, is: 'grabbing' },
      onMove: () => undefined,
      onEnd,
      ...more,
    },
    () => undefined
  );
  return onEnd;
};

it('covers the page with a closed hand from the first move of a drag to its end', () => {
  const onEnd = start();
  expect(cover()).toBeNull();
  // Still a click
  move(13);
  expect(cover()).toBeNull();
  move(20);
  move(30);
  expect(document.querySelectorAll('[data-drag-cover]')).toHaveLength(1);
  expect(cover()?.style.cursor).toBe('grabbing');
  fireEvent.mouseUp(document.body);
  // What asks for the element under the pointer at the end finds the page
  expect(onEnd).toHaveReturnedWith(null);
  expect(cover()).toBeNull();
});

it('asks for the cursor after each move, and lets its host hear the wheel', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const wheel = jest.fn();
  host.addEventListener('wheel', wheel);
  let over = false;
  const from = { clientX: 10, clientY: 0 };
  start({
    cursor: { from, is: () => (over ? 'crosshair' : 'default'), host },
    onMove: e => void (over = e.clientX === 40),
  });
  for (const [x, cursor] of [
    [20, 'default'],
    [40, 'crosshair'],
    [50, 'default'],
  ] as const) {
    move(x);
    expect(cover()?.style.cursor).toBe(cursor);
  }
  fireEvent.wheel(cover() as HTMLElement, { deltaY: 100 });
  expect(wheel).toHaveBeenCalledTimes(1);
  fireEvent.mouseUp(document.body);
  host.remove();
});

it.each([
  ['Escape', () => fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' })],
  ['its window losing the focus', () => fireEvent.blur(window)],
  ['a release that nobody told', () => move(40, 0)],
])('takes the cover away at %s', (_, end) => {
  start({ onEscape: () => true });
  move(20);
  expect(cover()).not.toBeNull();
  end();
  expect(cover()).toBeNull();
});

it('keeps the wheel from zooming the page during a drag', () => {
  start();
  move(20);
  // `fireEvent` answers whether the browser may still act
  expect(fireEvent.wheel(cover() as HTMLElement, { deltaY: 100, ctrlKey: true })).toBe(false);
  fireEvent.mouseUp(document.body);
});

it('follows the button that was pressed', () => {
  const onEnd = start({ button: 1 });
  move(20, 4);
  expect(onEnd).not.toHaveBeenCalled();
  move(20, 1);
  expect(onEnd).toHaveBeenCalledTimes(1);
});
