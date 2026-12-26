import { act, fireEvent, render, screen } from '@testing-library/react';
import { HINT_DELAY_MS, HoverHint } from './hint-tooltip';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function hover(): HTMLElement {
  render(
    <button>
      Lock
      <HoverHint hint={() => 'Lock this view'} />
    </button>
  );
  const button = screen.getByRole('button');
  fireEvent.mouseEnter(button);
  return button;
}
const wait = () => act(() => void jest.advanceTimersByTime(HINT_DELAY_MS));

describe('HoverHint', () => {
  it('closes as the pointer leaves', () => {
    const button = hover();
    wait();
    expect(screen.queryByText('Lock this view')).not.toBeNull();
    fireEvent.mouseLeave(button);
    expect(screen.queryByText('Lock this view')).toBeNull();
  });

  it('closes as its window loses the focus, with no word of the pointer', () => {
    hover();
    wait();
    fireEvent.blur(window);
    expect(screen.queryByText('Lock this view')).toBeNull();
  });

  it('closes when the element moved away under the pointer, with no word of it', () => {
    const button = hover();
    const at = (x: number) =>
      (button.getBoundingClientRect = () => new DOMRect(x, 0, x === 0 ? 40 : 28, 28));
    // Its own hover came before the test could give it a place
    fireEvent.mouseLeave(button);
    at(0);
    fireEvent.mouseEnter(button, { clientX: 10, clientY: 10 });
    wait();
    expect(screen.queryByText('Lock this view')).not.toBeNull();
    // Moved, and still under it
    at(-5);
    wait();
    expect(screen.queryByText('Lock this view')).not.toBeNull();
    at(200);
    wait();
    expect(screen.queryByText('Lock this view')).toBeNull();
  });

  it('stays while the element moves and the pointer, moved since it came, is still on it', () => {
    const button = hover();
    fireEvent.mouseLeave(button);
    button.getBoundingClientRect = () => new DOMRect(0, 0, 28, 28);
    fireEvent.mouseEnter(button, { clientX: 1, clientY: 10 });
    fireEvent.mouseMove(button, { clientX: 14, clientY: 10 });
    wait();
    button.getBoundingClientRect = () => new DOMRect(6, 0, 28, 28);
    wait();
    expect(screen.queryByText('Lock this view')).not.toBeNull();
  });

  it('closes when the element moved before the hint was there', () => {
    const button = hover();
    fireEvent.mouseLeave(button);
    button.getBoundingClientRect = () => new DOMRect(0, 0, 28, 28);
    fireEvent.mouseEnter(button, { clientX: 10, clientY: 10 });
    button.getBoundingClientRect = () => new DOMRect(200, 0, 28, 28);
    wait();
    wait();
    expect(screen.queryByText('Lock this view')).toBeNull();
  });

  it('does not open after its window lost the focus within the delay', () => {
    hover();
    fireEvent.blur(window);
    wait();
    expect(screen.queryByText('Lock this view')).toBeNull();
  });
});
