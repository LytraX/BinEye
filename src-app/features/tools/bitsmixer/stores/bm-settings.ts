/**
 * BitsMixer's settings (formats/OTHER_PERSISTED_DATA.md): a small zustand store
 * kept under `tool-bitsmixer-settings` in the settings storage (the storage file on the desktop,
 * localStorage elsewhere, VS Code included), as Words' settings are (words-settings.ts):
 * - read once, when this module loads, setting by setting over the defaults, so a setting added
 *   later has its default for users who already have a stored value;
 * - a value that can't be read is kept under `tool-bitsmixer-settings.unreadable.<ISO timestamp>`
 *   and the defaults are used;
 * - written 100 ms after a change, or when the storage is flushed; nothing before the first change.
 */
import { create } from 'zustand';
import debounce from 'lodash.debounce';
import { EMBED_DEFAULT_MAX_BYTES } from '@shared/format/bitsmixer/schema';
import { EMBED_CONFIRM_BYTES } from '@/bitsmixer/features/document/embed-limits';
import {
  keepUnreadable,
  type KeyValueStorage,
  onBeforeStorageFlush,
  settingsStorage,
} from '@utils/store/host-storage';

export const BM_SETTINGS_KEY = 'tool-bitsmixer-settings';
const WRITE_DELAY = 100;

/** The picker's width: its limits and its default, in CSS pixels */
export const PICKER_WIDTH = { min: 200, max: 420, default: 232 } as const;

/**
 * The monitor sidebar's preferred width: its limits and its default, in CSS pixels. It's shown
 * narrower, down to the minimum, while the canvas needs the room (side-panel.tsx)
 */
export const SIDEBAR_WIDTH = { min: 280, max: 1200, default: 480 } as const;
export const EMBED_ADDED_BYTES = {
  min: 0,
  max: EMBED_CONFIRM_BYTES,
  default: EMBED_DEFAULT_MAX_BYTES,
} as const;

export interface BmSettings {
  /** Automatic embedding for new File nodes and an optional increase to the Input file limit */
  embedAddedMaxBytes: number;
  sheet: {
    /** Dragging the sheet's empty ground pans it (off: only with Space held): on by default */
    dragLock: boolean;
    /**
     * A wire from bytes into a port that takes text gets a Decode text chip (off: it's
     * refused, with the hint to put Decode text there): on by default
     */
    insertConverters: boolean;
  };
  /** The ops panel beside the sheet */
  picker: {
    /** Its width, `PICKER_WIDTH.min` to `.max` */
    width: number;
    /** Open (`true`), or closed to its rail */
    open: boolean;
    /** The keys of the groups folded (`inputs`, `monitors`, a category): one not listed is open */
    folded: string[];
    /**
     * The entries pinned, by their keys (an op's id, a node's kind such as
     * `file` or `monitor.tree`), in the order they were pinned: none by default
     */
    pinned: string[];
  };
  /** The monitor sidebar after the sheet */
  sidebar: {
    /** Its preferred width, `SIDEBAR_WIDTH.min` to `.max` */
    width: number;
    /** Open, or closed to its rail (the default) */
    open: boolean;
  };
}

export function defaultBmSettings(): BmSettings {
  return {
    embedAddedMaxBytes: EMBED_ADDED_BYTES.default,
    sheet: { dragLock: true, insertConverters: true },
    picker: { width: PICKER_WIDTH.default, open: true, folded: [], pinned: [] },
    sidebar: { width: SIDEBAR_WIDTH.default, open: false },
  };
}

/** A number clamped to the limits, the default for anything else */
function readBounded(
  value: unknown,
  limits: { min: number; max: number; default: number } = PICKER_WIDTH
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return limits.default;
  return Math.min(limits.max, Math.max(limits.min, Math.round(value)));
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
    (value.picker !== undefined && !isObject(value.picker)) ||
    (value.sidebar !== undefined && !isObject(value.sidebar))
  ) {
    keepUnreadable(storage, BM_SETTINGS_KEY, raw);
    return defaults;
  }
  const sheet = value.sheet ?? {};
  const picker = value.picker ?? {};
  const sidebar = value.sidebar ?? {};
  return {
    embedAddedMaxBytes: readBounded(value.embedAddedMaxBytes, EMBED_ADDED_BYTES),
    sheet: {
      dragLock: typeof sheet.dragLock === 'boolean' ? sheet.dragLock : defaults.sheet.dragLock,
      insertConverters:
        typeof sheet.insertConverters === 'boolean'
          ? sheet.insertConverters
          : defaults.sheet.insertConverters,
    },
    picker: {
      width: readBounded(picker.width),
      open: typeof picker.open === 'boolean' ? picker.open : defaults.picker.open,
      folded: readFolded(picker.folded),
      pinned: readFolded(picker.pinned),
    },
    sidebar: {
      width: readBounded(sidebar.width, SIDEBAR_WIDTH),
      open: typeof sidebar.open === 'boolean' ? sidebar.open : defaults.sidebar.open,
    },
  };
}

interface BmSettingsStore extends BmSettings {
  setEmbedAddedMaxBytes: (bytes: number) => void;
  setSheetSetting: <K extends keyof BmSettings['sheet']>(
    key: K,
    value: BmSettings['sheet'][K]
  ) => void;
  setPickerSetting: <K extends keyof BmSettings['picker']>(
    key: K,
    value: BmSettings['picker'][K]
  ) => void;
  setSidebarSetting: <K extends keyof BmSettings['sidebar']>(
    key: K,
    value: BmSettings['sidebar'][K]
  ) => void;
}

export const useBmSettings = create<BmSettingsStore>()(set => ({
  ...readBmSettings(),
  setEmbedAddedMaxBytes(bytes) {
    set({ embedAddedMaxBytes: readBounded(bytes, EMBED_ADDED_BYTES) });
  },
  setSheetSetting(key, value) {
    set(state => ({ sheet: { ...state.sheet, [key]: value } }));
  },
  setPickerSetting(key, value) {
    set(state => ({ picker: { ...state.picker, [key]: value } }));
  },
  setSidebarSetting(key, value) {
    set(state => ({ sidebar: { ...state.sidebar, [key]: value } }));
  },
}));

/** Inputs always copy files in, so lowering the automatic embed setting keeps their default limit. */
export function inputFileLimit(): number {
  return Math.max(EMBED_DEFAULT_MAX_BYTES, useBmSettings.getState().embedAddedMaxBytes);
}

const writeSettings = debounce(() => {
  const { embedAddedMaxBytes, sheet, picker, sidebar } = useBmSettings.getState();
  settingsStorage.setItem(
    BM_SETTINGS_KEY,
    JSON.stringify({ embedAddedMaxBytes, sheet, picker, sidebar })
  );
}, WRITE_DELAY);

useBmSettings.subscribe(() => writeSettings());
onBeforeStorageFlush(() => writeSettings.flush());
