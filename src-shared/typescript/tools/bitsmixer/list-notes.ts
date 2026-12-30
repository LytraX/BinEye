/** What a list lacks, in the words of the strip that shows it */
import type { BmLiftFacts } from './client/types';
import type { Translate } from './limit-text';
import type { ListInfo } from './list-value';
import { errorText } from './ops';

/** The items Skip left out: how many, and the first ones with why */
export function skippedHint(
  t: Translate,
  info: Pick<ListInfo, 'skipped' | 'firstSkipped'>,
  lift: BmLiftFacts | undefined,
  opId: string | undefined
): string {
  const lines = [t('tools.bitsmixer.list.skippedHint', { count: info.skipped })];
  if (lift?.skippedList?.length) {
    for (const { item, error } of lift.skippedList) {
      const why = errorText({ ...error, values: error.values ?? {} }, opId);
      lines.push(t('tools.bitsmixer.list.skippedLine', { item, why }));
    }
    const more = (lift.skipped ?? 0) - lift.skippedList.length;
    if (more > 0) lines.push(t('tools.bitsmixer.list.skippedMore', { count: more }));
  } else if (info.firstSkipped) {
    lines.push(t('tools.bitsmixer.list.skippedFirst', { item: info.firstSkipped }));
  }
  return lines.join('\n');
}

/** The frames that All frames left out: those from the damage on */
export const damagedHint = (
  t: Translate,
  { skipped, firstSkipped }: Pick<ListInfo, 'skipped' | 'firstSkipped'>
): string => t('tools.bitsmixer.list.damagedHint', { count: skipped, item: firstSkipped });
