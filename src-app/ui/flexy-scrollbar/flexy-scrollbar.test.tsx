/**
 * The scrollbar follows the content's overflow when only its children change (an item added, the
 * box's size kept), and the bar shown while scrolling hides after a scroll that changes the
 * overflow. Its parent stays marked as its container (its place, and the hover that shows it)
 * through the parent's own renders.
 */
import { useRef, useState } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { FlexyScrollbar } from './flexy-scrollbar';

let mockOnMac = false;
jest.mock('@ui/menu/utils', () => ({
  ...jest.requireActual<object>('@ui/menu/utils'),
  get shownOnMac() {
    return mockOnMac;
  },
}));

const observed: Element[] = [];
let resized: () => void = () => undefined;

beforeAll(() => {
  window.ResizeObserver = class {
    constructor(callback: () => void) {
      resized = callback;
    }
    observe = (el: Element) => observed.push(el);
    unobserve = () => undefined;
    disconnect = () => observed.splice(0);
  } as unknown as typeof ResizeObserver;
});

/** The box is 100 px wide; its content as wide as 60 px an item */
function measure(box: HTMLElement) {
  Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => 100 });
  Object.defineProperty(box, 'scrollWidth', {
    configurable: true,
    get: () => Math.max(100, box.children.length * 60),
  });
}

let addItem: () => void = () => undefined;

function Strip() {
  const ref = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState(['a']);
  addItem = () => setItems(list => [...list, String.fromCharCode(97 + list.length)]);
  return (
    <div className={`strip-${items.length}`} data-testid="parent">
      <div
        ref={el => {
          ref.current = el;
          if (el) measure(el);
        }}
        data-testid="box"
      >
        {items.map(i => (
          <span key={i}>{i}</span>
        ))}
      </div>
      <FlexyScrollbar contentRef={ref} orientation="horizontal" visibleWhileScrolling overlay />
    </div>
  );
}

const track = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-flexy-scrollbar]');

afterEach(() => jest.useRealTimers());

it('overflows when an item is added while the box keeps its size, and the wheel scrolls it', async () => {
  const { container, getByTestId } = render(<Strip />);
  expect(track(container)).not.toHaveAttribute('data-overflow');
  // A second item: 120 px of content in the 100 px box, no resize of the box
  await act(async () => {
    addItem();
    await Promise.resolve();
  });
  expect(track(container)).toHaveAttribute('data-overflow');
  // The new item is observed too: a size change of it alone is followed
  expect(observed).toContain(getByTestId('box').lastElementChild);
  const box = getByTestId('box');
  fireEvent.wheel(box, { deltaY: 30 });
  expect(box.scrollLeft).toBe(30);
});

it('hides the bar after a scroll that changes the overflow', async () => {
  jest.useFakeTimers();
  const { container, getByTestId } = render(<Strip />);
  const box = getByTestId('box');
  await act(async () => {
    addItem();
    await Promise.resolve();
  });
  // A scroll while the overflow changes (the box's content shrinks back to fit)
  act(() => {
    fireEvent.scroll(box);
  });
  expect(track(container)).toHaveAttribute('data-scrolling');
  Object.defineProperty(box, 'scrollWidth', { configurable: true, get: () => 100 });
  act(() => resized());
  expect(track(container)).not.toHaveAttribute('data-overflow');
  act(() => {
    jest.advanceTimersByTime(1000);
  });
  expect(track(container)).not.toHaveAttribute('data-scrolling');
});

it('keeps its parent marked as its container when the parent renders a new class', async () => {
  const { getByTestId } = render(<Strip />);
  expect(getByTestId('parent')).toHaveAttribute('data-flexy-scroll-container');
  await act(async () => {
    addItem();
    await Promise.resolve();
  });
  expect(getByTestId('parent')).toHaveClass('strip-2');
  expect(getByTestId('parent')).toHaveAttribute('data-flexy-scroll-container');
});

it('a press on the track keeps the focus where it is', () => {
  const { container } = render(<Strip />);
  const bar = track(container) as HTMLElement;
  // fireEvent answers false when the event's default was prevented (no focus moves, no selection)
  expect(fireEvent.mouseDown(bar)).toBe(false);
});

it('the wheel over the track scrolls the box, Ctrl+wheel goes on to what zooms', () => {
  const { container, getByTestId } = render(<Strip />);
  const bar = track(container) as HTMLElement;
  const outer = jest.fn();
  getByTestId('parent').addEventListener('wheel', outer);
  expect(fireEvent.wheel(bar, { deltaY: 40 })).toBe(false);
  expect(outer).not.toHaveBeenCalled();
  // A pinch arrives as Ctrl+wheel: not taken, not stopped
  expect(fireEvent.wheel(bar, { deltaY: 40, ctrlKey: true })).toBe(true);
  expect(outer).toHaveBeenCalledTimes(1);
});

it.each([true, false])(
  'Cmd and the wheel over the track goes on to what zooms on a Mac: %s',
  mac => {
    mockOnMac = mac;
    const { container } = render(<Strip />);
    const bar = track(container) as HTMLElement;
    expect(fireEvent.wheel(bar, { deltaY: 40, metaKey: true })).toBe(mac);
  }
);

it.each([
  ['the thumb', 10, 60],
  ['the track beside it', 90, 40],
])('scrolls on while the button is down after a press on %s', async (_, from, to) => {
  const { container, getByTestId } = render(<Strip />);
  // 240 px of content in 100: a thumb of 40 px
  await act(async () => {
    for (let i = 0; i < 3; i++) addItem();
    await Promise.resolve();
  });
  const box = getByTestId('box');
  const bar = track(container) as HTMLElement;
  const thumb = bar.firstElementChild as HTMLElement;
  bar.getBoundingClientRect = () => new DOMRect(0, 0, 100, 4);
  thumb.getBoundingClientRect = () => new DOMRect((box.scrollLeft / 140) * 60, 0, 40, 4);

  fireEvent.mouseDown(from > 40 ? bar : thumb, { clientX: from });
  expect(box.scrollLeft).toBe(from > 40 ? 140 : 0);
  const places = [];
  for (let i = 1; i <= 10; i++) {
    fireEvent.mouseMove(document.body, { clientX: from + ((to - from) * i) / 10, buttons: 1 });
    places.push(box.scrollLeft);
  }
  expect(new Set(places).size).toBe(10);
  expect(box.scrollLeft).toBeCloseTo(from > 40 ? (10 / 60) * 140 : (50 / 60) * 140);
  fireEvent.mouseUp(document.body);
  fireEvent.mouseMove(document.body, { clientX: 0 });
  expect(box.scrollLeft).toBe(places[9]);
});
