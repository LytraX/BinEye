import { hintProps } from '@ui/controls/hint-tooltip';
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
import { itemPreview } from '@shared/tools/bitsmixer/list-preview';
import { DECODE_IMAGE } from '@shared/tools/bitsmixer/projection/converters';
import type { ListState } from './use-list';
import { ImageFacts } from '@/bitsmixer/features/image/image-facts';
import { StripWorking } from '@/bitsmixer/features/nodes/strip-working';
import cc from 'classcat';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';

type T = ReturnType<typeof useTranslation>['t'];

export { itemPreview };

/** "12 texts", "1 number", "3 byte values" */
export function itemsWord(t: T, item: string, count: number): string {
  return t(`tools.bitsmixer.list.items.${item}`, {
    count,
    formatted: count.toLocaleString('en-US'),
  });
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
  working,
}: {
  list: ListState;
  /** How far it is, where that is known */
  working?: string;
  lift?: BmLiftFacts;
  opId?: string;
}) {
  const { t } = useTranslation();
  if (list.state === 'error') {
    const text = errorText(list.error, opId);
    return (
      <span className={styles.stripError} {...hintProps({ state: text })}>
        {text}
      </span>
    );
  }
  if (list.state !== 'value') return <StripWorking line={working} />;
  const { info, first } = list.facts;
  const damaged = opId === DECODE_IMAGE && !lift && info.skipped > 0;
  const isImage = info.item === 'image';
  const firstText = first ? itemPreview(t, info.item, first) : '';
  return (
    <>
      <span className={styles.stripSize} data-bm-list-count={info.count}>
        {t('tools.bitsmixer.list.summary', { items: itemsWord(t, info.item, info.count) })}
      </span>
      {first && isImage && !damaged && (
        <span
          className={cc([styles.stripText, styles.stripFacts])}
          {...hintProps({ state: firstText })}
        >
          <ImageFacts text={firstText} />
        </span>
      )}
      {first && !isImage && (
        <span className={info.item === 'bytes' ? styles.stripHex : styles.stripText}>
          {firstText}
        </span>
      )}
      {!first && <span className={styles.stripQuiet}>{t('tools.bitsmixer.list.empty')}</span>}
      {info.skipped > 0 && (
        <span
          className={styles.stripQuiet}
          {...hintProps({
            state: damaged
              ? t('tools.bitsmixer.list.damagedHint', {
                  count: info.skipped,
                  item: info.firstSkipped,
                })
              : skippedHint(t, info, lift, opId),
          })}
          data-bm-list-skipped={info.skipped}
        >
          {t(`tools.bitsmixer.list.${damaged ? 'damaged' : 'skipped'}`, { count: info.skipped })}
        </span>
      )}
    </>
  );
}
