/**
 * What the update check keeps (docs/en/architecture/UPDATES.md): the choice, a setting, and
 * beside it, as app state, what the last checks found. Both go through the settings layer, so every
 * window of the app sees them.
 */
import { compareVersions, parseVersion, type Version } from '@root/scripts/utils/version';
import {
  createSettingsStore,
  type SettingsDefinition,
  type SettingsHost,
} from '@utils/store/settings';

/** `ask`: the question isn't answered yet */
export type UpdateChoice = 'ask' | 'yes' | 'no';

const CHOICES: readonly UpdateChoice[] = ['ask', 'yes', 'no'];

interface AppSettings {
  updates: { check: UpdateChoice };
}

const APP_SETTINGS: SettingsDefinition<AppSettings> = {
  key: 'app-settings',
  version: 1,
  defaults: () => ({ updates: { check: 'ask' } }),
  fix: (value, defaults) =>
    CHOICES.includes(value.updates.check) ? value : { ...value, updates: defaults.updates },
};

/** Times are the clock's, in ms; 0 and '' are none */
export interface UpdateState {
  /** The last check that counts as its day's: set before the request goes out */
  checkedAt: number;
  /** Which check set `checkedAt`: two windows that start one at the same moment see whose it is */
  checkedBy: string;
  /** The last check that reached no server */
  failedAt: number;
  /** The newest version the server named, and when it did */
  latest: string;
  latestAt: number;
  /** The version the user doesn't want to hear of */
  skipped: string;
}

const UPDATE_STATE: SettingsDefinition<UpdateState> = {
  key: 'bineye.updates',
  version: 1,
  defaults: () => ({
    checkedAt: 0,
    checkedBy: '',
    failedAt: 0,
    latest: '',
    latestAt: 0,
    skipped: '',
  }),
  fix: value => ({
    ...value,
    latest: versionOf(value.latest) ? value.latest : '',
    skipped: versionOf(value.skipped) ? value.skipped : '',
  }),
};

export function createChoiceStore(host: SettingsHost) {
  return createSettingsStore(APP_SETTINGS, host, update => ({
    choose: (check: UpdateChoice) => update(value => ({ ...value, updates: { check } })),
  }));
}

export function createUpdateStateStore(host: SettingsHost) {
  return createSettingsStore(UPDATE_STATE, host, update => ({
    change: (patch: Partial<UpdateState>) => update(value => ({ ...value, ...patch })),
  }));
}

export type ChoiceStore = ReturnType<typeof createChoiceStore>;
export type UpdateStateStore = ReturnType<typeof createUpdateStateStore>;

/** The version read, or null when the text isn't one */
export function versionOf(text: string): Version | null {
  try {
    return parseVersion(text);
  } catch {
    return null;
  }
}

/** Whether `a` comes after `b`; a text that isn't a version comes after nothing, and before all */
export function isNewer(a: string, b: string): boolean {
  const [va, vb] = [versionOf(a), versionOf(b)];
  return va !== null && (vb === null || compareVersions(va, vb) > 0);
}

/** The version to offer to a copy of `current`, or null; the skipped one is still one */
export function availableVersion(
  state: Pick<UpdateState, 'latest'>,
  current: string
): string | null {
  return isNewer(state.latest, current) ? state.latest : null;
}

/** The version the notice names, or null: newer than this copy and than the skipped one */
export function noticedVersion(
  state: Pick<UpdateState, 'latest' | 'skipped'>,
  current: string
): string | null {
  const version = availableVersion(state, current);
  return version && isNewer(version, state.skipped) ? version : null;
}
