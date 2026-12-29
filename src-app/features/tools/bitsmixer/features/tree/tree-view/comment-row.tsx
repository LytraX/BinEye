/**
 * The file's comments as rows of the Tree view.
 */
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { FORMAT, type RecordItem } from '@shared/tools/bitsmixer/record/record';
import { hintProps } from '@ui/controls/hint-tooltip';
import type { TreeRow } from '../tree-rows';
import type { RecordView } from '../use-record';
import { RowActions } from '../row-actions';
import styles from '../tree-view.module.scss';
import { INDENT } from './row-layout';

/** How much of a comment a row reads and shows (its first line) */
export const COMMENT_READ = 240;

/**
 * A comment row: the comment as written, quiet, at its place in the file. Not an item:
 * no path, no pin, no selection; its range on hover
 */
export function CommentRow({
  row,
  index,
  record,
  onMenu,
}: {
  row: TreeRow;
  index: number;
  record: RecordView;
  onMenu?: (item: RecordItem, anchor: HTMLElement, at?: { x: number; y: number }) => void;
}) {
  const { t } = useTranslation();
  const c = row.comment !== undefined ? record.comments?.[row.comment] : undefined;
  const raw = c ? record.bytes(c.offset, Math.min(c.length, COMMENT_READ)) : undefined;
  let text = raw ? new TextDecoder().decode(raw) : null;
  if (text !== null) {
    const br = text.search(/[\r\n]/);
    if (br >= 0 || (c && c.length > COMMENT_READ))
      text = (br >= 0 ? text.slice(0, br) : text) + ' …';
  }
  const open = (anchor: HTMLElement, at?: { x: number; y: number }) => {
    if (!c) return;
    onMenu?.(
      {
        offset: c.offset,
        length: c.length,
        kind: 'comment',
        format: FORMAT.json,
        flags: 0,
        style: 0,
        count: 0,
        first: 0,
        keyDelta: 0,
        keyLength: 0,
        keyOffset: 0,
        attrs: 0,
      },
      anchor,
      at
    );
  };
  return (
    <div
      className={cc([styles.row, styles.commentRow])}
      style={{ paddingLeft: 6 + row.depth * INDENT }}
      data-bm-tree-row={index}
      data-bm-tree-comment={row.comment}
      {...hintProps({
        state: c
          ? t('tools.bitsmixer.nodes.tree.commentRow', {
              size: c.length,
              offset: `0x${c.offset.toString(16).toUpperCase()}`,
            })
          : undefined,
      })}
      onMouseDown={e => e.preventDefault()}
      onContextMenu={e => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.closest<HTMLElement>('[data-bm-tree-view]')?.focus({ preventScroll: true });
        open(e.currentTarget, { x: e.clientX, y: e.clientY });
      }}
      onKeyDown={e => {
        if (!isShortcut(e, 'menu.open')) return;
        e.preventDefault();
        e.stopPropagation();
        open(e.currentTarget);
      }}
    >
      <span className={styles.comment}>{text ?? t('tools.bitsmixer.nodes.tree.row')}</span>
      {onMenu && c && (
        <RowActions
          tabIndex={-1}
          onClick={e => open(e.currentTarget.parentElement ?? e.currentTarget)}
        />
      )}
    </div>
  );
}
