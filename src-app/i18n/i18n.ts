import { useCallback } from 'react';
import i18n, { type TOptions } from 'i18next';
import { initReactI18next, useTranslation as useI18nTranslation } from 'react-i18next';
import type { TranslationKey } from '@shared/i18n/keys';
import { i18nOptions } from '@shared/i18n/options';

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
  type TKey =
    | ExtractScopedKeys<TranslationKey, Scope>
    | `@(${string})`
    | `${string}@(${string})${string}`;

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
export type { PluralKey, TranslationKey } from '@shared/i18n/keys';
