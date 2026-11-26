/**
 * The Hex and Text views on a list (task 131; bitsmixer-lists.md 4, decided: one item at a time):
 * the item shown, its range in the list value (the view reads that range as its whole value, the
 * item's bytes exactly, nothing joined), and the stepper in the view's bar, "‹ 7 / 12 ›", as
 * Repeat's passes are stepped through.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronLeft, LuChevronRight } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { ListInfo } from '@shared/tools/bitsmixer/list-value';
import { runtime } from '@/bitsmixer/engine/runtime';
import type { WindowSlice } from '@/bitsmixer/features/hex/use-hex-windows';
import { readListItem, useListFacts, type ListState } from './use-list';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';

export interface ListView {
  list: ListState;
  info: ListInfo | null;
  /** The item shown, from 0 */
  index: number;
  setIndex(i: number): void;
  /** Its range, as the view's value; null until it's read (or for an empty list) */
  slice: WindowSlice | null;
}

/** A list wired into a view (`active`): its facts, the item shown, and that item's range */
export function useListView(
  node: string | null,
  port: string | undefined,
  active: boolean
): ListView {
  const list = useListFacts(node ?? '', port, active && node !== null);
  const info = list.state === 'value' ? list.facts.info : null;
  const [index, setIndex] = useState(0);
  const count = info?.count ?? 0;
  // A shorter list keeps the view on its last item
  useEffect(() => {
    if (index >= count && count > 0) setIndex(count - 1);
  }, [count, index]);
  const [slice, setSlice] = useState<WindowSlice | null>(null);
  useEffect(() => {
    if (!node || !info || index >= info.count) {
      setSlice(null);
      return;
    }
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        const it = await readListItem(client, node, port, info, index, 0, 10);
        if (!gone && it) {
          setSlice({
            port,
            offset: it.offset,
            length: it.length,
            key: `${info.size}:${index}:${it.offset}:${it.length}`,
          });
        }
      } catch {
        // A new value is on its way: the next facts ask again
      }
    });
    return () => {
      gone = true;
    };
  }, [node, port, info, index]);
  return { list, info, index: Math.min(index, Math.max(0, count - 1)), setIndex, slice };
}

/** "‹ 7 / 12 ›" in a view's bar */
export function ListStepper({ view }: { view: Pick<ListView, 'info' | 'index' | 'setIndex'> }) {
  const { t } = useTranslation();
  const count = view.info?.count ?? 0;
  if (!view.info) return null;
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  return (
    <span className={styles.listStepper} data-bm-list-stepper onMouseDown={stop}>
      <button
        type="button"
        className={styles.monitorIcon}
        disabled={view.index <= 0}
        aria-label={t('tools.bitsmixer.list.previous')}
        onClick={() => view.setIndex(view.index - 1)}
      >
        <LuChevronLeft />
      </button>
      <span className={styles.listStepperText} data-bm-list-item={view.index + 1}>
        {count === 0
          ? t('tools.bitsmixer.list.noItems')
          : t('tools.bitsmixer.list.stepper', {
              item: (view.index + 1).toLocaleString('en-US'),
              n: count.toLocaleString('en-US'),
            })}
        <HoverHint hint={() => t('tools.bitsmixer.list.stepperHint')} />
      </span>
      <button
        type="button"
        className={styles.monitorIcon}
        disabled={view.index >= count - 1}
        aria-label={t('tools.bitsmixer.list.next')}
        onClick={() => view.setIndex(view.index + 1)}
      >
        <LuChevronRight />
      </button>
    </span>
  );
}
