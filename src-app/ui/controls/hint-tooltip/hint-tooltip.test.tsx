import { act, fireEvent, render, screen } from '@testing-library/react';
import { useTooltipSettings } from '@utils/store/tooltip-settings';
import { HELP_DELAY_MS, HINT_DELAY_MS, HoverHint } from './hint-tooltip';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function hover(): HTMLElement {
  render(
    <button>
      Lock
      <HoverHint kind="state" hint={() => 'Lock this view'} />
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

it('listens to the window only while the pointer is on its element', () => {
  const add = jest.spyOn(window, 'addEventListener');
  const remove = jest.spyOn(window, 'removeEventListener');
  const wheels = (spy: typeof add | typeof remove) =>
    spy.mock.calls.filter(([type]) => type === 'wheel').length;
  render(
    <button>
      Lock
      <HoverHint kind="state" hint={() => 'Lock this view'} />
    </button>
  );
  expect(wheels(add)).toBe(0);
  const button = screen.getByRole('button');
  fireEvent.mouseEnter(button);
  expect(wheels(add)).toBe(1);
  wait();
  expect(screen.queryByText('Lock this view')).not.toBeNull();
  fireEvent.wheel(button);
  expect(screen.queryByText('Lock this view')).toBeNull();
  expect(wheels(remove)).toBe(1);
  add.mockRestore();
  remove.mockRestore();
});

describe('the tooltip setting', () => {
  afterEach(() => {
    act(() => useTooltipSettings.setState({ showTooltips: true }));
  });

  it('changes an open explanation without a new hover', () => {
    render(
      <button>
        Control
        <HoverHint kind="help" hint={() => 'Explanation'} />
      </button>
    );
    fireEvent.mouseEnter(screen.getByRole('button'));
    wait();
    expect(screen.queryByText('Explanation')).toBeNull();
    act(() => void jest.advanceTimersByTime(HELP_DELAY_MS - HINT_DELAY_MS));
    expect(screen.queryByText('Explanation')).not.toBeNull();
    act(() => useTooltipSettings.setState({ showTooltips: false }));
    expect(screen.queryByText('Explanation')).toBeNull();
    act(() => useTooltipSettings.setState({ showTooltips: true }));
    expect(screen.queryByText('Explanation')).not.toBeNull();
  });

  it('keeps the reason alone on keyboard focus', () => {
    useTooltipSettings.setState({ showTooltips: false });
    render(
      <button>
        Copy
        <HoverHint kind="both" stateHint={() => 'Refused'} hint={() => 'Copy · Refused'} />
      </button>
    );
    const button = screen.getByRole('button');
    act(() => button.focus());
    wait();
    expect(screen.queryByText('Refused')).not.toBeNull();
    expect(screen.queryByText('Copy · Refused')).toBeNull();
    act(() => useTooltipSettings.setState({ showTooltips: true }));
    expect(screen.queryByText('Copy · Refused')).not.toBeNull();
    act(() => button.blur());
    expect(screen.queryByText('Copy · Refused')).toBeNull();
  });
});
