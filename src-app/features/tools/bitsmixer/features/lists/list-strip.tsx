/**
 * A list output's strip (UI.md, "Lists"): "list · 12 texts", then its first item as its
 * type reads (a text's first line, a number, true or false, a bytes item's first bytes as hex), and
 * the items Skip left out ("3 skipped", their positions on hover). Read from the list's trailer and
 * its first item (`useListFacts`), never the whole list.
 */
import { useTranslation } from 'react-i18next';
import type { BmLiftFacts } from '@shared/tools/bitsmixer/client/types';
import type { ListInfo } from '@shared/tools/bitsmixer/list-value';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { numberText } from '@/bitsmixer/features/tree/pin-model';
import { firstLine } from '@/bitsmixer/utils/format';
import { hexPairs } from '@shared/utils/hex';
import type { ListItem } from '@shared/tools/bitsmixer/list-read';
import type { ListState } from './use-list';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';

type T = ReturnType<typeof useTranslation>['t'];

/** "12 texts", "1 number", "3 byte values" */
export function itemsWord(t: T, item: string, count: number): string {
  return t(`tools.bitsmixer.list.items.${item}`, {
    count,
    formatted: count.toLocaleString('en-US'),
  });
}

/** What an item shows in a line: its type's reading of its first bytes */
export function itemPreview(t: T, item: string, it: ListItem): string {
  switch (item) {
    case 'text': {
      const line = firstLine(it.head, it.length);
      return `“${line.text}${line.more ? '…' : ''}”`;
    }
    case 'number':
      return numberText(it.head) ?? t('tools.bitsmixer.list.unknownNumber');
    case 'bool':
      return it.head[0] === 1 ? 'true' : 'false';
    default:
      return it.length === 0
        ? t('tools.bitsmixer.list.emptyItem')
        : `${hexPairs(it.head.subarray(0, 12))}${it.length > 12 ? ' …' : ''}`;
  }
}

/** The skipped items' hover: how many, and the first ones with why */
export function skippedHint(
  t: T,
  info: ListInfo,
  lift: BmLiftFacts | undefined,
  opId: string | undefined
): string {
  const lines = [t('tools.bitsmixer.list.skippedHint', { count: info.skipped })];
  if (lift?.skippedList?.length) {
    for (const s of lift.skippedList) {
      lines.push(
        t('tools.bitsmixer.list.skippedLine', {
          item: s.item,
          why: errorText({ ...s.error, values: s.error.values ?? {} }, opId),
        })
      );
    }
    if ((lift.skipped ?? 0) > lift.skippedList.length) {
      lines.push(
        t('tools.bitsmixer.list.skippedMore', {
          count: (lift.skipped ?? 0) - lift.skippedList.length,
        })
      );
    }
  } else if (info.firstSkipped) {
    lines.push(t('tools.bitsmixer.list.skippedFirst', { item: info.firstSkipped }));
  }
  return lines.join('\n');
}

export function ListStripContent({
  list,
  lift,
  opId,
}: {
  list: ListState;
  lift?: BmLiftFacts;
  opId?: string;
}) {
  const { t } = useTranslation();
  if (list.state === 'error') {
    const text = errorText(list.error, opId);
    return (
      <span className={styles.stripError} title={text}>
        {text}
      </span>
    );
  }
  if (list.state !== 'value') {
    return <span className={styles.stripQuiet}>{t('tools.bitsmixer.strip.working')}</span>;
  }
  const { info, first } = list.facts;
  return (
    <>
      <span className={styles.stripSize} data-bm-list-count={info.count}>
        {t('tools.bitsmixer.list.summary', { items: itemsWord(t, info.item, info.count) })}
      </span>
      {first ? (
        <span className={info.item === 'bytes' ? styles.stripHex : styles.stripText}>
          {itemPreview(t, info.item, first)}
        </span>
      ) : (
        <span className={styles.stripQuiet}>{t('tools.bitsmixer.list.empty')}</span>
      )}
      {info.skipped > 0 && (
        <span
          className={styles.stripQuiet}
          title={skippedHint(t, info, lift, opId)}
          data-bm-list-skipped={info.skipped}
        >
          {t('tools.bitsmixer.list.skipped', { count: info.skipped })}
        </span>
      )}
    </>
  );
}
