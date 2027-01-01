/** A limit that stopped a node or cut its value, in words */
import type { PluralKey, TranslationKey } from '@shared/i18n/keys';
import { formatSize } from '@shared/utils/format-size';

export type Translate = (
  key: TranslationKey | PluralKey,
  values?: Record<string, unknown>
) => string;

/** Which limit it was, and where it was met, as the engine says them */
export interface Cut {
  limit: string;
  value: string;
}

/** A cut's limit in words: the engine names it (outputBudget, time, maxInput) */
function cutLimitKey(limit: string | undefined): TranslationKey {
  return (
    limit === 'outputBudget' || limit === 'time' || limit === 'maxInput'
      ? `tools.bitsmixer.status.limits.${limit}`
      : 'tools.bitsmixer.status.limits.other'
  ) as TranslationKey;
}

/** Where a cut stopped: a size for a budget (the engine gives bytes), as it is otherwise */
function cutValue(cut: { limit: string; value: string } | undefined): string {
  if (!cut) return '';
  const n = Number(cut.value);
  return cut.limit !== 'time' && Number.isFinite(n) ? formatSize(n) : cut.value;
}

/** A value cut short at a limit */
export function cutLine(t: Translate, cut: Cut | undefined): string {
  return t('tools.bitsmixer.status.cut', {
    size: cutValue(cut),
    limit: t(cutLimitKey(cut?.limit)),
  });
}

/** A repeat that met its limit of passes, or of a pass's size; null for any other limit */
export function repeatLimitLine(
  t: Translate,
  cut: Cut | undefined,
  repeat: { passes?: number; last?: number } | undefined
): string | null {
  if (cut?.limit === 'passes')
    return t('tools.bitsmixer.repeat.limit', { max: Number(cut.value).toLocaleString() });
  // The size limit: the pass that would pass it, and the last kept
  if (cut?.limit === 'passSize')
    return t('tools.bitsmixer.repeat.sizeLimit', {
      size: formatSize(Number(cut.value)),
      pass: repeat?.passes ?? '',
      last: repeat?.last ?? '',
    });
  return null;
}
