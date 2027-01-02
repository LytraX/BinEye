/** The options of the password made last, kept on this computer for the next one. Never a password */
import {
  PASSWORD_DEFAULTS,
  PASSWORD_LIMITS,
  SYMBOL_SETS,
  type PasswordOptions,
} from '@shared/utils/password/password';
import { createSettingsStore, settingsHost } from '@utils/store/settings';

export const PASSWORD_OPTIONS_KEY = 'password-options';

/** As they are stored, by any version: a number or a set that there isn't is the default */
function readOptions(stored: PasswordOptions, usual: PasswordOptions): PasswordOptions {
  const inRange = (name: 'length' | 'words' | 'groupSize') => {
    const value = stored[name];
    return Number.isInteger(value) && value >= 1 && value <= PASSWORD_LIMITS[name]
      ? value
      : usual[name];
  };
  return {
    ...stored,
    of: stored.of === 'words' ? 'words' : 'characters',
    length: inRange('length'),
    words: inRange('words'),
    groupSize: inRange('groupSize'),
    symbolSet: SYMBOL_SETS.includes(stored.symbolSet) ? stored.symbolSet : usual.symbolSet,
  };
}

export const usePasswordOptions = createSettingsStore(
  {
    key: PASSWORD_OPTIONS_KEY,
    version: 1,
    defaults: () => ({ options: { ...PASSWORD_DEFAULTS } }),
    fix: (value, usual) => ({ options: readOptions(value.options, usual.options) }),
  },
  settingsHost,
  update => ({
    change: (change: Partial<PasswordOptions>) =>
      update(({ options }) => ({ options: { ...options, ...change } })),
  })
);
