/** i18next's options: the app and the command-line program read the same texts in the same way */
import type { InitOptions } from 'i18next';
import { en } from './languages/en/en';

export const i18nOptions = {
  resources: {
    en: { translation: en },
  },
  lng: 'en',
  keySeparator: '.',
  load: 'languageOnly',
  interpolation: {
    // React escapes what it shows, and a terminal has nothing to escape for
    escapeValue: false,
    nestingPrefix: '@(',
  },
} satisfies InitOptions;
