import { useCallback } from 'react';
import i18n, { type TOptions } from 'i18next';
import { initReactI18next, useTranslation as useI18nTranslation } from 'react-i18next';
import { en } from './languages/en/en';

// Generate nested key union
// (safe: no recursion explosion)
type Join<K extends string, P extends string> = `${K}${P}`;

type NestedKeys<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : T[K] extends Record<string, unknown>
      ? K | Join<K, `.${NestedKeys<T[K]>}`>
      : K;
}[keyof T & string];

type AllKeys = NestedKeys<typeof en>;

/** Every translation key, in full (`tools.words.nodes.number`) */
export type TranslationKey = AllKeys;

// Scoped key extractor
type ExtractScopedKeys<All extends string, Scope extends string | undefined> = Scope extends string
  ? All extends `${Scope}.${infer Rest}`
    ? Rest
    : never
  : All;

void i18n
  .use(initReactI18next) // passes i18n down to react-i18next
  .init({
    resources: {
      en: { translation: en },
    },
    lng: 'en', // language to use, more information here: https://www.i18next.com/overview/configuration-options#languages-namespaces-resources
    // you can use the i18n.changeLanguage function to change the language manually: https://www.i18next.com/overview/api#changelanguage
    // if you're using a language detector, do not define the lng option
    keySeparator: '.',
    load: 'languageOnly',
    interpolation: {
      escapeValue: false, // react already safes from xss
      nestingPrefix: '@(',
    },
  });

function useTranslation<Scope extends string | undefined = undefined>(
  basePath?: Scope,
  ns?: string | string[]
) {
  const { t: originalT, ...rest } = useI18nTranslation(ns);

  // Key type depends on basePath
  type TKey = ExtractScopedKeys<AllKeys, Scope> | `@(${string})` | `${string}@(${string})${string}`;

  function t(key: TKey): string;
  function t(key: TKey, options: TOptions): string;
  function t(key: TKey, defaultValue: string): string;
  function t(key: TKey, defaultValue: string, options: TOptions): string;

  function t(
    key: TKey,
    ...params: [options?: TOptions] | [defaultValue: string, options?: TOptions]
  ): string {
    const fullKey = basePath ? `${basePath}.${key}` : key;
    return originalT(fullKey, ...params);
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const memoizedT = useCallback(t, [originalT, basePath]);

  return { t: memoizedT, ...rest };
}

export { i18n, useTranslation };
