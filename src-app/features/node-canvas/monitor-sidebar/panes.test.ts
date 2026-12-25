/** The panes of the sidebar's window: what is read of them, their sizes, and pins that come late */
import {
  edgeAt,
  edgeLayout,
  edgesFor,
  PANE_EDGES,
  paneArea,
  panesFit,
  paneSizes,
  readPanes,
  readPlaces,
  resizedLayout,
  type PaneLayout,
  type PanePlaces,
} from './panes';
import { SidebarTabs, type LayoutBackend, type PinsBackend } from './sidebar-store';

const row = (...shares: number[]): PaneLayout => ({
  stacked: false,
  panes: shares.map((share, i) => ({ id: i + 1, share })),
});

describe('stored panes', () => {
  it('reads one to four panes', () => {
    const panes = [
      { id: 2, share: 0.25 },
      { id: 1, share: 0.75 },
    ];
    expect(readPanes(panes)).toEqual(panes);
    expect(readPanes(row(0.1, 0.2, 0.3, 0.4).panes)).toHaveLength(4);
    // One that was split before, and its number
    expect(readPanes([{ id: 7, share: 1, had: [1, 'x', 0, 6] }])).toEqual([
      { id: 7, share: 1, had: [1, 6] },
    ]);
  });

  it.each([
    ['nothing', undefined],
    ['no list', { 0: { id: 1, share: 1 } }],
    ['five panes', [1, 2, 3, 4, 5].map(id => ({ id, share: 0.2 }))],
    ['a pane twice', [1, 1].map(id => ({ id, share: 0.5 }))],
    ['a pane that isn’t one', [{ id: 1, share: 0.5 }, null]],
    ['a number no pane has', [1, 0].map(id => ({ id, share: 0.5 }))],
    ['a share that is no number', [1, 2].map(id => ({ id, share: 'x' }))],
    ['a share of nothing', [1, 2].map(id => ({ id, share: 0 }))],
    ['a share that isn’t finite', [1, 2].map(id => ({ id, share: Infinity }))],
    ['half a number', [1, 2.5].map(id => ({ id, share: 0.5 }))],
  ])('reads %s as one pane', (_name, value) => {
    expect(readPanes(value)).toEqual([]);
  });

  it('reads the panes of a sheet’s pins, without what isn’t one', () => {
    expect(readPlaces({ a: 2, b: 'x', c: 0, d: 2.5, e: 4, f: null })).toEqual({ a: 2, e: 4 });
    for (const odd of [undefined, null, [2], 'a']) expect(readPlaces(odd)).toEqual({});
  });
});

describe('the sizes', () => {
  it('are the shares of the window', () => {
    expect(paneSizes(row(0.25, 0.75), 1200)).toEqual([300, 900]);
    expect(paneSizes(row(0.2, 0.2), 1200)).toEqual([600, 600]);
  });

  it('are never below the least while every pane can have it', () => {
    expect(paneSizes(row(0.1, 0.9), 1000)).toEqual([220, 780]);
    // The room the first takes makes the second too small in its turn
    expect(paneSizes(row(0.05, 0.25, 0.7), 850)).toEqual([220, 220, 410]);
    expect(paneSizes({ ...row(0.1, 0.9), stacked: true }, 1000)).toEqual([160, 840]);
  });

  it('are all the same in a window too small for that', () => {
    expect(paneSizes(row(0.1, 0.2, 0.7), 300)).toEqual([100, 100, 100]);
    expect(paneSizes(row(0.5, 0.5), 0)).toEqual([0, 0]);
  });

  it('of two panes change, and the others stay', () => {
    const layout = row(0.25, 0.25, 0.5);
    const next = resizedLayout(layout, paneSizes(layout, 2000), 1, 700);
    expect(paneSizes(next, 2000)).toEqual([500, 700, 800]);
    // Where it is already: what the shares would give in a larger window stays
    const small = paneSizes(row(0.75, 0.25), 401);
    expect(resizedLayout(layout, small, 0, small[0])).toBe(layout);
    expect(resizedLayout(layout, small, 0, Math.round(small[0]))).toBe(layout);
    // Not drawn yet
    expect(resizedLayout(layout, [0, 0, 0], 0, 5)).toBe(layout);
  });

  it('say whether another pane fits', () => {
    const box = { width: 660, height: 479 };
    expect([panesFit(3, false, box), panesFit(4, false, box)]).toEqual([true, false]);
    expect([panesFit(2, true, box), panesFit(3, true, box)]).toEqual([true, false]);
  });
});

describe('a tab dropped at an edge', () => {
  /** The panes' numbers and shares; `|` between columns, `/` between rows */
  const text = (made: { layout: PaneLayout } | null) =>
    made &&
    made.layout.panes
      .map(({ id, share }) => `${id}:${share}`)
      .join(made.layout.stacked ? ' / ' : ' | ');
  const at = (layout: PaneLayout, from: number, to: number, alone = false) =>
    PANE_EDGES.map(edge => text(edgeLayout(layout, { from, to, edge, alone })));

  it('of the only pane makes one on that side, in its direction', () => {
    expect(at(row(1), 1, 1)).toEqual([
      '2:0.5 | 1:0.5',
      '1:0.5 | 2:0.5',
      '2:0.5 / 1:0.5',
      '1:0.5 / 2:0.5',
    ]);
  });

  it('makes one only in the panes’ direction, while there are more than two then', () => {
    const two = row(0.5, 0.5);
    expect(at(two, 1, 2)).toEqual([
      '1:0.5 | 3:0.25 | 2:0.25',
      '1:0.5 | 2:0.25 | 3:0.25',
      null,
      null,
    ]);
    expect(at({ ...two, stacked: true }, 1, 1)).toEqual([
      null,
      null,
      '3:0.25 / 1:0.25 / 2:0.5',
      '1:0.25 / 3:0.25 / 2:0.5',
    ]);
    expect(at(row(0.25, 0.25, 0.25, 0.25), 1, 2)).toEqual([null, null, null, null]);
    expect(edgesFor(two, 2)).toEqual(PANE_EDGES);
    expect(edgesFor(two, 3)).toEqual(['left', 'right']);
    expect(edgesFor({ ...two, stacked: true }, 3)).toEqual(['top', 'bottom']);
  });

  it('takes a pane’s last tab there with its pane, and turns two', () => {
    const two = row(0.5, 0.5);
    // Already before the second one
    expect(edgeLayout(two, { from: 1, to: 2, edge: 'left', alone: true })?.layout).toBe(two);
    expect(at(two, 1, 2, true)).toEqual([
      '1:0.5 | 2:0.5',
      '2:0.75 | 1:0.25',
      '1:0.5 / 2:0.5',
      '2:0.5 / 1:0.5',
    ]);
    // Its room goes to the pane before it, as a closed one's does
    expect(at(row(0.125, 0.125, 0.25, 0.5), 3, 4, true).slice(0, 2)).toEqual([
      '1:0.125 | 2:0.125 | 3:0.25 | 4:0.5',
      '1:0.125 | 2:0.375 | 4:0.25 | 3:0.25',
    ]);
  });

  it('is at the nearest edge that makes one, in the outer quarter', () => {
    expect(edgeAt({ x: 0.1, y: 0.05 }, PANE_EDGES)).toBe('top');
    expect(edgeAt({ x: 0.1, y: 0.05 }, ['left', 'right'])).toBe('left');
    expect(edgeAt({ x: 0.8, y: 0.5 }, PANE_EDGES)).toBe('right');
    expect(edgeAt({ x: 0.5, y: 0.76 }, PANE_EDGES)).toBe('bottom');
    expect(edgeAt({ x: 0.3, y: 0.7 }, PANE_EDGES)).toBeUndefined();
    expect(edgeAt({ x: 0.5, y: 0.1 }, ['left', 'right'])).toBeUndefined();
  });

  it('covers the size the new pane has, the least one too', () => {
    const box = { width: 1000, height: 600 };
    expect(paneArea(row(0.5, 0.25, 0.25), 3, box)).toEqual({
      left: 750,
      top: 0,
      width: 250,
      height: 600,
    });
    expect(paneArea(row(0.9, 0.1), 2, box)).toEqual({ left: 780, top: 0, width: 220, height: 600 });
    expect(paneArea({ ...row(0.5, 0.5), stacked: true }, 2, box)).toEqual({
      ...{ left: 0, top: 300, width: 1000, height: 300 },
    });
  });
});

describe('pins stored in panes', () => {
  const SHEET = { doc: 'd', sheet: 's', level: '' };
  let pins: string[];
  let places: PanePlaces;
  let layout: PaneLayout;
  let there: string[];

  const device: PinsBackend = {
    scope: () => 'here',
    read: () => Promise.resolve([...pins]),
    write(_scope, _sheet, next) {
      pins = [...next];
      return Promise.resolve();
    },
    placesOf: () => places,
    writePlaces: (_scope, _sheet, next) => void (places = next),
  };
  const layouts: LayoutBackend = { read: () => layout, write: next => void (layout = next) };
  const live = (id: string) => there.includes(id);
  const settle = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  /** The window as the app starts with it */
  const start = () => new SidebarTabs(device, [], layouts);
  const strips = (tabs: SidebarTabs) =>
    tabs.state.layout.panes.map(({ id }) => {
      const { pinned = [], temporary = null, active = null } = tabs.state.panes[id] ?? {};
      return [...pinned, ...(temporary ? [`(${temporary})`] : [])]
        .map(tab => (tab.replace(/\W/g, '') === active ? `>${tab}` : tab))
        .join(' ');
    });

  beforeEach(() => {
    there = ['a', 'b', 'c', 'd'];
    layout = row(0.5, 0.5);
    pins = ['a', 'b', 'c..lock'];
    places = { b: 2, c: 2 };
  });

  it('come back in their panes, each on its first tab or the one it’s locked on', async () => {
    const tabs = start();
    tabs.show(SHEET, live);
    await settle();
    expect(strips(tabs)).toEqual(['>a', 'b >c']);
    expect(tabs.state.panes[2].locked).toBe(true);
    expect(tabs.state.panes[1].locked).toBe(false);
  });

  it('are in the first pane without one of their own, as a version without panes left them', async () => {
    pins = ['a', 'b', 'd'];
    places = { b: 4 };
    const tabs = start();
    tabs.show(SHEET, live);
    await settle();
    expect(strips(tabs)).toEqual(['>a b d', '']);
    // Only looked at: nothing is written
    expect(pins).toEqual(['a', 'b', 'd']);
    expect(places).toEqual({ b: 4 });
  });

  it('come in their pane when their monitor comes later, whichever pane is in use', async () => {
    there = ['a', 'c'];
    const tabs = start();
    tabs.show(SHEET, live);
    await settle();
    expect(strips(tabs)).toEqual(['>a', '>c']);
    expect(pins).toEqual(['a', 'b', 'c..lock']);
    there = ['a', 'b', 'c'];
    tabs.setLive(live);
    await settle();
    expect(strips(tabs)).toEqual(['>a', 'b >c']);
  });

  it('of a pane closed meanwhile come in the pane that took its place', async () => {
    there = ['a'];
    const tabs = start();
    tabs.show(SHEET, live);
    await settle();
    tabs.closePane(2);
    there = ['a', 'b'];
    tabs.setLive(live);
    await settle();
    expect(strips(tabs)).toEqual(['>a b']);
    expect(layout.panes).toEqual([{ id: 1, share: 1, had: [2] }]);
    // Right as it was stored
    expect(places).toEqual({ b: 2, c: 2 });
  });

  it('read after a selection of one of them give it its pane, not a second tab', async () => {
    const tabs = start();
    pins = ['a', 'b', 'c'];
    tabs.show(SHEET, live);
    tabs.follow('c');
    expect(strips(tabs)).toEqual(['>(c)', '']);
    await settle();
    expect(strips(tabs)).toEqual(['>a', 'b >c']);
  });

  it('read after the reader moved one stay where it was moved', async () => {
    const tabs = start();
    tabs.show(SHEET, live);
    tabs.choose('b');
    tabs.split('b', false);
    await settle();
    expect(strips(tabs)).toEqual(['>a', '>b', '>c']);
    expect(pins).toEqual(['a', 'b', 'c..lock']);
    expect(places).toEqual({ a: 1, b: 3, c: 2 });
  });

  it('read after a selection leave a locked pane’s view', async () => {
    const tabs = start();
    tabs.use(2);
    tabs.show(SHEET, live);
    tabs.follow('b');
    await settle();
    expect(strips(tabs)).toEqual(['>a', 'b >c']);
  });

  it('are at one pane again when the first closes, and a new pane starts without them', async () => {
    const tabs = start();
    tabs.show(SHEET, live);
    await settle();
    tabs.closePane(1);
    await settle();
    expect(strips(tabs)).toEqual(['a b >c']);
    expect(pins).toEqual(['a', 'b', 'c..lock']);
    const again = start();
    again.show(SHEET, live);
    await settle();
    again.split('a', true);
    expect(strips(again)).toEqual(['b >c', '>a']);
  });

  it('keep each chain level’s tabs in the panes, for the session', async () => {
    const tabs = start();
    tabs.show(SHEET, live);
    await settle();
    tabs.show({ ...SHEET, level: 'chain' }, live);
    tabs.follow('d');
    tabs.split('d', false);
    tabs.show(SHEET, live);
    expect(strips(tabs)).toEqual(['>a', '', 'b >c']);
    tabs.show({ ...SHEET, level: 'chain' }, live);
    expect(strips(tabs)).toEqual(['', '>d', '']);
    await settle();
    expect(pins).toEqual(['a', 'b', 'c..lock']);
  });
});
