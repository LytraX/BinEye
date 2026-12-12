/**
 * The copy menu of a Tree monitor's row and of a pin: the app's `ContextMenu`
 * (as the node statuses use it), opened where the right-click was. Copy value, Copy as JSON, Copy
 * key (when the item is an object's member), Copy path. A row's menu also has a Query group:
 * queries made from the row, each with its expression and count.
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { MenuHeader } from '@ui/menu/menu-header';
import { layers } from '@ui/layers';
import { formatSize } from '../nodes/repeat-size';
import { COPY_MAX } from './copy';
import type { CopyWhat } from './copy';
import styles from './tree-view.module.scss';

/** An entry of the menu's Query group: its words, its expression and count, its action */
export interface QueryEntry {
  label: string;
  detail: ReactNode;
  onPick: () => void;
}

export interface CopyMenuAt {
  x: number;
  y: number;
  trigger?: HTMLElement;
}

type RowAction = CopyWhat | 'keyValue' | 'view';

export function rowMenuActions(hasKey: boolean): RowAction[] {
  return hasKey ? ['view', 'key', 'value', 'keyValue', 'json'] : ['view', 'value', 'json'];
}

/**
 * The Query group's title, in line with the items' text (a component: the menu hands its items
 * props of its own, which a DOM element mustn't get)
 */
function QueryHeader({ title }: { title: string }) {
  return (
    <div className={styles.queryHeader}>
      <MenuHeader title={title} />
    </div>
  );
}

/** A point the menu opens at (Popper takes a virtual element) */
function virtualAt(at: CopyMenuAt) {
  return {
    getBoundingClientRect: () =>
      ({
        x: at.x,
        y: at.y,
        left: at.x,
        top: at.y,
        right: at.x,
        bottom: at.y,
        width: 0,
        height: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  };
}

export function CopyMenu({
  at,
  hasKey,
  hasPath = true,
  valueTooLarge,
  keyTooLarge,
  keyValueTooLarge,
  clipboardUnavailable,
  onView,
  onCopyKeyValue,
  asWritten,
  onPick,
  onClose,
  queries,
  queryTitle,
  xml,
  html,
  showSpace,
  onShowSpace,
  comments,
  showComments,
  onShowComments,
}: {
  at: CopyMenuAt | null;
  hasKey: boolean;
  hasPath?: boolean;
  valueTooLarge?: boolean;
  keyTooLarge?: boolean;
  keyValueTooLarge?: boolean;
  clipboardUnavailable?: boolean;
  onView?: () => void;
  onCopyKeyValue?: () => void;
  /** A YAML or TOML tree's: the item's own text is copied as written, not as JSON */
  asWritten?: boolean;
  onPick: (what: CopyWhat) => void;
  onClose: () => void;
  /** A Tree monitor's row: the Query group, under its title (where it goes) */
  queries?: readonly QueryEntry[];
  queryTitle?: string;
  /** An XML tree: Copy XPath, and the white space toggle */
  xml?: boolean;
  /** An HTML tree: Copy as CSS selector too */
  html?: boolean;
  showSpace?: boolean;
  onShowSpace?: () => void;
  /** The file's comments: how many, and the toggle that shows them as rows */
  comments?: number;
  showComments?: boolean;
  onShowComments?: () => void;
}) {
  const { t } = useTranslation();
  if (!at) return null;
  const reason = (tooLarge: boolean | undefined) =>
    tooLarge
      ? t('tools.bitsmixer.nodes.tree.copy.tooLarge', { max: formatSize(COPY_MAX) })
      : clipboardUnavailable
        ? t('ui.clipboard.refused')
        : undefined;
  const item = (what: RowAction, disabled = false, why?: string) => (
    <ContextMenu.Item
      key={what}
      label={t(
        what === 'json' && asWritten
          ? 'tools.bitsmixer.nodes.tree.copy.asWritten'
          : what === 'path' && xml
            ? 'tools.bitsmixer.nodes.tree.copy.xpath'
            : what === 'key' && xml
              ? 'tools.bitsmixer.nodes.tree.copy.name'
              : `tools.bitsmixer.nodes.tree.copy.${what}`
      )}
      disabled={disabled || !!why}
      detail={why}
      onAction={() =>
        what === 'view' ? onView?.() : what === 'keyValue' ? onCopyKeyValue?.() : onPick(what)
      }
    />
  );
  return (
    <ContextMenu
      open
      anchorEl={virtualAt(at) as unknown as HTMLElement}
      placement="bottom-start"
      triggerEl={at.trigger}
      zIndex={layers.valuePopover}
      onClose={onClose}
    >
      {onView
        ? rowMenuActions(hasKey).map(what =>
            item(
              what,
              false,
              what === 'view'
                ? undefined
                : reason(
                    what === 'key'
                      ? keyTooLarge
                      : what === 'keyValue'
                        ? keyTooLarge || valueTooLarge || keyValueTooLarge
                        : valueTooLarge
                  )
            )
          )
        : [item('value', valueTooLarge), item('json', valueTooLarge), item('key', !hasKey)]}
      {hasPath && <ContextMenu.Divider />}
      {hasPath && item('path', false, reason(false))}
      {hasPath && html && item('css', false, reason(false))}
      {xml && onShowSpace && <ContextMenu.Divider />}
      {xml && onShowSpace && (
        <ContextMenu.Item
          label={t(
            showSpace
              ? 'tools.bitsmixer.nodes.tree.xml.hideSpace'
              : 'tools.bitsmixer.nodes.tree.xml.showSpace'
          )}
          onAction={onShowSpace}
        />
      )}
      {!!comments && onShowComments && <ContextMenu.Divider />}
      {!!comments && onShowComments && (
        <ContextMenu.Item
          label={t(
            showComments
              ? 'tools.bitsmixer.nodes.tree.hideComments'
              : 'tools.bitsmixer.nodes.tree.showComments',
            { count: comments, n: comments.toLocaleString('en-US') }
          )}
          onAction={onShowComments}
        />
      )}
      {queries && queries.length > 0 && <ContextMenu.Divider />}
      {queries && queries.length > 0 && <QueryHeader title={queryTitle ?? ''} />}
      {(queries ?? []).map((q, k) => (
        <ContextMenu.Item
          key={`${k} ${q.label}`}
          label={q.label}
          detail={q.detail}
          onAction={q.onPick}
        />
      ))}
    </ContextMenu>
  );
}
