/** The app's texts for the program: i18next with the app's own options, without React */
import i18n from 'i18next';
import type { TranslationKey } from '@i18n';
import { i18nOptions } from '@i18n/options';

// The program has no timer, so nothing may wait for one
void i18n.init({ ...i18nOptions, initAsync: false });

/** A text with a form for one and another for more, by its name without them */
type PluralKey = TranslationKey extends infer Key
  ? Key extends `${infer Name}_other`
    ? Name
    : never
  : never;

/** A sentence of the app's or the program's own */
export function say(key: TranslationKey | PluralKey, values?: Record<string, unknown>): string {
  return i18n.t(key as TranslationKey, { program: i18n.t('cli.program'), ...values });
}

/** Whether the texts have a sentence for a key that comes from elsewhere */
export function hasText(key: string): key is TranslationKey {
  return i18n.exists(key);
}
