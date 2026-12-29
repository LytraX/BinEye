/**
 * The app's settings that VS Code keeps in its own configuration (docs/en/architecture/SETTINGS.md,
 * "VS Code"), and the messages that keep them in step between the extension and its webviews.
 * The extension's `package.json` declares the same settings (`contributes.configuration`); a test
 * checks that the two agree.
 *
 * No `vscode` import: the app and the extension both use this module.
 */
import { isPlainObject } from '../utils/object';

/** The configuration section: every name below is `bineye.<name>` in VS Code */
export const SETTINGS_SECTION = 'bineye';

/** A setting VS Code keeps: its type, default and limits, as `package.json` declares them */
export type VsCodeSetting =
  | { type: 'boolean'; default: boolean }
  | {
      type: 'number';
      default: number;
      minimum: number;
      maximum: number;
      /** The values the Settings editor offers; a value between them in the limits still reads */
      enum?: readonly number[];
      /** Only whole numbers */
      integer?: boolean;
    };

const MIB = 1024 * 1024;

/** *Embed added files up to*: the presets, in MiB (0: always link) */
export const EMBED_PRESETS_MIB = [0, 1, 4, 16, 64, 256] as const;

/** A tool's PNG export scale, the same in each tool */
const PNG_SCALE = {
  type: 'number',
  default: 2,
  minimum: 1,
  maximum: 4,
  enum: [1, 2, 3, 4],
  integer: true,
} as const;

/** The settings by their name under `bineye.` */
export const VSCODE_SETTINGS = {
  showTooltips: { type: 'boolean', default: true },
  'words.calculator.dragLock': { type: 'boolean', default: true },
  'words.calculator.exportPngScale': PNG_SCALE,
  'bitsmixer.sheet.dragLock': { type: 'boolean', default: true },
  'bitsmixer.sheet.converters': { type: 'boolean', default: true },
  'bitsmixer.sheet.exportPngScale': PNG_SCALE,
  'bitsmixer.embedAddedFilesUpTo': {
    type: 'number',
    default: 16,
    minimum: 0,
    maximum: 256,
    enum: EMBED_PRESETS_MIB,
  },
} as const satisfies Record<string, VsCodeSetting>;

export type VsCodeSettingName = keyof typeof VSCODE_SETTINGS;

export const VSCODE_SETTING_NAMES = Object.keys(VSCODE_SETTINGS) as VsCodeSettingName[];

export function isVsCodeSettingName(name: string): name is VsCodeSettingName {
  return Object.prototype.hasOwnProperty.call(VSCODE_SETTINGS, name);
}

/**
 * Whether a value is one the setting takes: its type, in its limits. A value edited by hand in
 * `settings.json` that isn't reads as the setting's default, as an unreadable stored value does on
 * the other hosts.
 */
export function isValidSettingValue(name: VsCodeSettingName, value: unknown): boolean {
  const setting: VsCodeSetting = VSCODE_SETTINGS[name];
  if (setting.type === 'boolean') return typeof value === 'boolean';
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  if (value < setting.minimum || value > setting.maximum) return false;
  return !setting.integer || Number.isInteger(value);
}

/** Bytes as the configuration's MiB, and back (the app keeps bytes) */
export const mibOfBytes = (bytes: number): number => bytes / MIB;
export const bytesOfMib = (mib: number): number => Math.round(mib * MIB);

/** The values the webview starts with, in its HTML (`<meta name="bineye-settings">`) */
export interface SettingsSnapshot {
  /** Every setting's current value (the user's, or the default), by name */
  config: Partial<Record<VsCodeSettingName, unknown>>;
  /** App state kept in `globalState` (not settings), by the app's storage key */
  state: Record<string, unknown>;
  /** The storage keys whose webview `localStorage` values were moved already */
  migrated: string[];
  /** The settings the user has set (in the user's `settings.json`), by name */
  userSet: VsCodeSettingName[];
}

/** The name of the meta tag that carries the snapshot */
export const SETTINGS_META = 'bineye-settings';

/** A change to app state kept in `globalState`: a leaf of a key's value */
export interface StatePatch {
  key: string;
  /** The leaf's path in the key's value; empty: the whole value */
  path: string[];
  /** The new value; `undefined` removes the leaf */
  value?: unknown;
}

/** The page: write these settings (each different from its current value) and state */
export interface SettingsUpdateMessage {
  type: 'bineye.settings.update';
  config?: Partial<Record<VsCodeSettingName, unknown>>;
  state?: StatePatch[];
}

/**
 * The page: the values a key had in the webview's `localStorage` before the settings moved to
 * VS Code. The extension writes them once per key: the settings the user hasn't set, and the
 * state when `globalState` has none for the key.
 */
export interface SettingsMigrateMessage {
  type: 'bineye.settings.migrate';
  key: string;
  config: Partial<Record<VsCodeSettingName, unknown>>;
  state?: unknown;
}

/**
 * The page: listening now. The extension answers with the current values, so a change made
 * between the HTML's snapshot and the page's start isn't missed.
 */
export interface SettingsReadyMessage {
  type: 'bineye.settings.ready';
}

/** The extension: settings or state changed (by the user, another webview, or a migration) */
export interface SettingsChangedMessage {
  type: 'bineye.settings.changed';
  config?: Partial<Record<VsCodeSettingName, unknown>>;
  /** App state by key; null: none is kept for the key */
  state?: Record<string, unknown>;
  migrated?: string[];
  userSet?: VsCodeSettingName[];
}

function isConfigRecord(value: unknown): value is Partial<Record<VsCodeSettingName, unknown>> {
  return isPlainObject(value) && Object.keys(value).every(isVsCodeSettingName);
}

function isPatch(value: unknown): value is StatePatch {
  return (
    isPlainObject(value) &&
    typeof value.key === 'string' &&
    Array.isArray(value.path) &&
    value.path.every(p => typeof p === 'string')
  );
}

export function isSettingsUpdateMessage(value: unknown): value is SettingsUpdateMessage {
  return (
    isPlainObject(value) &&
    value.type === 'bineye.settings.update' &&
    (value.config === undefined || isConfigRecord(value.config)) &&
    (value.state === undefined || (Array.isArray(value.state) && value.state.every(isPatch)))
  );
}

export function isSettingsMigrateMessage(value: unknown): value is SettingsMigrateMessage {
  return (
    isPlainObject(value) &&
    value.type === 'bineye.settings.migrate' &&
    typeof value.key === 'string' &&
    isConfigRecord(value.config)
  );
}

export function isSettingsChangedMessage(value: unknown): value is SettingsChangedMessage {
  return (
    isPlainObject(value) &&
    value.type === 'bineye.settings.changed' &&
    (value.config === undefined || isConfigRecord(value.config)) &&
    (value.state === undefined || isPlainObject(value.state))
  );
}

export function isSettingsReadyMessage(value: unknown): value is SettingsReadyMessage {
  return isPlainObject(value) && value.type === 'bineye.settings.ready';
}

/** The leaf at `path`, or undefined */
export function leafAt(value: unknown, path: readonly string[]): unknown {
  let at = value;
  for (const p of path) {
    if (!isPlainObject(at)) return undefined;
    at = at[p];
  }
  return at;
}

/** A leaf of `value` at `path` set to `leaf` (removed when `undefined`), as a new object */
export function withLeaf(value: unknown, path: readonly string[], leaf: unknown): unknown {
  if (path.length === 0) return leaf;
  const [head, ...rest] = path;
  const base = isPlainObject(value) ? value : {};
  const next: Record<string, unknown> = { ...base };
  const child = withLeaf(base[head], rest, leaf);
  if (child === undefined) delete next[head];
  else next[head] = child;
  return next;
}
