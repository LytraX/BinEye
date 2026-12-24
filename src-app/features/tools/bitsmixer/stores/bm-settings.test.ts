/**
 * `tool-bitsmixer-settings` (formats/OTHER_PERSISTED_DATA.md): Drag Lock on by
 * default, read once when the module loads, written 100 ms after a change; an unreadable value is
 * kept under an unreadable key and the defaults are used.
 */
const KEY = 'tool-bitsmixer-settings';

type SettingsModule = typeof import('./bm-settings');

async function load(): Promise<SettingsModule> {
  let settings: SettingsModule | undefined;
  await jest.isolateModulesAsync(async () => {
    settings = await import('./bm-settings');
  });
  if (!settings) throw new Error('settings did not load');
  return settings;
}

const unreadableKeys = () =>
  Object.keys(localStorage).filter(key => key.startsWith(`${KEY}.unreadable.`));

// A module, so its names are its own (the module is imported fresh in each test, by `load`)
export {};

beforeEach(() => localStorage.clear());
afterEach(() => jest.useRealTimers());

describe('BitsMixer settings', () => {
  it('has Drag Lock on when nothing is stored, and writes nothing until a change', async () => {
    const { useBmSettings } = await load();
    expect(useBmSettings.getState().sheet).toEqual({
      dragLock: true,
      insertConverters: true,
      exportPngScale: 2,
    });
    expect(localStorage.length).toBe(0);
  });

  it('reads a stored value; a missing setting has its default', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sheet: { dragLock: false } }));
    expect((await load()).useBmSettings.getState().sheet.dragLock).toBe(false);
    localStorage.setItem(KEY, JSON.stringify({ sheet: {} }));
    expect((await load()).useBmSettings.getState().sheet.dragLock).toBe(true);
    localStorage.setItem(KEY, JSON.stringify({ sheet: { dragLock: 'no' } }));
    expect((await load()).useBmSettings.getState().sheet.dragLock).toBe(true);
  });

  it.each([
    ['not JSON', 'not json'],
    ['not an object', '42'],
    ['an array', '[]'],
    ['a sheet that is not an object', '{"sheet":5}'],
  ])('%s: kept under the unreadable key, the defaults are used', async (_name, raw) => {
    localStorage.setItem(KEY, raw);
    expect((await load()).useBmSettings.getState().sheet).toEqual({
      dragLock: true,
      insertConverters: true,
      exportPngScale: 2,
    });
    expect(unreadableKeys()).toHaveLength(1);
    expect(localStorage.getItem(unreadableKeys()[0])).toBe(raw);
    expect(localStorage.getItem(KEY)).toBe(raw);
  });

  it('keeps the sidebar window’s place, and reads one that isn’t a place as none', async () => {
    const stored = async (windowPlace: unknown) => {
      localStorage.setItem(KEY, JSON.stringify({ sidebar: { windowPlace } }));
      return (await load()).useBmSettings.getState().sidebar.windowPlace;
    };
    expect((await load()).useBmSettings.getState().sidebar.windowPlace).toEqual([]);
    expect(await stored([-1200, 40, 600, 700])).toEqual([-1200, 40, 600, 700]);
    for (const bad of [[1, 2, 3], [1, 2, 0, 4], ['a', 2, 3, 4], 'x', null])
      expect(await stored(bad)).toEqual([]);
  });

  it('keeps the sidebar window’s panes, and reads anything odd as one pane', async () => {
    const stored = async (sidebar: unknown) => {
      localStorage.setItem(KEY, JSON.stringify({ sidebar }));
      const { windowPanes, windowStacked } = (await load()).useBmSettings.getState().sidebar;
      expect(unreadableKeys()).toEqual([]);
      return [windowPanes, windowStacked];
    };
    const panes = [
      { id: 1, share: 0.3 },
      { id: 2, share: 0.7 },
    ];
    expect(await stored({ windowPanes: panes, windowStacked: true })).toEqual([panes, true]);
    expect(await stored({ windowPanes: panes, windowStacked: 1 })).toEqual([panes, false]);
    for (const odd of [{}, 'x', null, [1, 2], [panes[0], panes[0]], [{ id: 0, share: 1 }]])
      expect(await stored({ windowPanes: odd })).toEqual([[], false]);
  });

  it('writes a change 100 ms after it', async () => {
    jest.useFakeTimers();
    const { useBmSettings } = await load();
    useBmSettings.getState().setSheetSetting('dragLock', false);
    expect(localStorage.getItem(KEY)).toBeNull();
    jest.advanceTimersByTime(100);
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual({
      version: 1,
      embedAddedMaxBytes: 16 * 1024 * 1024,
      sheet: { dragLock: false, insertConverters: true, exportPngScale: 2 },
      picker: { width: 232, open: true, folded: [], pinned: [] },
      sidebar: { width: 480, open: false, windowPlace: [], windowPanes: [], windowStacked: false },
    });
  });

  it('reads Insert converters on wires: on by default, off when stored off', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sheet: { dragLock: false } }));
    expect((await load()).useBmSettings.getState().sheet.insertConverters).toBe(true);
    localStorage.setItem(KEY, JSON.stringify({ sheet: { insertConverters: false } }));
    const { useBmSettings } = await load();
    expect(useBmSettings.getState().sheet).toEqual({
      dragLock: true,
      insertConverters: false,
      exportPngScale: 2,
    });
  });

  it('reads the PNG export scale: 2 when the stored one is not a scale', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sheet: { exportPngScale: 4 } }));
    expect((await load()).useBmSettings.getState().sheet.exportPngScale).toBe(4);
    for (const scale of [0, 5, 1.5, '3', null]) {
      localStorage.setItem(KEY, JSON.stringify({ sheet: { exportPngScale: scale } }));
      expect((await load()).useBmSettings.getState().sheet.exportPngScale).toBe(2);
    }
  });
});

describe('the picker in the BitsMixer settings', () => {
  const defaults = { width: 232, open: true, folded: [], pinned: [] };

  it('has the picker open at 232 px with nothing folded when nothing is stored', async () => {
    expect((await load()).useBmSettings.getState().picker).toEqual(defaults);
  });

  it('reads the stored width, rail and folded groups', async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        sheet: { dragLock: false },
        picker: { width: 300, open: false, folded: ['encode', 'hash'] },
      })
    );
    const { useBmSettings } = await load();
    expect(useBmSettings.getState().picker).toEqual({
      width: 300,
      open: false,
      folded: ['encode', 'hash'],
      pinned: [],
    });
    expect(useBmSettings.getState().sheet.dragLock).toBe(false);
  });

  it('merges over the defaults: an older stored value, or a missing field', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sheet: { dragLock: false } }));
    expect((await load()).useBmSettings.getState().picker).toEqual(defaults);
    localStorage.setItem(KEY, JSON.stringify({ picker: { open: false } }));
    const { useBmSettings } = await load();
    expect(useBmSettings.getState().picker).toEqual({ ...defaults, open: false });
    expect(useBmSettings.getState().sheet.dragLock).toBe(true);
  });

  it('a field of the wrong type has its default; a width out of the limits is clamped', async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ picker: { width: '300', open: 'yes', folded: 'encode' } })
    );
    expect((await load()).useBmSettings.getState().picker).toEqual(defaults);
    localStorage.setItem(KEY, JSON.stringify({ picker: { width: 50, folded: ['a', 3, 'a'] } }));
    expect((await load()).useBmSettings.getState().picker).toEqual({
      ...defaults,
      width: 200,
      folded: ['a'],
    });
    localStorage.setItem(KEY, JSON.stringify({ picker: { width: 9000.4 } }));
    expect((await load()).useBmSettings.getState().picker.width).toBe(420);
  });

  it('a picker that is not an object: kept under the unreadable key, the defaults are used', async () => {
    const raw = '{"sheet":{"dragLock":false},"picker":[]}';
    localStorage.setItem(KEY, raw);
    const { useBmSettings } = await load();
    expect(useBmSettings.getState().picker).toEqual(defaults);
    expect(useBmSettings.getState().sheet.dragLock).toBe(true);
    expect(unreadableKeys()).toHaveLength(1);
    expect(localStorage.getItem(unreadableKeys()[0])).toBe(raw);
  });

  it('writes a change of the picker 100 ms after it, with the sheet', async () => {
    jest.useFakeTimers();
    const { useBmSettings } = await load();
    useBmSettings.getState().setPickerSetting('width', 360);
    useBmSettings.getState().setPickerSetting('folded', ['bits']);
    jest.advanceTimersByTime(100);
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual({
      version: 1,
      embedAddedMaxBytes: 16 * 1024 * 1024,
      sheet: { dragLock: true, insertConverters: true, exportPngScale: 2 },
      picker: { width: 360, open: true, folded: ['bits'], pinned: [] },
      sidebar: { width: 480, open: false, windowPlace: [], windowPanes: [], windowStacked: false },
    });
  });
});

test('the automatic embed setting defaults for older settings and uses the same range on read and write', async () => {
  localStorage.setItem(KEY, JSON.stringify({ sheet: { dragLock: false } }));
  const { useBmSettings } = await load();
  const max = 256 * 1024 * 1024;
  expect(useBmSettings.getState().embedAddedMaxBytes).toBe(16 * 1024 * 1024);
  localStorage.setItem(KEY, JSON.stringify({ embedAddedMaxBytes: max + 1 }));
  expect((await load()).useBmSettings.getState().embedAddedMaxBytes).toBe(max);
  localStorage.setItem(KEY, JSON.stringify({ embedAddedMaxBytes: -1 }));
  expect((await load()).useBmSettings.getState().embedAddedMaxBytes).toBe(0);
  useBmSettings.getState().setEmbedAddedMaxBytes(max + 1);
  expect(useBmSettings.getState().embedAddedMaxBytes).toBe(max);
  useBmSettings.getState().setEmbedAddedMaxBytes(-1);
  expect(useBmSettings.getState().embedAddedMaxBytes).toBe(0);
});

describe('the monitor sidebar in the BitsMixer settings', () => {
  it('closed at 480 px by default; a stored width clamped, a wrong type its default', async () => {
    expect((await load()).useBmSettings.getState().sidebar).toEqual({
      width: 480,
      open: false,
      windowPlace: [],
      windowPanes: [],
      windowStacked: false,
    });
    localStorage.setItem(KEY, JSON.stringify({ sidebar: { width: 9000, open: true } }));
    expect((await load()).useBmSettings.getState().sidebar).toEqual({
      width: 1200,
      open: true,
      windowPlace: [],
      windowPanes: [],
      windowStacked: false,
    });
    localStorage.setItem(KEY, JSON.stringify({ sidebar: { width: 100, open: 'yes' } }));
    expect((await load()).useBmSettings.getState().sidebar).toEqual({
      width: 280,
      open: false,
      windowPlace: [],
      windowPanes: [],
      windowStacked: false,
    });
    localStorage.setItem(KEY, JSON.stringify({ sidebar: { width: '600' } }));
    expect((await load()).useBmSettings.getState().sidebar.width).toBe(480);
  });

  it('a sidebar that is not an object: kept under the unreadable key, the defaults are used', async () => {
    localStorage.setItem(KEY, '{"sidebar":3}');
    expect((await load()).useBmSettings.getState().sidebar).toEqual({
      width: 480,
      open: false,
      windowPlace: [],
      windowPanes: [],
      windowStacked: false,
    });
    expect(unreadableKeys()).toHaveLength(1);
  });
});

describe('the picker’s pins in the BitsMixer settings', () => {
  it('none by default; read in their order, each once, strings only; written after a change', async () => {
    expect((await load()).useBmSettings.getState().picker.pinned).toEqual([]);
    localStorage.setItem(
      KEY,
      JSON.stringify({ picker: { pinned: ['hash.sha2.digest', 3, 'file', 'hash.sha2.digest'] } })
    );
    expect((await load()).useBmSettings.getState().picker.pinned).toEqual([
      'hash.sha2.digest',
      'file',
    ]);
    localStorage.setItem(KEY, JSON.stringify({ picker: { pinned: 'file' } }));
    expect((await load()).useBmSettings.getState().picker.pinned).toEqual([]);
    jest.useFakeTimers();
    const { useBmSettings } = await load();
    useBmSettings.getState().setPickerSetting('pinned', ['monitor.tree', 'bytes.range.slice']);
    jest.advanceTimersByTime(100);
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null').picker.pinned).toEqual([
      'monitor.tree',
      'bytes.range.slice',
    ]);
  });
});
