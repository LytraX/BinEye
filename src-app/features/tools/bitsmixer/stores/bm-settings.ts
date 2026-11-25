/**
 * BitsMixer's settings (task 114 fix 1; formats/OTHER_PERSISTED_DATA.md): a small zustand store
 * kept under `tool-bitsmixer-settings` in the settings storage (the storage file on the desktop,
 * localStorage elsewhere, VS Code included), as Words' settings are (words-settings.ts):
 * - read once, when this module loads; the stored `sheet` and `picker` are read setting by setting
 *   over the defaults, so a setting added later has its default for users who already have a
 *   stored value;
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

/** The picker's width (task 128): its limits and its default, in CSS pixels */
export const PICKER_WIDTH = { min: 200, max: 420, default: 232 } as const;

export interface BmSettings {
  sheet: {
    /** Dragging the sheet's empty ground pans it (off: only with Space held): on by default */
    dragLock: boolean;
    /**
     * A wire from bytes into a port that takes text gets a Decode text chip (task 136; off: it's
     * refused, with the hint to put Decode text there): on by default
     */
    insertConverters: boolean;
  };
  /** The ops panel beside the sheet (task 128) */
  picker: {
    /** Its width, `PICKER_WIDTH.min` to `.max` */
    width: number;
    /** Open (`true`), or closed to its rail */
    open: boolean;
    /** The keys of the groups folded (`inputs`, `monitors`, a category): one not listed is open */
    folded: string[];
    /**
     * The entries pinned (task 141 fix 1), by their keys (an op's id, a node's kind such as
     * `file` or `monitor.tree`), in the order they were pinned: none by default
     */
    pinned: string[];
  };
}

export function defaultBmSettings(): BmSettings {
  return {
    sheet: { dragLock: true, insertConverters: true },
    picker: { width: PICKER_WIDTH.default, open: true, folded: [], pinned: [] },
  };
}

/** A stored width read: a number clamped to the limits, the default for anything else */
function readWidth(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return PICKER_WIDTH.default;
  return Math.min(PICKER_WIDTH.max, Math.max(PICKER_WIDTH.min, Math.round(value)));
}

/** The stored folded groups: the strings of an array, once each; none for anything else */
function readFolded(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((key): key is string => typeof key === 'string'))];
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
  if (
    !isObject(value) ||
    (value.sheet !== undefined && !isObject(value.sheet)) ||
    (value.picker !== undefined && !isObject(value.picker))
  ) {
    keepUnreadable(storage, BM_SETTINGS_KEY, raw);
    return defaults;
  }
  const sheet = value.sheet ?? {};
  const picker = value.picker ?? {};
  return {
    sheet: {
      dragLock: typeof sheet.dragLock === 'boolean' ? sheet.dragLock : defaults.sheet.dragLock,
      insertConverters:
        typeof sheet.insertConverters === 'boolean'
          ? sheet.insertConverters
          : defaults.sheet.insertConverters,
    },
    picker: {
      width: readWidth(picker.width),
      open: typeof picker.open === 'boolean' ? picker.open : defaults.picker.open,
      folded: readFolded(picker.folded),
      pinned: readFolded(picker.pinned),
    },
  };
}

interface BmSettingsStore extends BmSettings {
  setSheetSetting: <K extends keyof BmSettings['sheet']>(
    key: K,
    value: BmSettings['sheet'][K]
  ) => void;
  setPickerSetting: <K extends keyof BmSettings['picker']>(
    key: K,
    value: BmSettings['picker'][K]
  ) => void;
}

export const useBmSettings = create<BmSettingsStore>()(set => ({
  ...readBmSettings(),
  setSheetSetting(key, value) {
    set(state => ({ sheet: { ...state.sheet, [key]: value } }));
  },
  setPickerSetting(key, value) {
    set(state => ({ picker: { ...state.picker, [key]: value } }));
  },
}));

const writeSettings = debounce(() => {
  const { sheet, picker } = useBmSettings.getState();
  settingsStorage.setItem(BM_SETTINGS_KEY, JSON.stringify({ sheet, picker }));
}, WRITE_DELAY);

useBmSettings.subscribe(() => writeSettings());
onBeforeStorageFlush(() => writeSettings.flush());
