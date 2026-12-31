/**
 * The Tree view on a list (bitsmixer-lists.md 4): the list as an array of its items, an
 * item a row (its index, its value as its type reads), read a screen at a time: the rows' index
 * entries in one window, then each row's first bytes. A row picked is selected; when the list's
 * items are ranges of a source (Split's input, a record's source) the hex and text views on that
 * source mark it, as a record's row does. Its value can be copied.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuPin } from 'react-icons/lu';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { rowAnchor } from '@ui/popover/row-anchor';
import { CopyIndicator } from '@ui/copy-feedback';
import { LIST_ENTRY, itemRange, type ListInfo } from '@shared/tools/bitsmixer/list-value';
import { normalizedPath } from '@shared/tools/bitsmixer/record/record';
import { COPY_MAX, type CopyWhat, type ReadRecord } from '@/bitsmixer/features/tree/copy';
import { CopyMenu, type CopyMenuAt } from '@/bitsmixer/features/tree/copy-menu';
import { RowActions } from '@/bitsmixer/features/tree/row-actions';
import {
  PreparedCopy,
  RowReader,
  useRowCopy,
  type ReaderTarget,
} from '@/bitsmixer/features/tree/row-reader';
import {
  RowValueError,
  sourcePages,
  VALUE_PAGE,
  type ValuePage,
} from '@/bitsmixer/features/tree/row-value';
import { numberText, numberWidth } from '@/bitsmixer/features/tree/pin-model';
import { useViewClient } from '@/bitsmixer/features/secrets/view-shows';
import { useHighlight, useMarksGoWith } from '@/bitsmixer/stores/highlight';
import { STALE_MS } from '@/bitsmixer/stores/old-results';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { itemPreview } from './list-strip';
import { listSources } from './list-sources';
import { ITEM_PREVIEW, type ListItem } from '@shared/tools/bitsmixer/list-read';
import styles from './list-tree.module.scss';

export const LIST_ROW_HEIGHT = 22;

/** What the rows showed before their list changed: its values alone, for its places are another's now */
interface KeptRows {
  item: ListInfo['item'];
  rows: Map<number, ListItem>;
}

/**
 * The rows [first, first + count): their ranges, then their first bytes. A new list of the same
 * output keeps the last one's in `kept` until these are here, or for a second
 */
function useRows(
  node: string,
  port: string | undefined,
  info: ListInfo,
  first: number,
  count: number
): { rows: Map<number, ListItem>; kept: KeptRows | null } {
  const ensureClient = useViewClient();
  const [rows, setRows] = useState(() => new Map<number, ListItem>());
  const [kept, setKept] = useState<KeptRows | null>(null);
  const shown = useRef({ node, port, item: info.item, rows, kept });
  // Another list: what was read is gone
  useEffect(() => {
    const was = shown.current;
    shown.current = { node, port, item: info.item, rows: new Map(), kept: null };
    if (was.node === node && was.port === port)
      shown.current.kept = was.rows.size ? { item: was.item, rows: was.rows } : was.kept;
    setRows(shown.current.rows);
    setKept(shown.current.kept);
    const timer = setTimeout(() => {
      shown.current.kept = null;
      setKept(null);
    }, STALE_MS);
    return () => clearTimeout(timer);
  }, [node, port, info]);
  useEffect(() => {
    const end = Math.min(info.count, first + count);
    if (first >= end) return;
    let gone = false;
    void ensureClient().then(async client => {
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
      const next = new Map(shown.current.rows);
      for (const [k, v] of got) next.set(k, v);
      shown.current.rows = next;
      setRows(next);
      if (got.size < want.length) return;
      shown.current.kept = null;
      setKept(null);
    });
    return () => {
      gone = true;
    };
  }, [node, port, info, first, count, ensureClient]);
  return { rows, kept };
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
  /** Pins a row: its item on a port of its own */
  onPin?: (index: number) => void;
  /** The list's engine node and port (its first output when absent) */
  node: string;
  port: string | undefined;
  info: ListInfo;
  width: number;
  height: number;
}) {
  const { t } = useTranslation();
  const ensureClient = useViewClient();
  const scroller = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ at: CopyMenuAt; index: number; target: ReaderTarget } | null>(
    null
  );
  const [reader, setReader] = useState<{
    target: ReaderTarget;
    pages: () => AsyncGenerator<ValuePage>;
  } | null>(null);
  const visible = Math.ceil(height / LIST_ROW_HEIGHT) + 1;
  const first = Math.max(0, Math.min(Math.floor(top / LIST_ROW_HEIGHT), info.count - 1));
  const { rows, kept } = useRows(node, port, info, first, visible);
  const selectedRow = selected === null ? undefined : rows.get(selected);
  const menuRow = menu && rows.get(menu.index);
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
  useMarksGoWith(monitor);

  const rowCopy = useRowCopy();
  useEffect(() => {
    setMenu(null);
    setReader(null);
    rowCopy.clear();
    // Discard any range captured for the previous list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node, port, info]);
  const read: ReadRecord = async (offset, length) => {
    if (!length) return new Uint8Array(0);
    const client = await ensureClient({ now: true });
    const { bytes } = await client.request(node, port, offset, length, { priority: 10 }).result;
    if (bytes.length !== length) throw new Error('Incomplete value');
    return bytes;
  };
  const pages = async function* (row: ListItem): AsyncGenerator<ValuePage> {
    if (info.item === 'text') {
      yield* sourcePages(read, row.offset, row.length);
    } else {
      const step = VALUE_PAGE / 2;
      for (let from = 0; from < row.length; from += step) {
        const n = Math.min(step, row.length - from);
        yield {
          text: itemText(info, await read(row.offset + from, n)),
          last: from + n === row.length,
        };
      }
      if (!row.length) yield { text: '', last: true };
    }
  };
  const copy = (row: ListItem, what: CopyWhat, target: ReaderTarget) =>
    rowCopy.copy(target, async () => {
      if (what === 'path') return normalizedPath([{ index: row.index }]);
      if (row.length > COPY_MAX) throw new RowValueError('tooLarge');
      let text = itemText(info, await read(row.offset, row.length));
      if (what === 'json') {
        if (info.item === 'text' || info.item === 'bytes') {
          text = JSON.stringify(text);
        } else if (info.item === 'number' && (!text || /NaN|Infinity/.test(text))) {
          throw new RowValueError('nonFinite');
        }
      }
      if (new TextEncoder().encode(text).length > COPY_MAX) throw new RowValueError('tooLarge');
      return text;
    });
  const focusTarget = (row: HTMLElement): ReaderTarget => {
    const anchor = scroller.current?.contains(row) ? scroller.current : row;
    return {
      anchor,
      position: anchor === row ? undefined : rowAnchor(anchor, row),
      restoreFocus: () =>
        (row.isConnected ? row : scroller.current)?.focus({ preventScroll: true }),
      copyControl: row.querySelector<HTMLElement>('[data-bm-row-actions]') ?? undefined,
    };
  };
  const openMenu = (index: number, anchor: HTMLElement, at?: CopyMenuAt) => {
    pick(index);
    if (!at) {
      const { right, bottom } = anchor.getBoundingClientRect();
      at = { x: right, y: bottom };
    }
    setMenu({ at, index, target: focusTarget(anchor) });
  };

  const shown = useMemo(() => {
    const out: number[] = [];
    for (let i = first; i < Math.min(info.count, first + visible); i++) out.push(i);
    return out;
  }, [first, visible, info.count]);
  const digits = String(Math.max(0, info.count - 1)).length;

  const copyHint = () =>
    t(rowCopy.unavailable ? 'ui.clipboard.refused' : 'tools.bitsmixer.nodes.tree.copy.button');
  return (
    <div className={styles.root} style={{ width, height }} data-bm-list-tree={monitor}>
      <div
        ref={scroller}
        tabIndex={-1}
        className={styles.scroller}
        style={{ height: height - LIST_ROW_HEIGHT }}
        onScroll={e => setTop((e.target as HTMLDivElement).scrollTop)}
        onWheel={e => e.stopPropagation()}
        onMouseDown={e => e.stopPropagation()}
      >
        <div style={{ height: info.count * LIST_ROW_HEIGHT, position: 'relative' }}>
          {shown.map(i => {
            const row = rows.get(i);
            const old = row ? undefined : kept?.rows.get(i);
            const reading = row && info.item === 'number' ? numberWidth(row.head) : null;
            const isPinned = !!pinned && (pinned.has(i) || pinned.has(i - info.count));
            return (
              <div
                data-node-control
                key={i}
                className={cc([
                  styles.row,
                  selected === i && styles.selected,
                  isPinned && styles.pinned,
                ])}
                style={{ top: i * LIST_ROW_HEIGHT, height: LIST_ROW_HEIGHT }}
                data-bm-list-row={i}
                tabIndex={i === (selected ?? first) ? 0 : -1}
                onClick={() => pick(i)}
                onKeyDown={e => {
                  if (row && isShortcut(e, 'menu.open')) {
                    e.preventDefault();
                    e.stopPropagation();
                    openMenu(i, e.currentTarget);
                  }
                }}
                onContextMenu={e => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (row) {
                    e.currentTarget.focus({ preventScroll: true });
                    openMenu(i, e.currentTarget, { x: e.clientX, y: e.clientY });
                  }
                }}
              >
                <span className={styles.index} style={{ minWidth: `${digits + 1}ch` }}>
                  {i}
                </span>
                <span className={cc([styles.value, info.item === 'bytes' && styles.hex])}>
                  {row
                    ? itemPreview(t, info.item, row)
                    : kept && old
                      ? itemPreview(t, kept.item, old)
                      : '…'}
                  {reading && <span className={styles.reading}> {reading}</span>}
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
                {row && (
                  <RowActions
                    tabIndex={i === (selected ?? first) ? 0 : -1}
                    onClick={e => {
                      const button = e.currentTarget;
                      const { right, bottom } = button.getBoundingClientRect();
                      openMenu(i, button.parentElement ?? button, {
                        x: right,
                        y: bottom,
                        trigger: button,
                      });
                    }}
                  />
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
          disabled={!selectedRow || selectedRow.length > COPY_MAX}
          aria-disabled={rowCopy.unavailable || undefined}
          aria-description={rowCopy.unavailable ? t('ui.clipboard.refused') : undefined}
          aria-label={t('tools.bitsmixer.nodes.tree.copy.button')}
          data-bm-list-copy
          onMouseDown={e => e.stopPropagation()}
          onClick={e => {
            if (!selectedRow || rowCopy.unavailable) return;
            const row = scroller.current?.querySelector<HTMLElement>(
              `[data-bm-list-row="${selectedRow.index}"]`
            );
            const target = focusTarget(row ?? e.currentTarget);
            void copy(selectedRow, 'value', { ...target, copyControl: e.currentTarget });
          }}
        >
          <CopyIndicator>
            <LuCopy />
          </CopyIndicator>
          <HoverHint
            kind="both"
            stateHint={() => (rowCopy.unavailable ? copyHint() : null)}
            hint={copyHint}
          />
        </button>
      </div>
      <CopyMenu
        at={menuRow ? (menu?.at ?? null) : null}
        hasKey={false}
        clipboardUnavailable={rowCopy.unavailable}
        valueTooLarge={!!menuRow && menuRow.length > COPY_MAX}
        onView={() => {
          if (menu && menuRow) {
            rowCopy.clear();
            setReader({ target: menu.target, pages: () => pages(menuRow) });
            setMenu(null);
          }
        }}
        onClose={() => setMenu(null)}
        onPick={what => {
          if (menu && menuRow) void copy(menuRow, what, menu.target);
        }}
      />
      {reader && <RowReader {...reader} onClose={() => setReader(null)} />}
      {rowCopy.prepared && <PreparedCopy target={rowCopy.prepared} onClose={rowCopy.clear} />}
    </div>
  );
}
