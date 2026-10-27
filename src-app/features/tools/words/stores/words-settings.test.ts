/**
 * `tool-words-settings` (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): read once when the
 * settings module loads, written 100 ms after a change; an unreadable stored value is kept under
 * an unreadable key and the defaults are used. Each test loads a fresh settings module, as the
 * app does at startup. (The cases of the former words-settings-serializer.test.ts.)
 */
const KEY = 'tool-words-settings';
const UNREADABLE = /^tool-words-settings\.unreadable\.\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

const defaults = () => ({ sheets: { calculator: { dragLock: true } } });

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

beforeEach(() => localStorage.clear());
afterEach(() => jest.useRealTimers());

describe('words settings: reading', () => {
  it('reads a stored value', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sheets: { calculator: { dragLock: false } } }));
    expect(read(await load())).toEqual({ sheets: { calculator: { dragLock: false } } });
    expect(unreadableKeys()).toEqual([]);
  });

  it('uses the defaults when nothing is stored', async () => {
    expect(read(await load())).toEqual(defaults());
    expect(localStorage.length).toBe(0);
  });

  it('merges a stored value over the defaults shallowly, as before', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sheets: { calculator: {} } }));
    expect(read(await load())).toEqual({ sheets: { calculator: {} } });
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
      sheets: { calculator: { dragLock: false } },
    });
    expect(localStorage.getItem(copy)).toBe('not json');
  });

  it('toggleCalculatorDragLock flips the setting', async () => {
    const settings = await load();
    settings.toggleCalculatorDragLock();
    expect(read(settings).sheets.calculator.dragLock).toBe(false);
  });
});
