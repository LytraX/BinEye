/** A value type in words, as a row or a list shows it (the type's label, a list's item type) */
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import type { Tr } from '@/bitsmixer/utils/tr';

/** A type's words on a row: "text", or a list's "list of texts" */
export function typeWords(t: Tr, type: string) {
  const item = itemOf(type);
  if (!item) return t(`tools.bitsmixer.types.${type}`, { defaultValue: type });
  return t('tools.bitsmixer.types.listOf', { items: t(`tools.bitsmixer.types.plural.${item}`) });
}
