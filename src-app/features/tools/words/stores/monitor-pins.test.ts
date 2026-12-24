/**
 * The pinned monitors on this device (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): which
 * sheets are kept, values that this version can't use, and several windows of the desktop app that
 * pin, unpin, close and lock tabs in the panel and in the sidebar's own window, on several sheets at
 * the same moment, by seeded random sequences.
 */
import { createPanePlacesStore } from '@features/node-canvas/monitor-sidebar/pane-places';
import { ONE_PANE, type PaneLayout } from '@features/node-canvas/monitor-sidebar/panes';
import { SidebarTabs } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import { NO_TABS } from '@features/node-canvas/monitor-sidebar/tab-model';
import { createDesktopStorage } from '@utils/store/desktop-storage';
import type { SettingsHost } from '@utils/store/settings';
import { desktopSettingsHost } from '@utils/store/settings/desktop-host';
import {
  createMonitorPinsStore,
  PANES_KEY,
  PINNED_SHEETS_MAX,
  PINS_KEY,
  pinsBackend,
  windowPinsBackend,
} from './monitor-pins';

type Stored = Record<string, { at: number; pins?: string[]; windowPins?: string[] }>;

/** The app's storage file, and windows on it whose writes take a while */
class Device {
  file: Record<string, string> = {};
  private stamp = 1;
  writeTime = () => 0;

  constructor(sheets?: Stored) {
    if (sheets) this.file[PINS_KEY] = JSON.stringify({ version: 1, sheets });
  }

  host(): SettingsHost & { shown: () => void } {
    let shown: () => void = () => undefined;
    let clock = 0;
    const storage = createDesktopStorage(
      { ...this.file },
      async (json, since) => {
        await new Promise(done => setTimeout(done, this.writeTime()));
        if (since !== undefined && since !== String(this.stamp))
          return { success: false, error: 'file-changed' };
        this.file = JSON.parse(json) as Record<string, string>;
        return { success: true, data: String(++this.stamp) };
      },
      {
        stamp: String(this.stamp),
        read: since =>
          since === String(this.stamp)
            ? { status: 'unchanged' }
            : { status: 'changed', storage: { ...this.file }, stamp: String(this.stamp) },
      }
    );
    const host = desktopSettingsHost(
      storage,
      reread => (shown = reread),
      () => (clock += 1000)
    );
    return Object.assign(host, { shown: () => shown() });
  }

  get sheets(): Stored {
    const raw = this.file[PINS_KEY];
    return raw === undefined ? {} : (JSON.parse(raw) as { sheets: Stored }).sheets;
  }
}

const settle = () => jest.advanceTimersByTimeAsync(1000);

beforeEach(() => jest.useFakeTimers({ now: 1_000_000 }));
afterEach(() => jest.useRealTimers());

describe('the sheets kept', () => {
  it('keeps the 100 last changed, the oldest going first', async () => {
    const device = new Device();
    const { setPins } = createMonitorPinsStore(device.host()).getState();
    const ids = Array.from({ length: PINNED_SHEETS_MAX + 3 }, (_, i) => `s${i}`);
    for (const id of ids) {
      setPins(id, 'panel', ['a']);
      jest.advanceTimersByTime(10);
      // Changed again and again, so never the oldest
      setPins('s0', 'panel', ['a', id]);
      jest.advanceTimersByTime(10);
    }
    await settle();
    expect(PINNED_SHEETS_MAX).toBe(100);
    expect(Object.keys(device.sheets).sort()).toEqual(['s0', ...ids.slice(4)].sort());
  });

  it('has no entry for a sheet without pins', async () => {
    const device = new Device({ kept: { at: 1, pins: ['a'] } });
    const { setPins } = createMonitorPinsStore(device.host()).getState();
    setPins('s', 'panel', ['a']);
    await settle();
    expect(Object.keys(device.sheets)).toEqual(['kept', 's']);
    setPins('s', 'panel', []);
    await settle();
    expect(device.sheets).toEqual({ kept: { at: 1, pins: ['a'] } });
  });

  it('has one entry for the pins of both places, which stays while one of them has any', async () => {
    const device = new Device();
    const store = createMonitorPinsStore(device.host());
    const panel = pinsBackend(store);
    const own = pinsBackend(store, 'window');
    await panel.write('words', 's', ['a']);
    await own.write('words', 's', ['b..lock']);
    await settle();
    const at = expect.any(Number) as number;
    expect(device.sheets).toEqual({ s: { at, pins: ['a'], windowPins: ['b..lock'] } });
    await panel.write('words', 's', []);
    await settle();
    expect(device.sheets).toEqual({ s: { at, windowPins: ['b..lock'] } });
    await expect(panel.read('words', 's')).resolves.toBeNull();
    await expect(own.read('words', 's')).resolves.toEqual(['b..lock']);
    await own.write('words', 's', []);
    await settle();
    expect(device.sheets).toEqual({});
  });

  it('has the panes of the window’s pins in a key of their own', async () => {
    const device = new Device({ t: { at: 1, pins: ['c'] } });
    const host = device.host();
    const own = windowPinsBackend(
      createMonitorPinsStore(host),
      createPanePlacesStore(PANES_KEY, host)
    );
    await own.write('words', 's', ['a', 'b']);
    await settle();
    const { [PINS_KEY]: pins } = device.file;
    own.writePlaces?.('words', 's', { a: 1, b: 2 });
    await settle();
    expect(device.file[PINS_KEY]).toBe(pins);
    expect(own.placesOf?.('words', 's')).toEqual({ a: 1, b: 2 });
    expect(own.placesOf?.('words', 't')).toEqual({});
  });

  it('writes nothing until something is pinned', async () => {
    const device = new Device();
    const backend = pinsBackend(createMonitorPinsStore(device.host()));
    await expect(backend.read('words', 's')).resolves.toBeNull();
    await settle();
    expect(device.file).toEqual({});
  });
});

describe('values this version did not write', () => {
  it.each([
    ['no time', { pins: ['a'] }],
    ['a time that is no number', { at: 'now', pins: ['a'] }],
    ['no pins', { at: 1 }],
    ['an empty list', { at: 1, pins: [] }],
    ['a pin that is no text', { at: 1, pins: ['a', 5] }],
    ['a pin of the window’s that is no text', { at: 1, pins: ['a'], windowPins: [5] }],
    ['a list', ['a']],
    ['nothing', null],
  ])('leaves out an entry with %s, and keeps the others', async (_name, entry) => {
    const device = new Device({ bad: entry as never, good: { at: 2, pins: ['b..lock'] } });
    const backend = pinsBackend(createMonitorPinsStore(device.host()));
    await expect(backend.read('words', 'bad')).resolves.toBeNull();
    await expect(backend.read('words', 'good')).resolves.toEqual(['b..lock']);
  });

  it('reads a newer version’s value, and keeps what an entry has more', async () => {
    const device = new Device();
    const newer = { at: 1, pins: ['a'], width: 300 };
    device.file[PINS_KEY] = JSON.stringify({ version: 9, sheets: { s: newer, t: newer }, more: 1 });
    const { setPins } = createMonitorPinsStore(device.host()).getState();
    setPins('s', 'panel', ['a', 'b']);
    await settle();
    expect(device.sheets).toEqual({ s: { ...newer, at: 1_000_000, pins: ['a', 'b'] }, t: newer });
  });

  it('starts without pins from a value it cannot read, and puts that value aside', async () => {
    const device = new Device();
    device.file[PINS_KEY] = '{"sheets":[]}';
    const { setPins } = createMonitorPinsStore(device.host()).getState();
    setPins('s', 'panel', ['a']);
    await settle();
    expect(Object.keys(device.sheets)).toEqual(['s']);
    const aside = Object.keys(device.file).find(key => key.startsWith(`${PINS_KEY}.unreadable.`));
    expect(device.file[aside ?? '']).toBe('{"sheets":[]}');
  });
});

describe('several windows at the same moment', () => {
  const SHEETS = ['s1', 's2', 's3', 's4', 's5'];
  const MONITORS = ['a', 'b', 'c', 'd'];
  const ACTIONS = ['choose', 'pin', 'pin', 'unpin', 'close', 'lock', 'unlock'] as const;

  function random(seed: number) {
    let a = seed;
    return (n: number) => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % n;
    };
  }

  /** What was done to the panes, and how many there were */
  const changes = new Set<string>();

  const panesOf = (count: number): PaneLayout => ({
    stacked: false,
    panes: Array.from({ length: count }, (_, i) => ({ id: i + 1, share: 1 / count })),
  });

  /** The layout is a window's own from its start on */
  const open = (device: Device, layout: PaneLayout = ONE_PANE) => {
    const host = device.host();
    const store = createMonitorPinsStore(host);
    const own = windowPinsBackend(store, createPanePlacesStore(PANES_KEY, host));
    const places = {
      pins: new SidebarTabs(pinsBackend(store)),
      windowPins: new SidebarTabs(own, [], { read: () => layout, write: () => undefined }),
    };
    const show = (sheet: string) => {
      for (const tabs of Object.values(places))
        tabs.show({ doc: '1', sheet, level: '' }, id => MONITORS.includes(id));
    };
    return { places, show, shown: host.shown };
  };
  /** What a place's tabs are, as they'd be stored */
  const pinsOf = ({ state }: SidebarTabs) =>
    state.layout.panes.flatMap(pane => {
      const { pinned, active, locked } = state.panes[pane.id] ?? NO_TABS;
      return pinned.map(id => (locked && id === active ? `${id}..lock` : id));
    });
  const idsOf = (pins: readonly string[] = []) => pins.map(pin => pin.replace('..lock', '')).sort();

  it('a pane closed writes back no pins that another window changed since', async () => {
    const device = new Device({ b1: { at: 1, windowPins: ['m', 'n'] } });
    device.file[PANES_KEY] = JSON.stringify({
      version: 1,
      sheets: { b1: { at: 1, panes: { m: 1, n: 2 } } },
    });
    const [one, other] = [open(device, panesOf(2)), open(device, panesOf(2))];
    const all = () => true;
    for (const w of [one, other])
      for (const tabs of Object.values(w.places))
        tabs.show({ doc: '1', sheet: 'b1', level: '' }, all);
    await settle();
    other.places.pins.choose('p');
    other.places.pins.pin('p');
    other.places.windowPins.choose('q');
    other.places.windowPins.pin('q');
    await settle();
    const { b1 } = device.sheets;
    expect(b1).toMatchObject({ pins: ['p'], windowPins: ['m', 'q', 'n'] });
    one.places.windowPins.closePane(2);
    await settle();
    expect(device.sheets).toEqual({ b1 });

    // Nor a tab of its own pinned after it, of the panel's
    one.places.windowPins.choose('z');
    one.places.windowPins.pin('z');
    await settle();
    expect(device.sheets.b1).toMatchObject({ pins: ['p'], windowPins: ['m', 'n', 'z'] });
  });

  it.each(Array.from({ length: 8 }, (_, i) => 0x7135 + i * 7919))('seed %i', async seed => {
    const next = random(seed);
    // Nearly full, so that new sheets push out the oldest
    const old = Array.from({ length: PINNED_SHEETS_MAX - 2 }, (_, i) => `old${i}`);
    const expected: Stored = Object.fromEntries(old.map((id, i) => [id, { at: i, pins: ['x'] }]));
    const device = new Device(expected);
    device.writeTime = () => next(20);
    const windows = [2, 3, 4].map(count => open(device, panesOf(count)));
    const log: string[] = [];

    for (let step = 0; step < 12; step++) {
      // Each window on a sheet of its own this time: of two that change one, the last is right
      const order = [...SHEETS].sort(() => next(3) - 1);
      windows.forEach((w, i) => {
        w.shown();
        w.show(order[i]);
      });
      await settle();
      const at = Date.now();
      windows.forEach((w, i) => {
        for (let n = 1 + next(3); n > 0; n--) {
          const place = next(2) ? 'pins' : 'windowPins';
          const tabs = w.places[place];
          const { panes } = tabs.state.layout;
          tabs.use(panes[next(panes.length)].id);
          const before = pinsOf(tabs).join();
          const action = ACTIONS[next(ACTIONS.length)];
          const id = MONITORS[next(MONITORS.length)];
          if (action === 'pin') tabs.choose(id);
          if (action === 'lock' || action === 'unlock') tabs.setLocked(action === 'lock');
          else tabs[action](id);
          const pins = pinsOf(tabs);
          log.push(`window ${i} on ${order[i]}, ${place}: ${action} ${id} → ${pins.join()}`);
          if (pins.join() === before) continue;
          const entry = { ...expected[order[i]], at };
          if (pins.length) entry[place] = pins;
          else delete entry[place];
          delete expected[order[i]];
          if (entry.pins ?? entry.windowPins) expected[order[i]] = entry;
        }
      });
      await settle();
      // The panes changed in one of them, which doesn't know what the others have done since: no pin
      // of any sheet comes or goes, but for the tab taken along
      const w = windows[next(windows.length)];
      const own = w.places.windowPins;
      const { panes } = own.state.layout;
      const known = own.sessionPins();
      const before = device.sheets;
      const there = idsOf(pinsOf(own));
      const id = there.length ? there[next(there.length)] : MONITORS[0];
      const change = (['split', 'split', 'move', 'closePane'] as const)[next(4)];
      if (change === 'split') own.split(id, false);
      else if (change === 'move') own.move(id, next(2) ? 1 : -1);
      else own.closePane(panes[next(panes.length)].id);
      await settle();
      log.push(`window ${windows.indexOf(w)}: ${change} ${id}`);
      const now = device.sheets;
      changes.add(`${change} ${panes.length}`);
      for (const sheet of SHEETS) {
        const was = idsOf(before[sheet]?.windowPins);
        const more = idsOf(own.sessionPins()[sheet]).filter(
          pin => !idsOf(known[sheet]).includes(pin) && !was.includes(pin)
        );
        expect({ log, sheet, pins: idsOf(now[sheet]?.windowPins) }).toEqual({
          ...{ log, sheet },
          pins: [...was, ...more].sort(),
        });
        expect({ log, sheet, pins: now[sheet]?.pins }).toEqual({
          ...{ log, sheet },
          pins: before[sheet]?.pins,
        });
        if (now[sheet]) expected[sheet] = now[sheet];
      }
      // A window that adds a sheet doesn't know yet of the one another takes away, so the oldest may go
      // for it: only from the oldest on, and one a window at most
      const stored = Object.keys(device.sheets);
      const had = old.filter(id => id in expected);
      const kept = had.filter(id => stored.includes(id));
      const room = PINNED_SHEETS_MAX - SHEETS.filter(id => id in expected).length;
      expect(kept).toEqual(had.slice(had.length - kept.length));
      expect(kept.length).toBeLessThanOrEqual(room);
      expect(kept.length).toBeGreaterThanOrEqual(Math.min(had.length, room) - windows.length);
      for (const id of had) if (!kept.includes(id)) delete expected[id];
      if (JSON.stringify(sorted(device.sheets)) !== JSON.stringify(sorted(expected)))
        throw new Error(
          `${log.join('\n')}\nstored ${JSON.stringify(news(device.sheets))}\nexpected ${JSON.stringify(news(expected))}`
        );
    }

    // The app started again shows what is stored
    const fresh = open(device);
    for (const sheet of SHEETS) {
      fresh.show(sheet);
      await settle();
      for (const place of ['pins', 'windowPins'] as const)
        expect(idsOf(pinsOf(fresh.places[place]))).toEqual(idsOf(expected[sheet]?.[place]));
      expect(pinsOf(fresh.places.pins)).toEqual(expected[sheet]?.pins ?? []);
    }
  });

  it('did each thing with the panes, with one to four of them', () => {
    expect([...changes].sort()).toEqual(
      ['closePane', 'move', 'split'].flatMap(change => [1, 2, 3, 4].map(n => `${change} ${n}`))
    );
  });

  const sorted = (sheets: Stored) =>
    Object.entries(sheets)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([id, { at, pins, windowPins }]) => [id, at, pins, windowPins]);
  const news = (sheets: Stored) => sorted(sheets).filter(([id]) => !String(id).startsWith('old'));
});
