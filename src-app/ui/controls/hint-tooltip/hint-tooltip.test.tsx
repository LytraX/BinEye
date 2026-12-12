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

  it('does not open after its window lost the focus within the delay', () => {
    hover();
    fireEvent.blur(window);
    wait();
    expect(screen.queryByText('Lock this view')).toBeNull();
  });
});
