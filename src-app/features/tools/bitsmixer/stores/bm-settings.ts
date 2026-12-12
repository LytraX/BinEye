/**
 * BitsMixer's settings (formats/OTHER_PERSISTED_DATA.md): the key `tool-bitsmixer-settings` of
 * the settings layer (`@utils/store/settings`, SETTINGS.md): the storage file on the desktop,
 * `localStorage` on the web; in VS Code, Drag Lock, Converters and *Embed added files up to* are
 * VS Code settings (`bineye.bitsmixer.*`) and the panels' state is kept in the extension's
 * `globalState`. Read once when this module loads, over the defaults deeply, each number clamped
 * to its limits; written 100 ms after a change; a change made in another window shows at once.
 */
import { EMBED_DEFAULT_MAX_BYTES } from '@shared/format/bitsmixer/schema';
import { bytesOfMib, mibOfBytes } from '@shared/settings/vscode-settings';
import { EMBED_CONFIRM_BYTES } from '@/bitsmixer/features/document/embed-limits';
import {
  createSettingsStore,
  settingsHost,
  type SettingsDefinition,
  type SettingsHost,
} from '@utils/store/settings';

export const BM_SETTINGS_KEY = 'tool-bitsmixer-settings';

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
    /**
     * Where its own window was left: `[x, y, width, height]`, the whole window with its frame, in
     * the screens' pixels (the page's zoom aside); empty until it's been moved or resized
     */
    windowPlace: number[];
  };
}

export function defaultBmSettings(): BmSettings {
  return {
    embedAddedMaxBytes: EMBED_ADDED_BYTES.default,
    sheet: { dragLock: true, insertConverters: true },
    picker: { width: PICKER_WIDTH.default, open: true, folded: [], pinned: [] },
    sidebar: { width: SIDEBAR_WIDTH.default, open: false, windowPlace: [] },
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

/** A desktop's coordinates and sizes are within this */
const PLACE_LIMIT = 1e6;

/** The stored place of the sidebar's window: four whole numbers with a size, or none */
function readPlace(value: unknown): number[] {
  if (!Array.isArray(value) || value.length !== 4) return [];
  const usable = value.every(
    n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= PLACE_LIMIT
  );
  const place = usable ? (value as number[]).map(Math.round) : [];
  return place[2] > 0 && place[3] > 0 ? place : [];
}

export const BM_SETTINGS: SettingsDefinition<BmSettings> = {
  key: BM_SETTINGS_KEY,
  version: 1,
  defaults: defaultBmSettings,
  fix: value => ({
    embedAddedMaxBytes: readBounded(value.embedAddedMaxBytes, EMBED_ADDED_BYTES),
    sheet: value.sheet,
    picker: {
      ...value.picker,
      width: readBounded(value.picker.width),
      folded: readFolded(value.picker.folded),
      pinned: readFolded(value.picker.pinned),
    },
    sidebar: {
      ...value.sidebar,
      width: readBounded(value.sidebar.width, SIDEBAR_WIDTH),
      windowPlace: readPlace(value.sidebar.windowPlace),
    },
  }),
  vscode: {
    'bitsmixer.sheet.dragLock': { path: ['sheet', 'dragLock'] },
    'bitsmixer.sheet.converters': { path: ['sheet', 'insertConverters'] },
    'bitsmixer.embedAddedFilesUpTo': {
      path: ['embedAddedMaxBytes'],
      toConfig: bytes => mibOfBytes(bytes as number),
      fromConfig: mib => bytesOfMib(mib as number),
    },
  },
};

interface BmSettingsActions {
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

/** The store of BitsMixer's settings on `host` (the app's; a test gives its own) */
export function createBmSettingsStore(host: SettingsHost = settingsHost) {
  return createSettingsStore<BmSettings, BmSettingsActions>(BM_SETTINGS, host, update => ({
    setEmbedAddedMaxBytes(bytes) {
      update(s => ({ ...s, embedAddedMaxBytes: bytes }));
    },
    setSheetSetting(key, value) {
      update(s => ({ ...s, sheet: { ...s.sheet, [key]: value } }));
    },
    setPickerSetting(key, value) {
      update(s => ({ ...s, picker: { ...s.picker, [key]: value } }));
    },
    setSidebarSetting(key, value) {
      update(s => ({ ...s, sidebar: { ...s.sidebar, [key]: value } }));
    },
  }));
}

export const useBmSettings = createBmSettingsStore();

/** Inputs always copy files in, so lowering the automatic embed setting keeps their default limit. */
export function inputFileLimit(): number {
  return Math.max(EMBED_DEFAULT_MAX_BYTES, useBmSettings.getState().embedAddedMaxBytes);
}
