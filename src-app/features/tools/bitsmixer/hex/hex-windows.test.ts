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
  ShownWindows,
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

describe('ShownWindows: no blank frame while a value changes (task 116 fix 2)', () => {
  const bytes = (b: number) => new Uint8Array([b, b, b]);
  const known = { size: 3 * WINDOW_BYTES, extent: 3 * WINDOW_BYTES };

  it('draws what was drawn of the same source until the new windows replace it', () => {
    const s = new ShownWindows(8);
    s.fresh.set(0, bytes(1));
    s.fresh.set(1, bytes(2));
    s.newValue(true, known);
    // Drawn: the old windows; the old size while the new one isn't known
    expect(s.shown(0)).toEqual(bytes(1));
    expect(s.shown(1)).toEqual(bytes(2));
    expect(s.staleLayer?.size).toBe(3 * WINDOW_BYTES);
    // One new window arrives: drawn in place of its stale one, the other still stale
    s.fresh.set(0, bytes(9));
    expect(s.shown(0)).toEqual(bytes(9));
    expect(s.shown(1)).toEqual(bytes(2));
    // Not every visible window is here yet: the layer stays
    expect(s.settle([0, 1], true)).toBe(false);
    s.fresh.set(1, bytes(8));
    expect(s.settle([0, 1], true)).toBe(true);
    expect(s.staleLayer).toBeNull();
    // A window that was only stale is drawn no more
    s.fresh.clear();
    expect(s.shown(1)).toBeUndefined();
  });

  it('never gives a stale window to a read', () => {
    const s = new ShownWindows(8);
    s.fresh.set(0, bytes(1));
    s.newValue(true, known);
    expect(s.shown(0)).toEqual(bytes(1));
    expect(s.window(0)).toBeUndefined();
    s.fresh.set(0, bytes(5));
    expect(s.window(0)).toEqual(bytes(5));
  });

  it('keeps the layer until the new value is known, even with no window visible', () => {
    const s = new ShownWindows(8);
    s.fresh.set(0, bytes(1));
    s.newValue(true, known);
    expect(s.settle([], false)).toBe(false);
    expect(s.settle([], true)).toBe(true);
  });

  it('drops it at once when the source changes, on an error and after its time', () => {
    const s = new ShownWindows(8);
    s.fresh.set(0, bytes(1));
    s.newValue(false, known);
    expect(s.staleLayer).toBeNull();
    expect(s.shown(0)).toBeUndefined();
    s.fresh.set(0, bytes(1));
    s.newValue(true, known);
    expect(s.dropStale()).toBe(true);
    expect(s.shown(0)).toBeUndefined();
    expect(s.dropStale()).toBe(false);
  });

  it('carries the drawn windows over several quick values, newest first, within its capacity', () => {
    const s = new ShownWindows(2);
    s.fresh.set(0, bytes(1));
    s.fresh.set(1, bytes(2));
    s.newValue(true, known);
    // A second value before any window of the first arrived: the same drawing stays
    s.newValue(true, { size: null, extent: 0 });
    expect(s.shown(0)).toEqual(bytes(1));
    expect(s.staleLayer?.size).toBe(3 * WINDOW_BYTES);
    // A window of it arrived, then a third value: that window is the newer drawing
    s.fresh.set(0, bytes(7));
    s.newValue(true, { size: null, extent: WINDOW_BYTES });
    expect(s.shown(0)).toEqual(bytes(7));
    expect(s.shown(1)).toEqual(bytes(2));
    expect(s.staleLayer?.windows.size).toBeLessThanOrEqual(2);
  });
});
