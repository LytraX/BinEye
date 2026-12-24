/**
 * `tool-words-settings` (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): read once when the
 * settings module loads, over the defaults deeply; written 100 ms after a change, with its
 * version; an unreadable stored value is kept under an unreadable key and the defaults are used.
 * Each test loads a fresh settings module, as the app does at startup.
 */
const KEY = 'tool-words-settings';
const UNREADABLE = /^tool-words-settings\.unreadable\.\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

/** The operations sidebar as it is at first */
const picker = { width: 232, open: true, folded: [], pinned: [] };
/** The monitor sidebar as it is at first */
const sidebar = { width: 480, open: false, windowPlace: [], windowPanes: [], windowStacked: false };
const defaults = () => ({
  sheets: { calculator: { dragLock: true, exportPngScale: 2, picker, sidebar } },
});

type SettingsModule = typeof import('./words-settings');

async function load(): Promise<SettingsModule> {
  let settings: SettingsModule | undefined;
  await jest.isolateModulesAsync(async () => {
    settings = await import('./words-settings');
  });
  if (!settings) throw new Error('settings did not load');
  return settings;
}

const read = ({ useWordsSettingsStore }: SettingsModule) => ({
  sheets: useWordsSettingsStore.getState().sheets,
});

function unreadableKeys() {
  return Object.keys(localStorage).filter(key => key.startsWith(`${KEY}.unreadable.`));
}

const listening = jest.spyOn(window, 'addEventListener');

beforeEach(() => localStorage.clear());
afterEach(() => {
  jest.useRealTimers();
  // The test's module goes with it: listening on, it would be another tab in the next one
  listening.mock.calls.forEach(([type, listener]) => window.removeEventListener(type, listener));
  listening.mockClear();
});

describe('words settings: reading', () => {
  it('reads a stored value', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sheets: { calculator: { dragLock: false } } }));
    expect(read(await load())).toEqual({
      sheets: { calculator: { dragLock: false, exportPngScale: 2, picker, sidebar } },
    });
    expect(unreadableKeys()).toEqual([]);
  });

  it('uses the defaults when nothing is stored', async () => {
    expect(read(await load())).toEqual(defaults());
    expect(localStorage.length).toBe(0);
  });

  it('merges a stored value over the defaults deeply: a missing setting has its default', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sheets: { calculator: {} } }));
    expect(read(await load())).toEqual(defaults());
    localStorage.setItem(KEY, JSON.stringify({ sheets: {} }));
    expect(read(await load())).toEqual(defaults());
    localStorage.setItem(KEY, JSON.stringify({ sheets: { calculator: { dragLock: 'no' } } }));
    expect(read(await load())).toEqual(defaults());
  });

  it.each([
    // The 4.2.x values (as stored by 4.2.x): each loads unchanged
    ['{"sheets":{"calculator":{"dragLock":true}}}', { dragLock: true, exportPngScale: 2 }],
    ['{"sheets":{"calculator":{"dragLock":false}}}', { dragLock: false, exportPngScale: 2 }],
    [
      '{"sheets":{"calculator":{"dragLock":false,"exportPngScale":3}}}',
      { dragLock: false, exportPngScale: 3 },
    ],
    [
      '{"version":1,"sheets":{"calculator":{"dragLock":true,"exportPngScale":4}}}',
      { dragLock: true, exportPngScale: 4 },
    ],
  ])('reads %s', async (raw, calculator) => {
    localStorage.setItem(KEY, raw);
    expect(read(await load())).toEqual({
      sheets: { calculator: { ...calculator, picker, sidebar } },
    });
  });

  it.each([
    ['not JSON', 'not json'],
    ['a JSON value that is not an object', '42'],
    ['an array', '[]'],
    ['sheets that is not an object', '{"sheets":5}'],
    ['a calculator entry that is not an object', '{"sheets":{"calculator":"x"}}'],
  ])('%s: kept under the unreadable key, the defaults are used', async (_name, raw) => {
    localStorage.setItem(KEY, raw);
    expect(read(await load())).toEqual(defaults());

    const [copy, ...more] = unreadableKeys();
    expect(more).toEqual([]);
    expect(copy).toMatch(UNREADABLE);
    expect(localStorage.getItem(copy)).toBe(raw);
    // Left until the first change is written
    expect(localStorage.getItem(KEY)).toBe(raw);
  });

  it('a second start does not copy the same value again', async () => {
    localStorage.setItem(KEY, 'not json');
    await load();
    await load();
    expect(unreadableKeys()).toHaveLength(1);
  });
});

describe('words settings: PNG scale', () => {
  it('reads as 2 when nothing is stored', async () => {
    const settings = await load();
    expect(settings.exportPngScale(settings.useWordsSettingsStore.getState())).toBe(2);
  });

  it('reads as 2 from an older stored value without the field', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sheets: { calculator: { dragLock: false } } }));
    const settings = await load();
    expect(settings.exportPngScale(settings.useWordsSettingsStore.getState())).toBe(2);
  });

  it('reads a stored scale, and survives a reload', async () => {
    jest.useFakeTimers();
    const first = await load();
    first.setCalculatorSetting('exportPngScale', 3);
    jest.advanceTimersByTime(100);

    const second = await load();
    expect(second.exportPngScale(second.useWordsSettingsStore.getState())).toBe(3);
    expect(read(second).sheets.calculator.dragLock).toBe(true);
  });

  it.each([[0], [5], [2.5], ['3'], [null]])('reads %p as 2', async scale => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ sheets: { calculator: { dragLock: true, exportPngScale: scale } } })
    );
    const settings = await load();
    expect(settings.exportPngScale(settings.useWordsSettingsStore.getState())).toBe(2);
  });
});

describe('words settings: the operations sidebar', () => {
  const stored = async (value: unknown) => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        sheets: { calculator: { dragLock: false, exportPngScale: 3, picker: value } },
      })
    );
    return read(await load()).sheets.calculator;
  };

  it('an older stored value keeps what it has, with the sidebar as it is at first', async () => {
    expect(await stored(undefined)).toEqual({
      dragLock: false,
      exportPngScale: 3,
      picker,
      sidebar,
    });
  });

  it('reads what is stored, and what is missing or broken as its default', async () => {
    const kept = { width: 300, open: false, folded: ['mapper'], pinned: ['operation.add'] };
    expect((await stored(kept)).picker).toEqual(kept);
    expect((await stored({ open: false })).picker).toEqual({ ...picker, open: false });
    expect(
      (await stored({ width: 9999, open: 'yes', folded: 'mapper', pinned: ['number', 5] })).picker
    ).toEqual({ width: 420, open: true, folded: [], pinned: ['number'] });
  });

  it('a change survives a reload, beside the other settings', async () => {
    jest.useFakeTimers();
    const first = await load();
    first.setCalculatorSetting('dragLock', false);
    first.setCalculatorSidebarSetting('width', 320);
    first.setCalculatorSidebarSetting('pinned', ['number.link']);
    jest.advanceTimersByTime(100);
    expect(read(await load()).sheets.calculator).toEqual({
      dragLock: false,
      exportPngScale: 2,
      picker: { ...picker, width: 320, pinned: ['number.link'] },
      sidebar,
    });
  });
});

describe('words settings: the monitor sidebar', () => {
  const stored = async (value: unknown) => {
    const calculator = { dragLock: false, exportPngScale: 3, picker, sidebar: value };
    localStorage.setItem(KEY, JSON.stringify({ sheets: { calculator } }));
    return read(await load()).sheets.calculator;
  };

  it('an older stored value keeps what it has, with the sidebar closed', async () => {
    expect(await stored(undefined)).toEqual({
      dragLock: false,
      exportPngScale: 3,
      picker,
      sidebar,
    });
  });

  it('reads what is stored, its width within the limits', async () => {
    expect((await stored({ width: 700, open: true })).sidebar).toEqual({
      ...sidebar,
      width: 700,
      open: true,
    });
    expect((await stored({ width: 9000, open: 'yes' })).sidebar).toEqual({
      ...sidebar,
      width: 1200,
    });
    expect((await stored({ width: 10 })).sidebar).toEqual({ ...sidebar, width: 280 });
    expect((await stored({ width: '700', open: true })).sidebar).toEqual({
      ...sidebar,
      open: true,
    });
  });

  it('keeps its window’s place, and reads one that isn’t a place as none', async () => {
    const placeOf = async (windowPlace: unknown) =>
      (await stored({ windowPlace })).sidebar.windowPlace;
    expect(await placeOf([-1200, 40, 600, 700])).toEqual([-1200, 40, 600, 700]);
    for (const bad of [[1, 2, 3], [1, 2, 0, 4], ['a', 2, 3, 4], 'x', null])
      expect(await placeOf(bad)).toEqual([]);
  });

  it('keeps its window’s panes, and reads anything odd as one pane', async () => {
    const panes = [
      { id: 1, share: 0.3 },
      { id: 2, share: 0.7 },
    ];
    expect((await stored({ windowPanes: panes, windowStacked: true })).sidebar).toEqual({
      ...sidebar,
      windowPanes: panes,
      windowStacked: true,
    });
    for (const windowPanes of [{}, 'x', null, [1, 2], [panes[0], panes[0]], [{ id: 0, share: 1 }]])
      expect((await stored({ windowPanes })).sidebar).toEqual(sidebar);
  });

  it('a change survives a reload, beside the operations sidebar', async () => {
    jest.useFakeTimers();
    const first = await load();
    first.setMonitorsSetting('width', 640);
    first.setMonitorsSetting('open', true);
    jest.advanceTimersByTime(100);
    expect(read(await load())).toEqual({
      sheets: {
        calculator: {
          ...defaults().sheets.calculator,
          sidebar: { ...sidebar, width: 640, open: true },
        },
      },
    });
  });
});

describe('words settings: writing', () => {
  it('a change is written after 100 ms, in the stored shape; the copy stays', async () => {
    jest.useFakeTimers();
    localStorage.setItem(KEY, 'not json');
    const settings = await load();
    const [copy] = unreadableKeys();

    settings.setCalculatorSetting('dragLock', false);
    jest.advanceTimersByTime(99);
    expect(localStorage.getItem(KEY)).toBe('not json');
    jest.advanceTimersByTime(1);

    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual({
      version: 1,
      sheets: { calculator: { dragLock: false, exportPngScale: 2, picker, sidebar } },
    });
    expect(localStorage.getItem(copy)).toBe('not json');
  });

  it('the PNG scale is written next to dragLock, with the version first', async () => {
    jest.useFakeTimers();
    const settings = await load();

    settings.setCalculatorSetting('exportPngScale', 3);
    jest.advanceTimersByTime(100);

    expect(localStorage.getItem(KEY)).toBe(
      '{"version":1,"sheets":{"calculator":{"dragLock":true,"exportPngScale":3,' +
        '"picker":{"width":232,"open":true,"folded":[],"pinned":[]},"sidebar":{"width":480,"open":false,"windowPlace":[],"windowPanes":[],"windowStacked":false}}}}'
    );
  });

  it('keeps what it does not know (a later version’s), and the higher version', async () => {
    jest.useFakeTimers();
    localStorage.setItem(
      KEY,
      '{"version":3,"later":1,"sheets":{"calculator":{"dragLock":true,"grid":"dots"}}}'
    );
    const settings = await load();
    settings.setCalculatorSetting('dragLock', false);
    jest.advanceTimersByTime(100);
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual({
      version: 3,
      later: 1,
      sheets: { calculator: { dragLock: false, grid: 'dots', exportPngScale: 2, picker, sidebar } },
    });
  });

  it('another tab’s change shows at once, and is not written back', async () => {
    const settings = await load();
    const before = localStorage.getItem(KEY);
    localStorage.setItem(
      KEY,
      '{"version":1,"sheets":{"calculator":{"dragLock":false,"exportPngScale":4}}}'
    );
    window.dispatchEvent(
      new StorageEvent('storage', { key: KEY, storageArea: localStorage, newValue: '' })
    );
    expect(read(settings)).toEqual({
      sheets: { calculator: { dragLock: false, exportPngScale: 4, picker, sidebar } },
    });
    expect(before).toBeNull();
  });

  it('toggleCalculatorDragLock flips the setting', async () => {
    const settings = await load();
    settings.toggleCalculatorDragLock();
    expect(read(settings).sheets.calculator.dragLock).toBe(false);
  });
});
