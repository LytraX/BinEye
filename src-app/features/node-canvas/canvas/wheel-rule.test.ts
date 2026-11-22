import { GESTURE_GAP_MS, scrollerFor, wheelAction, type WheelNode } from './wheel-rule';

/** A box: its overflow and its scroll state; `parent` up to the container */
function box(
  parent: WheelNode | null,
  o: Partial<WheelNode> & { overflowX?: string; overflowY?: string; zoom?: boolean } = {}
) {
  const n = {
    parentElement: parent,
    scrollTop: 0,
    scrollHeight: 100,
    clientHeight: 100,
    scrollLeft: 0,
    scrollWidth: 100,
    clientWidth: 100,
    getAttribute: (k: string) => (k === 'data-canvas-wheel' && o.zoom ? 'zoom' : null),
    ...o,
  } as WheelNode & { overflowX: string; overflowY: string };
  n.overflowX = o.overflowX ?? 'visible';
  n.overflowY = o.overflowY ?? 'visible';
  return n;
}
const styleOf = (el: WheelNode) => el as unknown as { overflowX: string; overflowY: string };

describe('the canvas wheel rule: the walk', () => {
  const container = box(null);
  // A scrollable text area (300 px of text in 100), inside a node body, inside the container
  const body = box(container);
  const text = (scrollTop: number) =>
    box(body, { overflowY: 'auto', scrollHeight: 300, clientHeight: 100, scrollTop });
  const inner = (t: WheelNode) => box(t); // a span inside it

  it('a scrollable parent in the middle takes the wheel both ways', () => {
    const t = text(100);
    expect(scrollerFor(inner(t), container, 0, 40, styleOf)).toBe(t);
    expect(scrollerFor(inner(t), container, 0, -40, styleOf)).toBe(t);
  });

  it('at its top only down, at its bottom only up', () => {
    const top = text(0);
    expect(scrollerFor(top, container, 0, -40, styleOf)).toBeNull();
    expect(scrollerFor(top, container, 0, 40, styleOf)).toBe(top);
    const bottom = text(200);
    expect(scrollerFor(bottom, container, 0, 40, styleOf)).toBeNull();
    expect(scrollerFor(bottom, container, 0, -40, styleOf)).toBe(bottom);
  });

  it('nothing that scrolls: none (the canvas zooms)', () => {
    expect(scrollerFor(box(body), container, 0, 40, styleOf)).toBeNull();
    // Overflowing content but overflow: hidden doesn't scroll
    const hidden = box(body, { overflowY: 'hidden', scrollHeight: 300 });
    expect(scrollerFor(hidden, container, 0, 40, styleOf)).toBeNull();
  });

  it('a horizontal wheel on the x axis', () => {
    const row = box(body, { overflowX: 'auto', scrollWidth: 400, clientWidth: 100 });
    expect(scrollerFor(row, container, 30, 0, styleOf)).toBe(row);
    expect(scrollerFor(row, container, -30, 0, styleOf)).toBeNull();
    // A vertical wheel over a row that only scrolls sideways: none
    expect(scrollerFor(row, container, 0, 30, styleOf)).toBeNull();
  });

  it('an element can ask for the zoom', () => {
    const t = box(body, { overflowY: 'auto', scrollHeight: 300, zoom: true });
    expect(scrollerFor(t, container, 0, 40, styleOf)).toBeNull();
  });
});

describe('the canvas wheel rule: the action', () => {
  it('Ctrl always zooms', () => {
    const g = { last: -Infinity, scrolled: false };
    expect(wheelAction(g, 0, true, true)).toBe('zoom');
  });

  it('the end of a scroll holds until a new gesture, then zooms', () => {
    const g = { last: -Infinity, scrolled: false };
    expect(wheelAction(g, 0, false, true)).toBe('scroll');
    expect(wheelAction(g, 50, false, true)).toBe('scroll');
    // The end: nothing left to scroll, the same gesture
    expect(wheelAction(g, 100, false, false)).toBe('hold');
    expect(wheelAction(g, 100 + GESTURE_GAP_MS - 1, false, false)).toBe('hold');
    // A gap, a new gesture: zoom
    expect(wheelAction(g, 100 + 3 * GESTURE_GAP_MS, false, false)).toBe('zoom');
  });

  it('a gesture that never scrolled zooms at once', () => {
    const g = { last: -Infinity, scrolled: false };
    expect(wheelAction(g, 0, false, false)).toBe('zoom');
    expect(wheelAction(g, 20, false, false)).toBe('zoom');
  });
});
