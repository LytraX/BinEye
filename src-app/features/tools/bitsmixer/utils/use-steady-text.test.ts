import { act, renderHook } from '@testing-library/react';
import { STEADY_MS, useSteadyText } from './use-steady-text';

// Task 133: the Text view's line counter kept what it showed while a new value's lines were
// counted, and said "Counting lines…" only after half a second

interface Props {
  text: string;
  pending: boolean;
  reset: string;
}

describe('useSteadyText', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const render = (p: Props) =>
    renderHook((q: Props) => useSteadyText(q.text, q.pending, q.reset), { initialProps: p });

  it('keeps the last settled text while pending, then shows the pending one after the delay', () => {
    const h = render({ text: '3 lines', pending: false, reset: 'a' });
    expect(h.result.current).toBe('3 lines');
    // The next item: counting starts
    h.rerender({ text: 'Counting lines… 0 B of 9 B', pending: true, reset: 'a' });
    expect(h.result.current).toBe('3 lines');
    act(() => jest.advanceTimersByTime(STEADY_MS - 1));
    expect(h.result.current).toBe('3 lines');
    act(() => jest.advanceTimersByTime(1));
    expect(h.result.current).toBe('Counting lines… 0 B of 9 B');
  });

  it('a count that comes in time replaces the last one, and nothing pending ever shows', () => {
    const h = render({ text: '3 lines', pending: false, reset: 'a' });
    h.rerender({ text: '', pending: true, reset: 'a' });
    expect(h.result.current).toBe('3 lines');
    act(() => jest.advanceTimersByTime(20));
    h.rerender({ text: '1 line', pending: false, reset: 'a' });
    expect(h.result.current).toBe('1 line');
    // The timer of the last pending stretch is gone: nothing changes after the delay
    act(() => jest.advanceTimersByTime(STEADY_MS * 2));
    expect(h.result.current).toBe('1 line');
  });

  it('a new value with nothing shown before shows nothing until the delay', () => {
    const h = render({ text: 'Counting lines… 0 B of …', pending: true, reset: 'a' });
    expect(h.result.current).toBe('');
    act(() => jest.advanceTimersByTime(STEADY_MS));
    expect(h.result.current).toBe('Counting lines… 0 B of …');
  });

  it('another source keeps nothing from before', () => {
    const h = render({ text: '3 lines', pending: false, reset: 'a' });
    h.rerender({ text: '', pending: true, reset: 'b' });
    expect(h.result.current).toBe('');
  });

  it('each pending stretch waits its own delay', () => {
    const h = render({ text: '2 lines', pending: false, reset: 'a' });
    h.rerender({ text: 'Counting…', pending: true, reset: 'a' });
    act(() => jest.advanceTimersByTime(STEADY_MS));
    expect(h.result.current).toBe('Counting…');
    h.rerender({ text: '5 lines', pending: false, reset: 'a' });
    h.rerender({ text: 'Counting…', pending: true, reset: 'a' });
    expect(h.result.current).toBe('5 lines');
  });
});
