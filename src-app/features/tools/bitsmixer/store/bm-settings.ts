/**
 * BitsMixer's settings (task 114 fix 1; formats/OTHER_PERSISTED_DATA.md): a small zustand store
 * kept under `tool-bitsmixer-settings` in the settings storage (the storage file on the desktop,
 * localStorage elsewhere, VS Code included), as Words' settings are (words-settings.ts):
 * - read once, when this module loads; the stored `sheet` is merged over the defaults' `sheet`, so
 *   a setting added later has its default for users who already have a stored value;
 * - a value that can't be read is kept under `tool-bitsmixer-settings.unreadable.<ISO timestamp>`
 *   and the defaults are used;
 * - written 100 ms after a change, or when the storage is flushed; nothing before the first change.
 */
import { create } from 'zustand';
import debounce from 'lodash.debounce';
import {
  keepUnreadable,
  type KeyValueStorage,
  onBeforeStorageFlush,
  settingsStorage,
} from '@utils/store/host-storage';

export const BM_SETTINGS_KEY = 'tool-bitsmixer-settings';
const WRITE_DELAY = 100;

export interface BmSettings {
  sheet: {
    /** Dragging the sheet's empty ground pans it (off: only with Space held): on by default */
    dragLock: boolean;
  };
}

export function defaultBmSettings(): BmSettings {
  return { sheet: { dragLock: true } };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The stored settings over the defaults; the defaults when nothing (readable) is stored */
export function readBmSettings(storage: KeyValueStorage = settingsStorage): BmSettings {
  const raw = storage.getItem(BM_SETTINGS_KEY);
  const defaults = defaultBmSettings();
  if (raw === null) return defaults;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    value = undefined;
  }
  if (!isObject(value) || (value.sheet !== undefined && !isObject(value.sheet))) {
    keepUnreadable(storage, BM_SETTINGS_KEY, raw);
    return defaults;
  }
  const sheet = value.sheet ?? {};
  return {
    sheet: {
      dragLock: typeof sheet.dragLock === 'boolean' ? sheet.dragLock : defaults.sheet.dragLock,
    },
  };
}

interface BmSettingsStore extends BmSettings {
  setSheetSetting: <K extends keyof BmSettings['sheet']>(
    key: K,
    value: BmSettings['sheet'][K]
  ) => void;
}

export const useBmSettings = create<BmSettingsStore>()(set => ({
  ...readBmSettings(),
  setSheetSetting(key, value) {
    set(state => ({ sheet: { ...state.sheet, [key]: value } }));
  },
}));

const writeSettings = debounce(() => {
  const { sheet } = useBmSettings.getState();
  settingsStorage.setItem(BM_SETTINGS_KEY, JSON.stringify({ sheet }));
}, WRITE_DELAY);

useBmSettings.subscribe(() => writeSettings());
onBeforeStorageFlush(() => writeSettings.flush());
