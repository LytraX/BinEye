/** The options of the password made last, kept on this computer for the next one. Never a password */
import {
  PASSWORD_DEFAULTS,
  readPasswordOptions,
  type PasswordOptions,
} from '@shared/utils/password/password';
import { createSettingsStore, settingsHost } from '@utils/store/settings';

export const PASSWORD_OPTIONS_KEY = 'password-options';

export const usePasswordOptions = createSettingsStore(
  {
    key: PASSWORD_OPTIONS_KEY,
    version: 1,
    defaults: () => ({ options: { ...PASSWORD_DEFAULTS } }),
    fix: (value, usual) => ({
      options: readPasswordOptions({ ...value.options }, usual.options),
    }),
  },
  settingsHost,
  update => ({
    change: (change: Partial<PasswordOptions>) =>
      update(({ options }) => ({ options: { ...options, ...change } })),
  })
);
