/**
 * The Tree view on a list (task 131; bitsmixer-lists.md 4): the list as an array of its items, an
 * item a row (its index, its value as its type reads), read a screen at a time: the rows' index
 * entries in one window, then each row's first bytes. A row picked is selected; when the list's
 * items are ranges of a source (Split's input, a record's source) the hex and text views on that
 * source mark it, as a record's row does. Its value can be copied.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuPin } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { LIST_ENTRY, itemRange, type ListInfo } from '@shared/tools/bitsmixer/list-value';
import { numberText } from '@/bitsmixer/features/tree/pin-model';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { itemPreview } from './list-strip';
import { listSources } from './list-sources';
import { ITEM_PREVIEW, type ListItem } from './use-list';
import styles from './list-tree.module.scss';

export const LIST_ROW_HEIGHT = 22;
/** The most an item's copy takes (as a record row's copy) */
const COPY_MAX = 16 << 20;

/** The rows [first, first + count): their ranges, then their first bytes */
function useRows(
  node: string,
  port: string | undefined,
  info: ListInfo,
  first: number,
  count: number
): Map<number, ListItem> {
  const [rows, setRows] = useState(() => new Map<number, ListItem>());
  // Another list: what was read is gone
  useEffect(() => setRows(new Map()), [node, port, info]);
  useEffect(() => {
    const end = Math.min(info.count, first + count);
    if (first >= end) return;
    let gone = false;
    void runtime.ensureClient().then(async client => {
      const want: number[] = [];
      for (let i = first; i < end; i++) want.push(i);
      // The ranges: from the stride, or the index entries of the rows in one window
      let entries: Uint8Array | null = null;
      if (!info.stride) {
        try {
          entries = (
            await client.request(
              node,
              port,
              info.indexOffset + first * LIST_ENTRY,
              (end - first) * LIST_ENTRY,
              {
                priority: 9,
              }
            ).result
          ).bytes;
        } catch {
          return;
        }
      }
      const got = new Map<number, ListItem>();
      await Promise.all(
        want.map(async i => {
          const e = entries?.subarray((i - first) * LIST_ENTRY, (i - first + 1) * LIST_ENTRY);
          const r = itemRange(info, i, e);
          if (!r) return;
          const n = Math.min(ITEM_PREVIEW, r.length);
          try {
            const head =
              n > 0
                ? (await client.request(node, port, r.offset, n, { priority: 9 }).result).bytes
                : new Uint8Array(0);
            got.set(i, { index: i, offset: r.offset, length: r.length, head });
          } catch {
            // A new value is on its way
          }
        })
      );
      if (gone) return;
      setRows(prev => {
        const next = new Map(prev);
        for (const [k, v] of got) next.set(k, v);
        return next;
      });
    });
    return () => {
      gone = true;
    };
  }, [node, port, info, first, count]);
  return rows;
}

const utf8 = new TextDecoder();

/** An item's value as copied text: a text's text, a number's digits, true or false, bytes as hex */
function itemText(info: ListInfo, bytes: Uint8Array): string {
  switch (info.item) {
    case 'text':
      return utf8.decode(bytes);
    case 'number':
      return numberText(bytes) ?? '';
    case 'bool':
      return bytes[0] === 1 ? 'true' : 'false';
    default:
      return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  }
}

export function ListTree({
  monitor,
  node,
  port,
  info,
  width,
  height,
  pinned,
  onPin,
}: {
  /** The Tree monitor */
  monitor: string;
  /** The rows a pin points at, by their index (a negative one from the end) */
  pinned?: ReadonlySet<number>;
  /** Pins a row (task 131 fix 1): its item on a port of its own */
  onPin?: (index: number) => void;
  /** The list's engine node and port (its first output when absent) */
  node: string;
  port: string | undefined;
  info: ListInfo;
  width: number;
  height: number;
}) {
  const { t } = useTranslation();
  const scroller = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const visible = Math.ceil(height / LIST_ROW_HEIGHT) + 1;
  const first = Math.max(0, Math.min(Math.floor(top / LIST_ROW_HEIGHT), info.count - 1));
  const rows = useRows(node, port, info, first, visible);
  // Where the items' bytes are, when they're ranges of a source
  const sources = useSheetStore(s => (info.source ? listSources(s, node).join('|') : ''));

  const pick = (i: number) => {
    setSelected(i);
    const row = rows.get(i);
    const h = useHighlight.getState();
    if (row && sources) {
      h.setRange({
        values: sources.split('|'),
        offset: row.offset,
        length: Math.max(1, row.length),
        tree: monitor,
      });
    } else if (h.range?.tree === monitor) {
      h.setRange(null);
    }
  };
  // The mark goes with the monitor
  useEffect(
    () => () => {
      const h = useHighlight.getState();
      if (h.range?.tree === monitor) h.setRange(null);
    },
    [monitor]
  );

  const copy = async () => {
    if (selected === null) return;
    const row = rows.get(selected);
    if (!row || row.length > COPY_MAX) return;
    const client = await runtime.ensureClient();
    const w = await client.request(node, port, row.offset, row.length, { priority: 10 }).result;
    await navigator.clipboard.writeText(itemText(info, w.bytes));
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const shown = useMemo(() => {
    const out: number[] = [];
    for (let i = first; i < Math.min(info.count, first + visible); i++) out.push(i);
    return out;
  }, [first, visible, info.count]);
  const digits = String(Math.max(0, info.count - 1)).length;

  return (
    <div className={styles.root} style={{ width, height }} data-bm-list-tree={monitor}>
      <div
        ref={scroller}
        className={styles.scroller}
        style={{ height: height - LIST_ROW_HEIGHT }}
        onScroll={e => setTop((e.target as HTMLDivElement).scrollTop)}
        onWheel={e => e.stopPropagation()}
        onMouseDown={e => e.stopPropagation()}
      >
        <div style={{ height: info.count * LIST_ROW_HEIGHT, position: 'relative' }}>
          {shown.map(i => {
            const row = rows.get(i);
            const isPinned = !!pinned && (pinned.has(i) || pinned.has(i - info.count));
            return (
              <div
                key={i}
                className={cc([
                  styles.row,
                  selected === i && styles.selected,
                  isPinned && styles.pinned,
                ])}
                style={{ top: i * LIST_ROW_HEIGHT, height: LIST_ROW_HEIGHT }}
                data-bm-list-row={i}
                onClick={() => pick(i)}
              >
                <span className={styles.index} style={{ minWidth: `${digits + 1}ch` }}>
                  {i}
                </span>
                <span className={cc([styles.value, info.item === 'bytes' && styles.hex])}>
                  {row ? itemPreview(t, info.item, row) : '…'}
                </span>
                {onPin && (
                  <button
                    type="button"
                    className={styles.pin}
                    aria-label="pin"
                    data-bm-list-pin={i}
                    onMouseDown={e => e.stopPropagation()}
                    onClick={e => {
                      e.stopPropagation();
                      onPin(i);
                    }}
                  >
                    <LuPin />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className={styles.footer} style={{ height: LIST_ROW_HEIGHT }}>
        <span className={styles.footerText}>
          {selected !== null
            ? t('tools.bitsmixer.list.treeRow', { n: selected })
            : t('tools.bitsmixer.list.treeHint')}
        </span>
        <button
          type="button"
          className={styles.copy}
          disabled={selected === null}
          aria-label={t('tools.bitsmixer.nodes.tree.copy.button')}
          data-bm-list-copy
          onMouseDown={e => e.stopPropagation()}
          onClick={() => void copy()}
        >
          <LuCopy />
          <HoverHint
            hint={() =>
              copied
                ? t('tools.bitsmixer.nodes.tree.copy.done.value')
                : t('tools.bitsmixer.nodes.tree.copy.button')
            }
          />
        </button>
      </div>
    </div>
  );
}
