/** A value type in words, as a row or a list shows it (the type's label, a list's item type) */
import { itemOf } from '@shared/tools/bitsmixer/list-types';

/** A type's words on a row: "text", or a list's "list of texts" */
export function typeWords(t: (k: string, v?: Record<string, unknown>) => string, type: string) {
  const item = itemOf(type);
  if (!item) return t(`tools.bitsmixer.types.${type}`);
  return t('tools.bitsmixer.types.listOf', { items: t(`tools.bitsmixer.types.plural.${item}`) });
}
