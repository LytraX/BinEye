/**
 * The pinned monitors on this device (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): which
 * sheets are kept, values that this version can't use, and several windows of the desktop app that
 * pin, unpin, close and lock tabs in the panel and in the sidebar's own window, on several sheets at
 * the same moment, by seeded random sequences.
 */
import { SidebarTabs } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import { createDesktopStorage } from '@utils/store/desktop-storage';
import type { SettingsHost } from '@utils/store/settings';
import { desktopSettingsHost } from '@utils/store/settings/desktop-host';
import { createMonitorPinsStore, PINNED_SHEETS_MAX, PINS_KEY, pinsBackend } from './monitor-pins';

type Stored = Record<
  string,
  { at: number; pins?: string[]; windowPins?: string[]; windowPanes?: unknown }
>;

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

  it('has the panes of the window’s pins with them, and none without', async () => {
    const device = new Device({
      t: { at: 1, windowPins: ['c', 'd'], windowPanes: { c: 2, d: 3 } },
    });
    const own = pinsBackend(createMonitorPinsStore(device.host()), 'window');
    await own.write('words', 's', ['a', 'b'], { b: 2 });
    await settle();
    expect(device.sheets.s).toMatchObject({ windowPins: ['a', 'b'], windowPanes: { b: 2 } });
    const again = pinsBackend(createMonitorPinsStore(device.host()), 'window');
    expect(again.placesOf?.('words', 's')).toEqual({ b: 2 });
    expect(again.placesOf?.('words', 'other')).toEqual({});

    // On every sheet there is; one that has none left has no field for them
    again.changePlaces?.(places =>
      Object.fromEntries(Object.entries(places).filter(([id]) => id === 'd'))
    );
    await settle();
    expect(device.sheets.s).toEqual({ at: expect.any(Number) as number, windowPins: ['a', 'b'] });
    expect(device.sheets.t).toEqual({ at: 1, windowPins: ['c', 'd'], windowPanes: { d: 3 } });
    await again.write('words', 't', []);
    await settle();
    expect(Object.keys(device.sheets)).toEqual(['s']);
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

  it('reads the pins of an entry whose panes it cannot read, all in the first pane', async () => {
    for (const windowPanes of ['x', null, [2], { a: 'x', b: 9 }]) {
      const device = new Device({ s: { at: 1, windowPins: ['a', 'b'], windowPanes } });
      const own = pinsBackend(createMonitorPinsStore(device.host()), 'window');
      await expect(own.read('words', 's')).resolves.toEqual(['a', 'b']);
      expect(own.placesOf?.('words', 's')).toEqual({});
    }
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

  const open = (device: Device) => {
    const host = device.host();
    const store = createMonitorPinsStore(host);
    const places = {
      pins: new SidebarTabs(pinsBackend(store)),
      windowPins: new SidebarTabs(pinsBackend(store, 'window')),
    };
    const show = (sheet: string) => {
      for (const tabs of Object.values(places))
        tabs.show({ doc: '1', sheet, level: '' }, id => MONITORS.includes(id));
    };
    return { places, show, shown: host.shown };
  };
  /** What a place's tabs are, as they'd be stored */
  const pinsOf = (tabs: SidebarTabs) => {
    const { pinned, active, locked } = tabs.state.tabs;
    return pinned.map(id => (locked && id === active ? `${id}..lock` : id));
  };

  it.each(Array.from({ length: 8 }, (_, i) => 0x7135 + i * 7919))('seed %i', async seed => {
    const next = random(seed);
    // Nearly full, so that new sheets push out the oldest
    const old = Array.from({ length: PINNED_SHEETS_MAX - 2 }, (_, i) => `old${i}`);
    const expected: Stored = Object.fromEntries(old.map((id, i) => [id, { at: i, pins: ['x'] }]));
    const device = new Device(expected);
    device.writeTime = () => next(20);
    const windows = [open(device), open(device), open(device)];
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
        expect(pinsOf(fresh.places[place])).toEqual(expected[sheet]?.[place] ?? []);
    }
  });

  const sorted = (sheets: Stored) =>
    Object.entries(sheets)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([id, { at, pins, windowPins }]) => [id, at, pins, windowPins]);
  const news = (sheets: Stored) => sorted(sheets).filter(([id]) => !String(id).startsWith('old'));
});
