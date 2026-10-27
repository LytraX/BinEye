/**
 * `tool-words-settings` (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): an unreadable stored
 * value is kept under an unreadable key and the defaults are used. The settings module itself
 * can't load under Jest (top-level await), so this runs valtio-persist's `persist()` with the same
 * options it uses.
 */
import { persist } from 'valtio-persist';
import { snapshot } from 'valtio';
import { createSettingsSerializer } from './words-settings-serializer';

const KEY = 'tool-words-settings';
const UNREADABLE = /^tool-words-settings\.unreadable\.\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

const defaults = () => ({ sheets: { calculator: { dragLock: true } } });

function load() {
  return persist(defaults(), KEY, {
    serializationStrategy: createSettingsSerializer<ReturnType<typeof defaults>>(KEY),
  });
}

function unreadableKeys() {
  return Object.keys(localStorage).filter(key => key.startsWith(`${KEY}.unreadable.`));
}

beforeEach(() => localStorage.clear());

describe('words settings: reading', () => {
  it('reads a stored value', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sheets: { calculator: { dragLock: false } } }));
    const { store } = await load();
    expect(snapshot(store)).toEqual({ sheets: { calculator: { dragLock: false } } });
    expect(unreadableKeys()).toEqual([]);
  });

  it('uses the defaults when nothing is stored', async () => {
    const { store } = await load();
    expect(snapshot(store)).toEqual(defaults());
    expect(localStorage.length).toBe(0);
  });

  it.each([
    ['not JSON', 'not json'],
    ['a JSON value that is not an object', '42'],
    ['an array', '[]'],
    ['sheets that is not an object', '{"sheets":5}'],
    ['a calculator entry that is not an object', '{"sheets":{"calculator":"x"}}'],
  ])('%s: kept under the unreadable key, the defaults are used', async (_name, raw) => {
    localStorage.setItem(KEY, raw);
    const { store } = await load();

    expect(snapshot(store)).toEqual(defaults());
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

  it('the first change writes the settings and leaves the copy', async () => {
    jest.useFakeTimers();
    localStorage.setItem(KEY, 'not json');
    const { store } = await load();
    const [copy] = unreadableKeys();

    store.sheets.calculator.dragLock = false;
    await jest.advanceTimersByTimeAsync(200);

    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual({
      sheets: { calculator: { dragLock: false } },
    });
    expect(localStorage.getItem(copy)).toBe('not json');
    jest.useRealTimers();
  });
});
