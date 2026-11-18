import {
  clampFirstRow,
  parseOffset,
  planWindows,
  rowCount,
  rowForOffset,
  rowForThumb,
  ROWS_PER_WINDOW,
  thumbOf,
  WINDOW_BYTES,
  WindowLru,
} from './hex-windows';

const GIB2 = 2 ** 31;

describe('planWindows: which windows for a scroll, a jump, a resize', () => {
  it('the start of a value: the first window, and the one after it', () => {
    expect(planWindows({ firstRow: 0, rows: 20 }, GIB2)).toEqual({ visible: [0], around: [1] });
  });

  it('a small value: one window, nothing around', () => {
    expect(planWindows({ firstRow: 0, rows: 20 }, 100)).toEqual({ visible: [0], around: [] });
    expect(planWindows({ firstRow: 0, rows: 20 }, 0)).toEqual({ visible: [], around: [] });
  });

  it('a scroll across a window edge: both windows under the rows', () => {
    const view = { firstRow: ROWS_PER_WINDOW - 5, rows: 20 };
    expect(planWindows(view, GIB2)).toEqual({ visible: [0, 1], around: [2] });
  });

  it('a jump to the middle of 2 GiB: that window and its neighbours, never the ones between', () => {
    const middle = GIB2 / 2;
    const view = { firstRow: rowForOffset(middle, 20, rowCount(GIB2)), rows: 20 };
    const plan = planWindows(view, GIB2);
    expect(plan.visible).toEqual([middle / WINDOW_BYTES - 1, middle / WINDOW_BYTES]);
    expect(plan.around).toEqual([middle / WINDOW_BYTES - 2, middle / WINDOW_BYTES + 1]);
  });

  it('the end: the last window, and the one before', () => {
    const total = rowCount(GIB2);
    const view = { firstRow: clampFirstRow(Infinity, 20, total), rows: 20 };
    const last = GIB2 / WINDOW_BYTES - 1;
    expect(planWindows(view, GIB2)).toEqual({ visible: [last], around: [last - 1] });
  });

  it('a resize to more rows than a window: every window under them', () => {
    const plan = planWindows({ firstRow: 0, rows: ROWS_PER_WINDOW * 2 + 1 }, GIB2);
    expect(plan.visible).toEqual([0, 1, 2]);
    expect(plan.around).toEqual([3]);
  });

  it('a prefix known so far: nothing past it', () => {
    const plan = planWindows({ firstRow: 0, rows: 20 }, WINDOW_BYTES);
    expect(plan).toEqual({ visible: [0], around: [] });
  });
});

describe('rows and offsets', () => {
  it('clamps the first row so the last rows end at the value', () => {
    expect(clampFirstRow(-3, 10, 100)).toBe(0);
    expect(clampFirstRow(95, 10, 100)).toBe(90);
    expect(clampFirstRow(5, 10, 4)).toBe(0);
  });

  it('reads offsets in hex or decimal', () => {
    expect(parseOffset('0x1f00')).toBe(0x1f00);
    expect(parseOffset('1f00')).toBe(0x1f00);
    expect(parseOffset('7936')).toBe(7936);
    expect(parseOffset('80000000h')).toBe(0x80000000);
    expect(parseOffset('1 000')).toBe(1000);
    expect(parseOffset('-5')).toBeNull();
    expect(parseOffset('zz')).toBeNull();
    expect(parseOffset('')).toBeNull();
  });

  it('a jump shows the offset one row below the top', () => {
    expect(rowForOffset(0x100, 10, 1000)).toBe(15);
    expect(rowForOffset(0, 10, 1000)).toBe(0);
  });
});

describe('the scrollbar', () => {
  it('a thumb at least 20 px over 2 GiB, at the top, the middle and the end', () => {
    const total = rowCount(GIB2);
    const top = thumbOf({ firstRow: 0, rows: 20 }, total, 200);
    expect(top).toEqual({ top: 0, height: 20 });
    const end = thumbOf({ firstRow: total - 20, rows: 20 }, total, 200);
    expect(end.top).toBe(180);
    expect(rowForThumb(90, { firstRow: 0, rows: 20 }, total, 200)).toBe(
      Math.round(0.5 * (total - 20))
    );
  });

  it('fills the track when everything fits', () => {
    expect(thumbOf({ firstRow: 0, rows: 20 }, 10, 200)).toEqual({ top: 0, height: 200 });
  });
});

describe('WindowLru', () => {
  it('drops the least recently used, never one the view needs', () => {
    const lru = new WindowLru<string>(2);
    lru.set(1, 'a');
    lru.set(2, 'b');
    lru.get(1);
    lru.set(3, 'c');
    expect(lru.keys().sort()).toEqual([1, 3]);
    lru.set(4, 'd', new Set([1, 3]));
    expect(lru.keys().sort()).toEqual([1, 3, 4]);
  });
});
