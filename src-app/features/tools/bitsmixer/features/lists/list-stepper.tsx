/**
 * The Hex, Text and Image views on a list (bitsmixer-lists.md 4: one item at a time):
 * the item shown, its range in the list value (the view reads that range as its whole value, the
 * item's bytes exactly, nothing joined), and the stepper in the view's bar, "‹ 7 / 12 ›", as
 * Repeat's passes are stepped through.
 */
import { useCallback, useEffect, useState } from 'react';
import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import { LuChevronLeft, LuChevronRight } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { ListInfo } from '@shared/tools/bitsmixer/list-value';
import { useViewClient } from '@/bitsmixer/features/secrets/view-shows';
import type { WindowSlice } from '@/bitsmixer/features/hex/use-hex-windows';
import { readListItem } from '@shared/tools/bitsmixer/list-read';
import {
  IMAGE_TRAILER,
  readImageTrailer,
  type ImageInfo,
} from '@shared/tools/bitsmixer/image-value';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import { pageStateKey } from '@/bitsmixer/stores/open-chain';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { listValue, useListFacts, type ListState } from './use-list';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';

interface ItemSlice extends WindowSlice {
  image?: ImageInfo;
}

export interface ListView {
  list: ListState;
  info: ListInfo | null;
  /** The item shown, from 0 */
  index: number;
  setIndex(i: number): void;
  /**
   * Its range, as the view's value; null until it's read (or for an empty list). An image's is that
   * of its rows, and `image` says what it is
   */
  slice: ItemSlice | null;
  /**
   * `slice` is the range of the item at `index`, in the list as it is now. False for a moment after
   * a step or a change of the list, while `slice` is still the last one's
   */
  current: boolean;
}

/**
 * The item shown by the views that share one (a monitor's node and its sidebar tab), by key; kept
 * while one of them is shown
 */
const sharedItems = create<Record<string, number>>(() => ({}));
const sharedViews = new Map<string, number>();
/** The range of the item they show, by key: null while a list has none shown */
const shownItems = new Map<string, { offset: number; length: number } | null>();

/**
 * The item a monitor's views show of a list, for what acts on it from elsewhere (the node's menu's
 * Save): its range in the list value; null while none is shown; undefined when they show no list
 */
export function sharedListItem(key: string): { offset: number; length: number } | null | undefined {
  return shownItems.get(key);
}

/**
 * The key the views of one monitor share their item under: its node and its sidebar tab, or a
 * Report slot's view (its input) in the Report and in the Report's tab
 */
export function sharedListKey(monitor: string, input?: { node: string; port: string }): string {
  return JSON.stringify([monitor, input?.node ?? '', input?.port ?? '']);
}

/**
 * A list wired into a view (`active`): its facts, the item shown, and that item's range. The
 * views given the same `shared` key show the same item; without one, the view's item is its own
 */
export function useListView(
  node: string | null,
  port: string | undefined,
  active: boolean,
  shared?: string
): ListView {
  const ensureClient = useViewClient();
  const list = useListFacts(node ?? '', port, active && node !== null);
  const info = list.state === 'value' ? list.facts.info : null;
  const infoOf = list.state === 'value' ? list.facts.of : null;
  const value = listValue(node ?? '', port, useValueKey(node));
  const [own, setOwn] = useState(0);
  const sharedIndex = sharedItems(s => (shared === undefined ? undefined : s[shared]));
  const index = shared === undefined ? own : (sharedIndex ?? 0);
  const setIndex = useCallback(
    (i: number) => {
      if (shared === undefined) setOwn(i);
      else sharedItems.setState({ [shared]: i });
    },
    [shared]
  );
  useEffect(() => {
    if (shared === undefined) return;
    sharedViews.set(shared, (sharedViews.get(shared) ?? 0) + 1);
    return () => {
      const left = (sharedViews.get(shared) ?? 1) - 1;
      if (left > 0) {
        sharedViews.set(shared, left);
        return;
      }
      sharedViews.delete(shared);
      sharedItems.setState(s => {
        const rest = { ...s };
        delete rest[shared];
        return rest;
      }, true);
    };
  }, [shared]);
  const count = info?.count ?? 0;
  // A shorter list keeps the view on its last item
  useEffect(() => {
    if (index >= count && count > 0) setIndex(count - 1);
  }, [count, index, setIndex]);
  const [slice, setSlice] = useState<(ItemSlice & { of: string | null; index: number }) | null>(
    null
  );
  useEffect(() => {
    if (!node || !info || index >= info.count) {
      setSlice(null);
      return;
    }
    let gone = false;
    void ensureClient().then(async client => {
      try {
        const isImage = info.item === 'image';
        const it = await readListItem(
          client,
          node,
          port,
          info,
          index,
          isImage ? IMAGE_TRAILER : 0,
          10
        );
        if (!gone && it) {
          const image = isImage ? readImageTrailer(it.head) : null;
          const length = image ? image.rowBytes * image.height : it.length;
          setSlice({
            port,
            offset: it.offset,
            length,
            key: `${info.size}:${index}:${it.offset}:${length}`,
            ...(image ? { image } : {}),
            of: infoOf,
            index,
          });
        }
      } catch {
        // A new value is on its way: the next facts ask again
      }
    });
    return () => {
      gone = true;
    };
  }, [node, port, info, infoOf, index, ensureClient]);
  const listShown = active && node !== null;
  useEffect(() => {
    if (shared === undefined || !listShown) return;
    const item = slice && { offset: slice.offset, length: slice.length };
    shownItems.set(shared, item);
    return () => {
      if (shownItems.get(shared) === item) shownItems.delete(shared);
    };
  }, [shared, listShown, slice]);
  const shown = Math.min(index, Math.max(0, count - 1));
  const current = slice !== null && slice.of === value && slice.index === shown;
  return { list, info, index: shown, setIndex, slice, current };
}

/** Has the view's hidden Item at (`viewItemId`) give the item the stepper is at, while `active` */
export function useItemStep(view: string, active: boolean, index: number): void {
  const key = pageStateKey(view);
  useEffect(() => {
    if (active) usePinDrafts.getState().setStep(key, index);
  }, [active, key, index]);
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
        <HoverHint kind="help" hint={() => t('tools.bitsmixer.list.stepperHint')} />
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
