import { createKeyedDebounce } from './keyed-debounce';

describe('createKeyedDebounce', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('runs the last call of a key after the wait', () => {
    const writes: number[] = [];
    const d = createKeyedDebounce(300);
    d.schedule('integer:8', () => writes.push(1));
    jest.advanceTimersByTime(200);
    d.schedule('integer:8', () => writes.push(2));
    jest.advanceTimersByTime(299);
    expect(writes).toEqual([]);
    jest.advanceTimersByTime(1);
    expect(writes).toEqual([2]);
    expect(d.isPending()).toBe(false);
  });

  it("doesn't let one key cancel another (two rows within 300 ms, B18)", () => {
    const writes: string[] = [];
    const d = createKeyedDebounce(300);
    d.schedule('s integer:8', () => writes.push('integer:8'));
    jest.advanceTimersByTime(100);
    d.schedule('s integer:16', () => writes.push('integer:16'));
    jest.advanceTimersByTime(300);
    expect(writes).toEqual(['integer:8', 'integer:16']);
  });

  it('flushes everything pending at once, once', () => {
    const writes: string[] = [];
    const d = createKeyedDebounce(300);
    d.schedule('a vertical', () => writes.push('a vertical'));
    d.schedule('a integer:8', () => writes.push('a integer:8'));
    expect(d.isPending('a vertical')).toBe(true);
    d.flush();
    expect(writes).toEqual(['a vertical', 'a integer:8']);
    jest.advanceTimersByTime(1000);
    expect(writes).toHaveLength(2);
  });

  it('cancels everything pending', () => {
    const run = jest.fn();
    const d = createKeyedDebounce(300);
    d.schedule('a', run);
    d.schedule('b', run);
    d.cancel();
    jest.advanceTimersByTime(1000);
    expect(run).not.toHaveBeenCalled();
    expect(d.isPending()).toBe(false);
  });

  it('runs a call scheduled while flushing later, not during the flush', () => {
    const writes: string[] = [];
    const d = createKeyedDebounce(300);
    d.schedule('a', () => {
      writes.push('a');
      d.schedule('a', () => writes.push('a again'));
    });
    d.flush();
    expect(writes).toEqual(['a']);
    jest.advanceTimersByTime(300);
    expect(writes).toEqual(['a', 'a again']);
  });
});
