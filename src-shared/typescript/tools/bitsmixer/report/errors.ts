import i18n from 'i18next';
import type { TranslationKey } from '@shared/i18n/keys';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { BmError } from '@shared/tools/bitsmixer/client/errors';

const ERRORS = 'nodes.report.errors.';
type NameIn<Key, Prefix extends string> = Key extends `${Prefix}${infer Name}` ? Name : never;
type ReportErrorName = NameIn<TranslationKey, `tools.bitsmixer.${typeof ERRORS}`>;

/** A failure of the Report's own, with the key of its text */
export function reportError(name: ReportErrorName, values?: Record<string, string>): BmError {
  const key = ERRORS + name;
  return new BmError('op-error', key, { key, values });
}

/** A failure as the reader sees it, in a slot or a message: an error with no key keeps its words */
export function reportErrorText(error: unknown): string {
  if (error instanceof BmError && error.key)
    return errorText({ key: error.key, values: error.values ?? {}, node: error.node });
  return error instanceof Error ? error.message : i18n.t('tools.bitsmixer.nodes.report.readFailed');
}
