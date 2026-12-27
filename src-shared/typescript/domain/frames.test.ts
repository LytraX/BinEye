import type { SheetFrame } from '@shared/format/common/frames';
import {
  FRAME_BAR_HEIGHT,
  fittedFrame,
  frameAround,
  framesInDrawOrder,
  framesInFrame,
  framesOfNodes,
  nextFrameColour,
  nodesInFrame,
  placeBeside,
  refittedFrames,
  resizedFrame,
  withFrame,
  withFrameChanged,
  withFramesMoved,
  withoutFrame,
} from './frames';
import { rectsOverlap, type Rect } from './placement';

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
const placed = (...args: Parameters<typeof frameAround>) => frameAround(...args)?.place as Rect;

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
    expect(placed(['a', 'b'], nodes, [])).toEqual({ x: -24, y: -52, width: 348, height: 136 });
    expect(frameAround(['gone'], nodes, [])).toBeNull();
  });

  it('goes around the frames of the same nodes', () => {
    const inner = frame('f1', placed(['a', 'b'], nodes, []));
    const outer = frame('f2', placed(['a', 'b'], nodes, [inner]));
    expect(ids(framesInFrame(outer, [inner, outer]))).toEqual(['f1']);
    expect(fittedFrame({ ...outer, width: 2000 }, nodes, [inner, outer])?.place).toEqual({
      ...outer,
      id: undefined,
      colour: undefined,
    });
    expect(fittedFrame(inner, nodes, [inner, outer])).toEqual(frameAround(['a', 'b'], nodes, []));
    expect(fittedFrame(frame('e', rect(5000, 0)), nodes, [])).toBeNull();
  });

  it('is found again for each frame when the nodes were placed anew', () => {
    const inner = frame('f1', placed(['a', 'b'], nodes, []));
    const outer = frame('f2', placed(['a', 'b'], nodes, [inner]));
    const empty = frame('f3', rect(3000, 0, 200, 200));
    const after = new Map([
      ['a', rect(500, 500)],
      ['b', rect(500, 700)],
      ['far', rect(0, 0)],
    ]);
    const frames = refittedFrames([outer, inner, empty], nodes, after);
    expect(ids(frames)).toEqual(['f2', 'f1', 'f3']);
    expect(frames[1]).toMatchObject(placed(['a', 'b'], after, []));
    expect(ids(framesInFrame(frames[0], frames))).toEqual(['f1']);
    expect(nodesInFrame(frames[0], after)).toEqual(['a', 'b']);
    expect(frames[2]).toBe(empty);
  });
});

describe('the frames around one that is made or fitted', () => {
  const three = new Map([...nodes, ['c', rect(200, 200)]] as const);
  const all = frame('all', placed(['a', 'b', 'c'], three, []));

  it('grow when it would cover their title or an edge, and so on outwards', () => {
    // Inside `all` in part only, and with a node more
    const most = frame('most', placed(['a', 'b', 'c', 'far'], three, []));
    const made = frameAround(['a', 'b'], three, [most, all]);
    expect(made?.place).toEqual({ x: -24, y: -52, width: 348, height: 136 });
    expect(made?.others).toEqual([
      { id: 'all', x: -48, y: -104, width: 396, height: 388 },
      { id: 'most', x: -72, y: -156, width: 1196, height: 1240 },
    ]);
    const list = withFrame([most, all], made?.place as Rect, {}, made?.others)?.frames;
    expect(ids(list ?? [])).toEqual(['most', 'all', 'f3']);
    expect(list?.[1]).toMatchObject({ colour: 'c1', x: -48, width: 396 });
  });

  it('stay as they are when there is room, or when it goes around them', () => {
    const roomy = { ...all, x: -100, y: -200, width: 900, height: 900 };
    expect(frameAround(['a', 'b'], three, [roomy])?.others).toEqual([]);
    expect(frameAround(['a', 'b', 'c'], three, [all])?.others).toEqual([]);
    // It holds only one of the two nodes
    expect(
      frameAround(['a', 'b'], three, [frame('one', rect(-24, -52, 150, 150))])?.others
    ).toEqual([]);
  });

  it('grow for one around the ends of what they hold', () => {
    const [left, middle, right] = [rect(0, 0), rect(200, 0), rect(400, 0)];
    const row = new Map(Object.entries({ left, middle, right }));
    const outer = frame('o', placed(['left', 'middle', 'right'], row, []));
    const made = frameAround(['left', 'right'], row, [outer]);
    expect(made?.place).toEqual(placed(['left', 'middle', 'right'], row, []));
    expect(made?.others).toEqual([{ id: 'o', x: -48, y: -104, width: 596, height: 212 }]);
  });

  it('grow in the change that fits it', () => {
    const small = frame('small', rect(20, 0, 260, 80));
    const room = fittedFrame(small, three, [all, small]);
    const list = withFrameChanged([all, small], 'small', room ?? {});
    expect(list[1]).toMatchObject({ x: -24, y: -52, width: 348, height: 136 });
    expect(list[0]).toMatchObject({ x: -48, y: -104, width: 396, height: 388 });
    // Fitted already, and still over the outer one's title
    const [again] = withFrameChanged(
      [all, list[1]],
      'small',
      fittedFrame(list[1], three, [all]) ?? {}
    );
    expect(again).toEqual(list[0]);
  });

  it('are found by the nodes they hold when the sheet is arranged', () => {
    // `wide` holds one node and reaches out of the frame around two
    const wide = frame('wide', rect(180, -60, 900, 130));
    const two = frame('two', placed(['a', 'b'], nodes, []));
    const moved = new Map([...nodes].map(([id, at]) => [id, { ...at, x: at.x + 10 }]));
    const [outer, inner] = refittedFrames([two, wide], nodes, moved);
    expect(inner).toMatchObject({ x: 186, y: -52, width: 148, height: 136 });
    expect(outer).toMatchObject({ x: -14, y: -104, width: 372, height: 212 });
  });
});

describe('a frame around some of the nodes of another', () => {
  // a and b in a row, c under a, d under b
  const grid = new Map(
    Object.entries({ a: rect(0, 0), b: rect(200, 0), c: rect(0, 200), d: rect(200, 200) })
  );
  const column = frame('column', placed(['a', 'c'], grid, []));

  it('goes around it when it holds it whole, its title over none', () => {
    // As close as its nodes alone would have it, it starts at the other's corner
    expect(placed(['a', 'b', 'd'], grid, [])).toMatchObject({ x: column.x, y: column.y });
    expect(placed(['a', 'b', 'd'], grid, [column])).toEqual({
      x: -48,
      y: -104,
      width: 372,
      height: 412,
    });
  });

  it('starts above it when the other reaches further', () => {
    expect(placed(['a', 'b'], grid, [column])).toEqual({
      x: -48,
      y: -104,
      width: 372,
      height: 188,
    });
    const right = frame('right', placed(['b', 'd'], grid, []));
    expect(placed(['a', 'b'], grid, [right])).toEqual({ x: -24, y: -104, width: 372, height: 188 });
    expect(placed(['a', 'b'], grid, [column, right])).toEqual({
      x: -48,
      y: -104,
      width: 396,
      height: 188,
    });
  });

  it('stays close to its nodes where the titles don’t meet', () => {
    expect(placed(['c', 'd'], grid, [column])).toEqual(placed(['c', 'd'], grid, []));
    const elsewhere = frame('elsewhere', { ...column, y: 2000 });
    expect(placed(['a', 'b'], grid, [elsewhere])).toEqual(placed(['a', 'b'], grid, []));
  });

  it('is so when it’s fitted, and when the sheet is arranged', () => {
    const row = frame('row', placed(['a', 'b'], grid, [column]));
    expect(fittedFrame({ ...row, width: 420 }, grid, [column, row])?.place).toEqual(
      placed(['a', 'b'], grid, [column])
    );
    const moved = new Map([...grid].map(([id, at]) => [id, { ...at, x: at.x + 10 }]));
    const frames = refittedFrames([column, row], grid, moved);
    expect(frames).toEqual([
      { ...column, x: column.x + 10 },
      { ...row, x: row.x + 10 },
    ]);
  });
});

describe('a frame beside nodes that are not in it', () => {
  // Three rows of three, 220 apart
  const grid = new Map(
    Array.from({ length: 9 }, (_, k) => [
      `n${k + 1}`,
      rect((k % 3) * 380, Math.floor(k / 3) * 220, 300, 133),
    ])
  );
  const made = (frames: readonly SheetFrame[], id: string, chosen: string[]) => {
    const room = frameAround(chosen, grid, frames);
    return withFrame(frames, room?.place as Rect, { title: id }, room?.others)?.frames ?? [];
  };

  it('takes in none of them, and has its title over none, for a title it leaves free', () => {
    const chosen = [
      ['n5', 'n6'],
      ['n5', 'n8'],
      ['n4', 'n5'],
    ];
    const frames = chosen.reduce<readonly SheetFrame[]>(
      (list, nodes) => made(list, nodes.join(), nodes),
      []
    );
    expect(frames.map(f => nodesInFrame(f, grid))).toEqual(chosen);
    for (const f of frames)
      for (const node of grid.values())
        expect(rectsOverlap({ ...f, height: FRAME_BAR_HEIGHT }, node)).toBe(false);
    const [row, column, left] = frames;
    // The row above ends 87 over this one. The second frame's title is just above the first's; the
    // third has no room above that, and stays close to its nodes
    expect(row.y).toBe(168);
    expect(column.y).toBe(row.y - FRAME_BAR_HEIGHT);
    expect(left.y).toBe(row.y);
  });

  it('grows around no other either, when one in it is fitted or made', () => {
    const [outer] = made([], 'row', ['n4', 'n5', 'n6']);
    const frames = made([outer], 'two', ['n5', 'n6']);
    // Its title goes just above the one in it, and it grows to no side with a node in reach
    expect(frames[0]).toMatchObject({ y: outer.y - FRAME_BAR_HEIGHT });
    expect(nodesInFrame(frames[0], grid)).toEqual(['n4', 'n5', 'n6']);
    const more = made(frames, 'one', ['n5', 'n6']);
    expect(more.map(f => nodesInFrame(f, grid))).toEqual([
      ['n4', 'n5', 'n6'],
      ['n5', 'n6'],
      ['n5', 'n6'],
    ]);
  });

  it('grows clear of the title of one that grows with it, around a node they share', () => {
    // 3 × 3 nodes: a row's and a column's frame, then one around the node in both
    const grid = new Map(
      Array.from({ length: 9 }, (_, k) => [
        `n${k + 1}`,
        rect((k % 3) * 420, Math.floor(k / 3) * 390, 300, 200),
      ])
    );
    let frames: readonly SheetFrame[] = [];
    for (const own of [['n5', 'n6'], ['n5', 'n8'], ['n5']]) {
      const room = frameAround(own, grid, frames);
      frames = withFrame(frames, room?.place as Rect, {}, room?.others)?.frames ?? [];
    }
    const [row, column, one] = frames;
    expect(frames.map(f => nodesInFrame(f, grid))).toEqual([['n5', 'n6'], ['n5', 'n8'], ['n5']]);
    const bar = (f: Rect) => ({ ...f, height: FRAME_BAR_HEIGHT });
    for (const [a, b] of [
      [row, column],
      [row, one],
      [column, one],
    ])
      expect(rectsOverlap(bar(a), bar(b))).toBe(false);
  });

  it('never holds a node beyond the chosen ones for a title, on 500 random sheets', () => {
    let state = 1;
    const random = (n: number) => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return (state >>> 16) % n;
    };
    const pick = <T>(list: readonly T[]) => list.filter(() => random(3) === 0);
    const inBar = (f: Rect, node: Rect) => rectsOverlap({ ...f, height: FRAME_BAR_HEIGHT }, node);
    let clear = 0;
    for (let round = 0; round < 500; round++) {
      const size = 4 + random(9);
      const sheet = new Map(
        Array.from({ length: size }, (_, k) => [
          `n${k}`,
          rect(
            (k % 4) * (200 + random(150)),
            Math.floor(k / 4) * (120 + random(200)),
            120 + random(200),
            60 + random(90)
          ),
        ])
      );
      let frames: readonly SheetFrame[] = [];
      /** What a place around the nodes alone holds or has its title over is as it was */
      const holdsNoMore = (f: Rect, own: readonly string[], was: Rect) => {
        const others = [...sheet].filter(([id]) => !own.includes(id));
        for (const [id, node] of others) {
          const wrong =
            (nodesInFrame(f, new Map([[id, node]])).length > 0 &&
              !nodesInFrame(was, new Map([[id, node]])).length) ||
            (inBar(f, node) && !inBar(was, node));
          expect({ round, id, wrong }).toEqual({ round, id, wrong: false });
        }
      };
      for (let k = 0; k < 4; k++) {
        const own = pick([...sheet.keys()]);
        const room = frameAround(own, sheet, frames);
        if (!room) continue;
        holdsNoMore(room.place, own, placed(own, sheet, []));
        for (const other of room.others) {
          const was = frames.find(f => f.id === other.id) as SheetFrame;
          holdsNoMore({ ...was, ...other }, nodesInFrame(was, sheet), was);
        }
        frames = withFrame(frames, room.place, {}, room.others)?.frames ?? frames;
        if (room.place.y < placed(own, sheet, []).y) clear++;
      }
      const inside = frames.map(f => nodesInFrame(f, sheet));
      frames.forEach((f, k) => {
        const room = fittedFrame(f, sheet, frames);
        if (room) holdsNoMore(room.place, inside[k], placed(inside[k], sheet, []));
      });
      const moved = new Map([...sheet].map(([id, at]) => [id, { ...at, x: at.x + 10 }]));
      refittedFrames(frames, sheet, moved).forEach((f, k) => {
        if (inside[k].length)
          holdsNoMore({ ...f, x: f.x - 10 }, inside[k], placed(inside[k], sheet, []));
      });
    }
    // Titles were left free too, or the test would pass without any
    expect(clear).toBeGreaterThan(200);
  });
});

describe('the place beside', () => {
  const of = rect(0, 0, 300, 200);
  it('is right of it, else below, as far down as it takes', () => {
    expect(placeBeside(of, [of])).toEqual({ x: 324, y: 0 });
    // Beside that place, and not in the way
    expect(placeBeside(of, [of, rect(700, 0), rect(324, 220)])).toEqual({ x: 324, y: 0 });
    expect(placeBeside(of, [of, rect(600, 190)])).toEqual({ x: 0, y: 224 });
    const under = [rect(100, 300), rect(-50, 500, 1000, 400)];
    expect(placeBeside(of, [of, rect(400, 0), ...under])).toEqual({ x: 0, y: 920 });
  });

  it('is out of a frame that it lies in', () => {
    expect(placeBeside(of, [of, rect(-50, -50, 2000, 400)])).toEqual({ x: 0, y: 370 });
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
