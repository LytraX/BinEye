import type { SheetFrame } from '@shared/format/common/frames';
import {
  fittedFrame,
  frameAround,
  framesInDrawOrder,
  framesInFrame,
  framesOfNodes,
  nextFrameColour,
  nodesInFrame,
  refittedFrames,
  resizedFrame,
  withFrame,
  withFrameChanged,
  withFramesMoved,
  withoutFrame,
} from './frames';
import type { Rect } from './placement';

const rect = (x: number, y: number, width = 100, height = 60): Rect => ({ x, y, width, height });
const frame = (id: string, at: Rect, more: Partial<SheetFrame> = {}): SheetFrame => ({
  id,
  colour: 'c1',
  ...at,
  ...more,
});
const nodes = new Map([
  ['a', rect(0, 0)],
  ['b', rect(200, 0)],
  ['far', rect(1000, 1000)],
]);
const ids = (frames: readonly SheetFrame[]) => frames.map(f => f.id);

describe('what is inside', () => {
  it('takes a node by its centre, a frame when it is wholly in', () => {
    // a's centre is at 50, 30
    expect(nodesInFrame(rect(50, 30, 200, 100), nodes)).toEqual(['a', 'b']);
    expect(nodesInFrame(rect(51, 30, 200, 100), nodes)).toEqual(['b']);
    const outer = frame('o', rect(0, 0, 500, 500));
    const frames = [outer, frame('in', rect(0, 0, 200, 200)), frame('out', rect(400, 0, 101, 90))];
    expect(ids(framesInFrame(outer, frames))).toEqual(['in']);
  });

  it('gives the frames that go with nodes: whole ones, and empty ones in them', () => {
    const frames = [
      frame('both', rect(-20, -20, 400, 200)),
      frame('one', rect(-10, -10, 150, 100)),
      frame('empty', rect(120, 80, 120, 80)),
      frame('elsewhere', rect(2000, 0, 120, 80)),
    ];
    expect(ids(framesOfNodes(frames, nodes, new Set(['a', 'b'])))).toEqual([
      'both',
      'one',
      'empty',
    ]);
    expect(ids(framesOfNodes(frames, nodes, new Set(['a'])))).toEqual(['one']);
  });
});

describe('the place around nodes', () => {
  it('leaves room, more at the top for the title', () => {
    expect(frameAround(['a', 'b'], nodes, [])).toEqual({ x: -24, y: -52, width: 348, height: 136 });
    expect(frameAround(['gone'], nodes, [])).toBeNull();
  });

  it('goes around the frames of the same nodes', () => {
    const inner = frame('f1', frameAround(['a', 'b'], nodes, []) as Rect);
    const outer = frame('f2', frameAround(['a', 'b'], nodes, [inner]) as Rect);
    expect(ids(framesInFrame(outer, [inner, outer]))).toEqual(['f1']);
    expect(fittedFrame({ ...outer, width: 2000 }, nodes, [inner, outer])).toEqual({
      ...outer,
      id: undefined,
      colour: undefined,
    });
    expect(fittedFrame(inner, nodes, [inner, outer])).toEqual(frameAround(['a', 'b'], nodes, []));
    expect(fittedFrame(frame('e', rect(5000, 0)), nodes, [])).toBeNull();
  });

  it('is found again for each frame when the nodes were placed anew', () => {
    const inner = frame('f1', frameAround(['a', 'b'], nodes, []) as Rect);
    const outer = frame('f2', frameAround(['a', 'b'], nodes, [inner]) as Rect);
    const empty = frame('f3', rect(3000, 0, 200, 200));
    const after = new Map([
      ['a', rect(500, 500)],
      ['b', rect(500, 700)],
      ['far', rect(0, 0)],
    ]);
    const frames = refittedFrames([outer, inner, empty], nodes, after);
    expect(ids(frames)).toEqual(['f2', 'f1', 'f3']);
    expect(frames[1]).toMatchObject(frameAround(['a', 'b'], after, []) as Rect);
    expect(ids(framesInFrame(frames[0], frames))).toEqual(['f1']);
    expect(nodesInFrame(frames[0], after)).toEqual(['a', 'b']);
    expect(frames[2]).toBe(empty);
  });
});

describe('the list', () => {
  it('adds with a free id, the next colour and whole numbers', () => {
    const first = withFrame([], rect(0.4, 0.6, 10, 10), { title: ' In ' })?.frames ?? [];
    expect(first).toEqual([
      { id: 'f1', title: 'In', colour: 'c1', x: 0, y: 1, width: 120, height: 80 },
    ]);
    const two = withFrame(withFrame(first, rect(0, 0))?.frames ?? [], rect(0, 0))?.frames ?? [];
    expect(ids(two)).toEqual(['f1', 'f2', 'f3']);
    expect(ids(withFrame(withoutFrame(two, 'f1'), rect(0, 0))?.frames ?? [])).toEqual([
      'f2',
      'f3',
      'f4',
    ]);
    expect(nextFrameColour([frame('f1', rect(0, 0), { colour: 'c8' })])).toBe('c1');
  });

  it('is full at its limit', () => {
    const full = Array.from({ length: 500 }, (_, k) => frame(`f${k}`, rect(0, 0)));
    expect(withFrame(full, rect(0, 0))).toBeNull();
  });

  it('is the same list when nothing changes', () => {
    const list = [frame('f1', rect(1.5, 0, 200, 100), { title: 'T' })];
    expect(withFrameChanged(list, 'f1', { title: ' T ', colour: 'c1' })).toBe(list);
    expect(withFrameChanged(list, 'gone', { title: 'x' })).toBe(list);
    expect(withFramesMoved(list, [{ id: 'f1', x: 1.5, y: 0 }])).toBe(list);
    expect(withoutFrame(list, 'gone')).toBe(list);
    expect(withFrameChanged(list, 'f1', { title: '' })[0]).not.toHaveProperty('title');
  });

  it('draws a smaller frame over a larger one', () => {
    const frames = [frame('small', rect(0, 0)), frame('large', rect(0, 0, 900, 900))];
    expect(ids(framesInDrawOrder(frames))).toEqual(['large', 'small']);
  });
});

it('resizes by any edge down to the smallest, the other edges staying', () => {
  const was = rect(100, 100, 300, 200);
  expect(resizedFrame(was, 'se', 10, 20)).toEqual(rect(100, 100, 310, 220));
  expect(resizedFrame(was, 'nw', 10, 20)).toEqual(rect(110, 120, 290, 180));
  expect(resizedFrame(was, 'nw', 999, 999)).toEqual(rect(280, 220, 120, 80));
  expect(resizedFrame(was, 'e', -999, 50)).toEqual(rect(100, 100, 120, 200));
});
