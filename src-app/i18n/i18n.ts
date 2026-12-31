import { useCallback } from 'react';
import i18n, { type TOptions } from 'i18next';
import { initReactI18next, useTranslation as useI18nTranslation } from 'react-i18next';
import type { en } from './languages/en/en';
import { i18nOptions } from './options';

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

/** A text with a form for one and another for more, by its name without them */
export type PluralKey = TranslationKey extends infer Key
  ? Key extends `${infer Name}_other`
    ? Name
    : never
  : never;

// Scoped key extractor
type ExtractScopedKeys<All extends string, Scope extends string | undefined> = Scope extends string
  ? All extends `${Scope}.${infer Rest}`
    ? Rest
    : never
  : All;

void i18n
  .use(initReactI18next) // passes i18n down to react-i18next
  .init(i18nOptions);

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
