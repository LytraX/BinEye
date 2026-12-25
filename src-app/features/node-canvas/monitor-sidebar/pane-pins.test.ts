/**
 * What the panes of the sidebar's window do to the pins of a document's sheets: of two BinEyes on one
 * device neither writes back what the other changed, a pin whose monitor isn't on the sheet stays, a
 * pane closes with the last tab the document has in it, and a lock goes with its tab
 */
import { PANES_MAX, type PaneLayout, type PanePlaces } from './panes';
import { SidebarTabs, type PinsBackend } from './sidebar-store';
import { editorTab } from './tab-model';

const SHEETS = ['s1', 's2', 's3'];
const MONITORS = ['a', 'b', 'c', 'd', 'e'];
const sheet = (name: string, level = '', doc = 'd') => ({ doc, sheet: name, level });

let pins: Record<string, readonly string[]>;
let places: Record<string, PanePlaces>;
let layout: PaneLayout;
let monitors: string[];
/** What the sheets' backend can tell at once of a sheet that isn't shown yet */
let tells: Partial<PinsBackend>;
let writes: string[];

const live = (id: string) => monitors.includes(id);
const settle = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

/** BinEye started: its tabs, on what the device has */
function start(): SidebarTabs {
  const backend: PinsBackend = {
    scope: () => 'here',
    read: (_scope, name) => Promise.resolve(pins[name] ?? null),
    write(_scope, name, next) {
      writes.push(name);
      pins[name] = [...next];
      return Promise.resolve();
    },
    placesOf: (_scope, name) => places[name] ?? {},
    writePlaces: (_scope, name, next) => void (places[name] = next),
    sheets: () => SHEETS,
    ...tells,
  };
  return new SidebarTabs(backend, [], {
    read: () => layout,
    write: next => void (layout = next),
  });
}
async function show(tabs: SidebarTabs, ...at: Parameters<typeof sheet>) {
  tabs.show(sheet(...at), live);
  await settle();
}
/** Each pane's tabs: the one shown after a `>`, `!` where it's locked, the temporary one in brackets */
const strips = ({ state }: SidebarTabs) =>
  state.layout.panes.map(({ id }) => {
    const { pinned, temporary, active, locked } = { ...state.panes[id] };
    return [...(pinned ?? []), ...(temporary ? [temporary] : [])]
      .map(tab => {
        const name = tab === temporary ? `(${tab})` : tab;
        return tab === active ? `${locked ? '!' : '>'}${name}` : name;
      })
      .join(' ');
  });
/** The strips BinEye starts with on a sheet */
async function startedOn(name: string) {
  const tabs = start();
  await show(tabs, name);
  return strips(tabs);
}
const ids = (tabs: SidebarTabs) => tabs.state.layout.panes.map(pane => pane.id);

beforeEach(() => {
  pins = {};
  places = {};
  writes = [];
  monitors = [...MONITORS];
  tells = {};
  layout = {
    stacked: false,
    panes: [
      { id: 1, share: 0.5 },
      { id: 2, share: 0.5 },
    ],
  };
});

describe('two BinEyes on one device', () => {
  it('closing a pane leaves what the other pinned on a sheet that isn’t shown', async () => {
    pins = { s1: ['d'], s2: ['a', 'b'] };
    places = { s2: { a: 1, b: 2 } };
    const one = start();
    await show(one, 's2');
    await show(one, 's1');
    const other = start();
    await show(other, 's2');
    other.use(2);
    other.choose('c');
    other.pin('c');
    await settle();
    expect(pins.s2).toEqual(['a', 'b', 'c']);
    writes = [];
    one.closePane(2);
    await settle();
    expect(writes).toEqual([]);
    expect(await startedOn('s2')).toEqual(['>a b c']);
  });

  it.each([
    ['a pane closed', (tabs: SidebarTabs) => tabs.closePane(2)],
    ['a tab split off', (tabs: SidebarTabs) => tabs.split('a', false)],
    ['a tab moved', (tabs: SidebarTabs) => tabs.move('a', 1)],
    ['a new order', (tabs: SidebarTabs) => tabs.place('b', 1, 0)],
    ['a tab put at a place of another pane', (tabs: SidebarTabs) => tabs.place('a', 2, 0)],
    ['a tab dropped at an edge', (tabs: SidebarTabs) => tabs.dropAtEdge('a', 2, 'right')],
  ])('%s leaves what the other pinned on the sheet shown', async (_name, change) => {
    pins = { s1: ['a', 'b', 'e'] };
    places = { s1: { a: 1, b: 1, e: 2 } };
    const one = start();
    await show(one, 's1');
    const other = start();
    await show(other, 's1');
    other.unpin('b');
    other.close('b');
    other.choose('c');
    other.pin('c');
    other.setLocked(true, 2);
    await settle();
    expect(pins.s1).toEqual(['a', 'c', 'e..lock']);
    change(one);
    await settle();
    expect([...pins.s1].sort()).toEqual(['a', 'c', 'e..lock']);
  });

  it('a new order is written, with what the other pinned after the one it followed', async () => {
    pins = { s1: ['a', 'b', 'd'] };
    layout = { stacked: false, panes: [{ id: 1, share: 1 }] };
    const one = start();
    await show(one, 's1');
    const other = start();
    await show(other, 's1');
    other.choose('c');
    other.pin('c');
    other.unpin('b');
    other.close('b');
    await settle();
    expect(pins.s1).toEqual(['a', 'd', 'c']);
    one.place('d', 1, 0);
    await settle();
    expect(strips(one)).toEqual(['d >a b']);
    expect(pins.s1).toEqual(['d', 'c', 'a']);
    // One pane: nothing is stored of the panes
    expect(places).toEqual({});
  });

  it('the pins of one pane stay in it with a new pane before it', async () => {
    layout = { stacked: false, panes: [{ id: 1, share: 1 }] };
    pins = { s1: ['a', 'b'], s2: ['c'] };
    const one = start();
    await show(one, 's1');
    one.dropAtEdge('b', 1, 'left');
    await show(one, 's2');
    expect(ids(one)).toEqual([2, 1]);
    expect(strips(one)).toEqual(['', '>c']);
    expect(await startedOn('s2')).toEqual(['', '>c']);
  });

  it('they stay in the pane that got that one’s tabs, however many closed', async () => {
    layout = { stacked: false, panes: [{ id: 1, share: 1 }] };
    pins = { s1: ['a', 'b'], s2: ['c'] };
    const one = start();
    await show(one, 's1');
    for (let i = 0; i < 60; i++) {
      one.dropAtEdge('b', ids(one)[0], 'left');
      one.closePane(ids(one)[1]);
    }
    one.dropAtEdge('b', ids(one)[0], 'left');
    await show(one, 's2');
    expect(strips(one)).toEqual(['', '>c']);
  });

  describe('the tab that edits a node', () => {
    const EDITOR = editorTab('n');
    /** Two BinEyes on a sheet, its panes locked; the second then unlocks the first and pins one monitor more */
    async function two() {
      monitors.push(EDITOR);
      pins = { s1: ['a..lock', 'b..lock'] };
      places = { s1: { a: 1, b: 2 } };
      const one = start();
      await show(one, 's1');
      return {
        one,
        otherPins: async (id: string) => {
          const other = start();
          await show(other, 's1');
          other.setLocked(false);
          other.choose(id);
          other.pin(id);
          await settle();
          expect(pins.s1).toContain(id);
        },
      };
    }

    it('opened in a locked pane leaves what the other pinned', async () => {
      const { one, otherPins } = await two();
      await otherPins('c');
      one.choose(EDITOR);
      await settle();
      expect(strips(one)).toEqual([`a !${EDITOR}`, '!b']);
      expect([...pins.s1].sort()).toEqual(['a', 'b..lock', 'c']);
      expect(Object.keys(places.s1).sort()).toEqual(['a', 'b', 'c']);
    });

    it.each([
      ['closed', (tabs: SidebarTabs) => tabs.close(EDITOR)],
      [
        'gone with its node',
        (tabs: SidebarTabs) => {
          monitors = MONITORS;
          tabs.setLive(live);
        },
      ],
    ])('%s, leaves the lock and what the other pinned', async (_name, end) => {
      const { one, otherPins } = await two();
      one.choose(EDITOR);
      await settle();
      await otherPins('c');
      end(one);
      await settle();
      expect(strips(one)).toEqual(['!a', '!b']);
      expect([...pins.s1].sort()).toEqual(['a', 'b..lock', 'c']);
    });

    it('opened and closed over a locked tab gives that one back, whatever is beside it', async () => {
      const { one } = await two();
      one.closePane(2);
      await settle();
      expect(strips(one)).toEqual(['!a b']);
      one.choose(EDITOR);
      await settle();
      expect(pins.s1).toEqual(['a..lock', 'b']);
      one.close(EDITOR);
      await settle();
      expect(strips(one)).toEqual(['!a b']);
      expect(pins.s1).toEqual(['a..lock', 'b']);
    });

    it('the lock taken with an editor alone in its pane goes with it', async () => {
      const { one } = await two();
      one.choose(EDITOR);
      one.split(EDITOR, false);
      const made = one.state.layout.panes[1].id;
      one.setLocked(true, made);
      await settle();
      expect(strips(one)).toEqual(['!a', `!${EDITOR}`, '!b']);
      one.closePane(made);
      await settle();
      expect(strips(one)).toEqual([`!a ${EDITOR}`, '!b']);
      expect(pins.s1).toEqual(['a..lock', 'b..lock']);
    });

    it('split off, moved and closed leaves the stored pins as they were', async () => {
      const { one } = await two();
      one.setLocked(false, 1);
      one.choose(EDITOR);
      one.split(EDITOR, false);
      one.move(EDITOR, 1);
      await settle();
      expect(strips(one)).toEqual(['>a', `b !${EDITOR}`]);
      one.close(EDITOR);
      await settle();
      expect(strips(one)).toEqual(['>a', '!b']);
      expect(pins.s1).toEqual(['a', 'b..lock']);
      expect(places.s1).toEqual({ a: 1, b: 2 });
    });
  });

  it('a temporary tab that a closed pane pins on another sheet is added to what is there now', async () => {
    pins = { s1: ['d'], s2: ['a', 'b'] };
    places = { s2: { a: 1, b: 2 } };
    const one = start();
    await show(one, 's2');
    one.follow('c');
    one.use(2);
    one.follow('e');
    expect(strips(one)).toEqual(['a >(c)', 'b >(e)']);
    await show(one, 's1');
    pins.s2 = ['b', 'd'];
    one.closePane(2);
    await settle();
    expect(pins.s2).toEqual(['b', 'd', 'e']);
  });
});

it('a lock that goes with a closed pane doesn’t bring back a pin the other BinEye took away', async () => {
  pins = { s1: ['d'], s2: ['a', 'b..lock', 'c'] };
  places = { s2: { a: 1, b: 2, c: 2 } };
  const one = start();
  await show(one, 's2');
  await show(one, 's1');
  pins.s2 = ['a', 'c'];
  one.closePane(2);
  await settle();
  expect(pins.s2).toEqual(['a', 'c']);
});

describe('a pin whose monitor isn’t on the sheet', () => {
  beforeEach(() => {
    pins = { s1: ['a', 'gone', 'b', 'c'] };
    places = { s1: { a: 1, gone: 1, b: 1, c: 2 } };
  });

  it.each([
    ['a pane closed', (tabs: SidebarTabs) => tabs.closePane(2), ['a', 'gone', 'b', 'c']],
    ['a tab split off', (tabs: SidebarTabs) => tabs.split('a', false), ['b', 'gone', 'a', 'c']],
    ['a tab moved', (tabs: SidebarTabs) => tabs.move('a', 1), ['b', 'gone', 'c', 'a']],
  ])('stays with %s', async (_name, change, stored) => {
    const tabs = start();
    await show(tabs, 's1');
    change(tabs);
    await settle();
    expect([...pins.s1].sort()).toEqual([...stored].sort());
    expect(pins.s1.filter(id => id !== 'gone')).toEqual(stored.filter(id => id !== 'gone'));
    monitors.push('gone');
    const again = await startedOn('s1');
    tabs.setLive(live);
    await settle();
    expect(strips(tabs).map(tabsOf)).toEqual(again.map(tabsOf));
    expect(again[0]).toContain('gone');
  });

  it('goes when the reader pins another', async () => {
    const tabs = start();
    await show(tabs, 's1');
    tabs.choose('d');
    tabs.pin('d');
    await settle();
    expect(pins.s1).toEqual(['a', 'b', 'd', 'c']);
  });

  it('comes locked in the pane that got its own one, closed with another sheet shown', async () => {
    pins = { s1: ['a', 'gone..lock'] };
    places = { s1: { a: 1, gone: 3 } };
    layout = { stacked: false, panes: [1, 2, 3].map(id => ({ id, share: 1 / 3 })) };
    const tabs = start();
    await show(tabs, 's1');
    await show(tabs, 's2');
    tabs.closePane(3);
    await show(tabs, 's1');
    monitors.push('gone');
    tabs.setLive(live);
    await settle();
    expect(strips(tabs)).toEqual(['>a', '!gone']);
    expect(pins.s1).toEqual(['a', 'gone..lock']);
  });

  it('comes locked beside the tabs of its own pane, closed with another sheet shown', async () => {
    pins = { s1: ['a', 'b', 'd', 'gone..lock'] };
    places = { s1: { a: 1, b: 2, d: 3, gone: 3 } };
    layout = { stacked: false, panes: [1, 2, 3].map(id => ({ id, share: 1 / 3 })) };
    const tabs = start();
    await show(tabs, 's1');
    await show(tabs, 's2');
    tabs.closePane(3);
    await show(tabs, 's1');
    expect(strips(tabs)).toEqual(['>a', '>b d']);
    monitors.push('gone');
    tabs.setLive(live);
    await settle();
    expect(strips(tabs)).toEqual(['>a', 'b d !gone']);
  });

  it('takes no tab that was chosen before the pins were read, in a pane closed since', async () => {
    pins = { s1: ['a', 'gone'] };
    places = { s1: { a: 1, gone: 2 } };
    layout = { stacked: false, panes: [1, 2, 3].map(id => ({ id, share: 1 / 3 })) };
    const tabs = start();
    tabs.use(3);
    tabs.show(sheet('s1'), live);
    tabs.follow('c');
    await settle();
    expect(strips(tabs)).toEqual(['>a', '', '>(c)']);
    await show(tabs, 's2');
    tabs.closePane(3);
    await show(tabs, 's1');
    expect(strips(tabs)).toEqual(['>a', '>(c)']);
    monitors.push('gone');
    tabs.setLive(live);
    await settle();
    expect(strips(tabs)[1]).toContain('(c)');
    expect(strips(tabs)[1]).toContain('gone');
  });

  it('doesn’t take the lock of the tab beside it', async () => {
    pins = { s1: ['gone..lock', 'a', 'b..lock'] };
    places = { s1: { gone: 1, a: 1, b: 1 } };
    expect(await startedOn('s1')).toEqual(['a !b', '']);
    expect(pins.s1).toEqual(['gone..lock', 'a', 'b..lock']);
  });
});

const tabsOf = (strip: string) => strip.replace(/[>!]/g, '').split(' ').sort().join(' ');

describe('a pane left without a tab', () => {
  it('stays while another sheet has one in it, and goes with the last', async () => {
    const tabs = start();
    await show(tabs, 's1');
    tabs.choose('a');
    await show(tabs, 's2');
    tabs.use(2);
    tabs.choose('b');
    await show(tabs, 's1');
    tabs.move('a', 1);
    // The one it left has no tab on any sheet
    expect(ids(tabs)).toEqual([2]);
    tabs.split('a', false);
    expect(strips(tabs)).toEqual(['', '>a']);
    tabs.move('a', -1);
    expect(strips(tabs)).toEqual(['>a']);
    tabs.split('a', false);
    await show(tabs, 's2');
    expect(strips(tabs)).toEqual(['>(b)', '']);
    tabs.close('b');
    expect(strips(tabs)).toEqual(['']);
    await show(tabs, 's1');
    expect(strips(tabs)).toEqual(['>a']);
  });

  it('stays while a chain on the sheet has one in it', async () => {
    const tabs = start();
    await show(tabs, 's1', 'chain');
    tabs.use(2);
    tabs.choose('b');
    await show(tabs, 's1');
    tabs.use(2);
    tabs.choose('a');
    tabs.close('a');
    expect(strips(tabs)).toEqual(['', '']);
    await show(tabs, 's1', 'chain');
    tabs.close('b');
    expect(strips(tabs)).toEqual(['']);
  });

  it.each<[string, () => Partial<PinsBackend>]>([
    ['the panes of its pins', () => ({})],
    ['its pins', () => ({ pinsNow: (_scope, name) => pins[name] ?? [] })],
  ])('stays for a sheet not shown yet that has %s there', async (_name, more) => {
    tells = more();
    pins = { s1: ['a'], s2: ['b..lock'] };
    places = { s1: { a: 2 }, s2: { b: 2 } };
    const tabs = start();
    await show(tabs, 's1');
    tabs.close('a');
    expect(strips(tabs)).toEqual(['', '']);
    await show(tabs, 's2');
    expect(strips(tabs)).toEqual(['', '!b']);
    tabs.close('b');
    expect(ids(tabs)).toEqual([1]);
  });

  it('goes whatever another document has, or a sheet that was deleted', async () => {
    pins = { s1: ['a'], gone: ['c'] };
    places = { s1: { a: 2 }, gone: { c: 2 } };
    const tabs = start();
    await show(tabs, 's1', '', 'other');
    tabs.use(2);
    tabs.choose('b');
    await show(tabs, 'gone');
    await show(tabs, 's1');
    tabs.close('a');
    expect(ids(tabs)).toEqual([1]);
  });

  it('goes by Close pane whatever the other sheets have', async () => {
    pins = { s1: ['a'], s2: ['b'] };
    places = { s1: { a: 1 }, s2: { b: 2 } };
    const tabs = start();
    await show(tabs, 's1');
    tabs.closePane(2);
    await show(tabs, 's2');
    expect(strips(tabs)).toEqual(['>b']);
  });
});

describe('a lock', () => {
  const locked = async () => {
    pins = { s1: ['a', 'b..lock', 'c'] };
    places = { s1: { a: 1, b: 1, c: 2 } };
    const tabs = start();
    await show(tabs, 's1');
    expect(strips(tabs)).toEqual(['a !b', '>c']);
    return tabs;
  };

  it('goes with its tab split off, and the old pane is free', async () => {
    const tabs = await locked();
    tabs.split('b', false);
    expect(strips(tabs)).toEqual(['>a', '!b', '>c']);
    await settle();
    expect(pins.s1).toEqual(['a', 'b..lock', 'c']);
    tabs.follow('d');
    expect(strips(tabs)).toEqual(['a >(d)', '!b', '>c']);
    expect(await startedOn('s1')).toEqual(['>a', '!b', '>c']);
  });

  it('goes with its tab moved', async () => {
    const tabs = await locked();
    tabs.move('b', 1);
    expect(strips(tabs)).toEqual(['>a', 'c !b']);
    await settle();
    expect(pins.s1).toEqual(['a', 'c', 'b..lock']);
  });

  it('of the target stays there, on the tab that came', async () => {
    const tabs = await locked();
    tabs.move('c', -1);
    expect(strips(tabs)).toEqual(['a b !c']);
  });

  it('stays where it is when another tab goes', async () => {
    const tabs = await locked();
    tabs.move('a', 1);
    expect(strips(tabs)).toEqual(['!b', 'c >a']);
  });

  it('holds a tab put in a new order before the sheet’s pins are read', async () => {
    pins = { s1: ['b..lock', 'c'] };
    const tabs = start();
    tabs.show(sheet('s1'), live);
    tabs.follow('a');
    tabs.place('a', 1, 0);
    await settle();
    expect(strips(tabs)).toEqual(['b c !a', '']);
  });

  it('goes with its tab moved before the sheet’s pins are read', async () => {
    pins = { s1: ['a', 'b..lock', 'c'] };
    places = { s1: { a: 1, b: 1, c: 2 } };
    const tabs = start();
    tabs.show(sheet('s1'), live);
    tabs.choose('b');
    tabs.move('b', 1);
    await settle();
    const all = strips(tabs).join('|');
    expect(all).toContain('!b');
    expect(all.match(/!/g)).toHaveLength(1);
  });
});

it('a pane’s number isn’t used again, so another sheet’s pins are where they were', async () => {
  pins = { s1: ['a', 'b'], s2: ['c', 'd'] };
  places = { s1: { a: 1, b: 2 }, s2: { c: 1, d: 2 } };
  const tabs = start();
  await show(tabs, 's1');
  tabs.closePane(2);
  tabs.split('b', false);
  expect(ids(tabs)).toEqual([1, 3]);
  await settle();
  expect(await startedOn('s1')).toEqual(['>a', '>b']);
  // Its pane was closed: with the one that got its tabs, not in the new one
  expect(await startedOn('s2')).toEqual(['>c d', '']);
  expect(places.s2).toEqual({ c: 1, d: 2 });
  for (let i = 0; i < 80; i++) {
    tabs.closePane(ids(tabs)[1]);
    tabs.split('b', false);
  }
  expect(ids(tabs).length).toBeLessThanOrEqual(PANES_MAX);
  expect(layout.panes[0].had?.length).toBe(50);
});

it.each(['read', 'write'] as const)(
  'a pin whose %s failed is stored with the next change',
  async step => {
    pins = { s1: ['a', 'b'] };
    let fails = false;
    tells = {
      read: (_scope, name) =>
        fails && step === 'read'
          ? Promise.reject(new Error('busy'))
          : Promise.resolve(pins[name] ?? null),
      write(_scope, name, next) {
        if (fails && step === 'write') return Promise.reject(new Error('busy'));
        pins[name] = [...next];
        return Promise.resolve();
      },
    };
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    const tabs = start();
    await show(tabs, 's1');
    tabs.follow('c');
    fails = true;
    tabs.split('c', false);
    await settle();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    expect(pins.s1).toEqual(['a', 'b']);
    fails = false;
    tabs.move('a', 1);
    await settle();
    expect([...pins.s1].sort()).toEqual(['a', 'b', 'c']);
  }
);
