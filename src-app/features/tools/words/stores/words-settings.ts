/**
 * Words settings (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): a small zustand store
 * kept under `tool-words-settings` in the settings storage: the storage file on the desktop,
 * localStorage everywhere else (VS Code included).
 * - Read once, when this module loads. The stored object is merged over the defaults with a
 *   shallow spread, as before. A value that can't be read is kept under
 *   `tool-words-settings.unreadable.<ISO timestamp>` and the defaults are used.
 * - Written 100 ms after a change, or when the storage is flushed (page hidden, window closing);
 *   nothing is written until the first change.
 */
import { create } from 'zustand';
import debounce from 'lodash.debounce';
import { WordsSettings } from '@domain/settings';
import {
  keepUnreadable,
  KeyValueStorage,
  onBeforeStorageFlush,
  settingsStorage,
} from '@utils/store/host-storage';

export const SETTINGS_KEY = 'tool-words-settings';
const WRITE_DELAY = 100;

function defaultSettings(): WordsSettings {
  return { sheets: { calculator: { dragLock: true } } };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A JSON object whose `sheets` and `sheets.calculator`, when present, are objects */
function isReadable(value: unknown): value is Partial<WordsSettings> {
  if (!isObject(value)) return false;
  if (value.sheets === undefined) return true;
  if (!isObject(value.sheets)) return false;
  return value.sheets.calculator === undefined || isObject(value.sheets.calculator);
}

/** The stored settings over the defaults; the defaults when nothing (readable) is stored */
export function readSettings(storage: KeyValueStorage = settingsStorage): WordsSettings {
  const raw = storage.getItem(SETTINGS_KEY);

  if (raw === null) {
    return defaultSettings();
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    value = undefined;
  }

  if (!isReadable(value)) {
    keepUnreadable(storage, SETTINGS_KEY, raw);
    return defaultSettings();
  }

  return { ...defaultSettings(), ...value };
}

type CalculatorSettings = WordsSettings['sheets']['calculator'];

interface WordsSettingsStore extends WordsSettings {
  setCalculatorSetting: <K extends keyof CalculatorSettings>(
    key: K,
    value: CalculatorSettings[K]
  ) => void;
}

export const useWordsSettingsStore = create<WordsSettingsStore>()(set => ({
  ...readSettings(),

  setCalculatorSetting(key, value) {
    set(state => ({
      sheets: { ...state.sheets, calculator: { ...state.sheets.calculator, [key]: value } },
    }));
  },
}));

/** The settings as stored: data only */
function settingsData({ setCalculatorSetting: _, ...settings }: WordsSettingsStore) {
  return settings;
}

const writeSettings = debounce(() => {
  settingsStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify(settingsData(useWordsSettingsStore.getState()))
  );
}, WRITE_DELAY);

useWordsSettingsStore.subscribe(() => writeSettings());
onBeforeStorageFlush(() => writeSettings.flush());

export function useWordsSettings(): WordsSettings {
  return { sheets: useWordsSettingsStore(state => state.sheets) };
}

export function setCalculatorSetting<K extends keyof CalculatorSettings>(
  key: K,
  value: CalculatorSettings[K]
) {
  useWordsSettingsStore.getState().setCalculatorSetting(key, value);
}

/** The Export menu's PNG scales */
export const PNG_SCALES = [1, 2, 3, 4] as const;
export const DEFAULT_PNG_SCALE = 2;

/** The PNG scale chosen: 2 when none is stored (older values) or the stored one isn't a scale */
export function exportPngScale(settings: WordsSettings): number {
  const scale = settings.sheets.calculator.exportPngScale;
  return PNG_SCALES.some(s => s === scale) ? (scale as number) : DEFAULT_PNG_SCALE;
}

export function useExportPngScale(): number {
  return useWordsSettingsStore(exportPngScale);
}

export function toggleCalculatorDragLock() {
  setCalculatorSetting('dragLock', !useWordsSettingsStore.getState().sheets.calculator.dragLock);
}
