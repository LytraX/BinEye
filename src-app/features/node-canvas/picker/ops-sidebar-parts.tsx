/**
 * What the operations sidebar and a tool's slots are made of: an entry, a group, the slots, and the
 * small buttons a slot draws with the sidebar's own look.
 */
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import cc from 'classcat';
import { LuPin } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { SidebarSearchEntry } from '@shared/utils/sidebar-search';
import styles from './ops-sidebar.module.scss';

/** An entry: a way to add a node. A tool's own carries what it adds besides */
export interface SidebarEntry extends SidebarSearchEntry {
  /** Its group's key */
  group: string;
  color: string;
  /** Its name whole, when the title is one shortened for the row */
  fullName?: string;
  /** What the hover says it does, for a tool whose search doesn't look in those words; else it's the
   * description */
  hover?: string;
  /** A line under the title: how the entry is used */
  note?: string;
  /** The note's longer words, in the entry's hover (the note's own when not given) */
  noteHint?: string;
  /** A thin line goes before it in its group, setting it and the next ones apart */
  dividerBefore?: boolean;
}

/** A group, in the order given: its name, and its heading's hover */
export interface SidebarGroupSpec {
  key: string;
  name: string;
  hint?: string;
}

/** A group as it's shown: its key and its entries in their order */
export interface ShownGroup<E> {
  key: string;
  entries: readonly E[];
}

/** A row's own attributes and handlers; a key it takes (`preventDefault`) isn't the sidebar's */
export type SidebarRowProps = Pick<
  HTMLAttributes<HTMLElement>,
  'className' | 'title' | 'onContextMenu' | 'onPointerDown' | 'onKeyDown'
>;

/** A tool's own parts, each optional; one that gives nothing for an entry leaves the sidebar's */
export interface SidebarSlots<E> {
  /** In place of the colour bar, in the row and in the drag's ghost */
  mark?: (entry: E) => ReactNode;
  /** In place of the title and its note */
  title?: (entry: E) => ReactNode;
  /** After the title, at the far right before the pin (a signature, a symbol) */
  trail?: (entry: E) => ReactNode;
  /** The row's end, in place of its pin */
  end?: (entry: E, pinned: boolean) => ReactNode;
  /** Attributes and handlers added to the row; a `title` it gives is in place of the sidebar's */
  rowProps?: (entry: E) => SidebarRowProps | undefined;
  /** Before a row (a line of text over the first of some) */
  before?: (entry: E, group: ShownGroup<E>) => ReactNode;
  /** A group's own buttons, at its title's end */
  groupTools?: (group: string) => ReactNode;
  /** An open group that lists nothing: what it says */
  groupEmpty?: (group: string) => ReactNode;
}

/** The class of an icon a tool gives as a row's `mark`, in place of the colour bar */
export function rowIconClass(): string {
  return styles.rowIcon;
}

/** A row's button at its end, shown on the row's hover or focus, or always (`shown`) */
export function RowAction({
  shown = false,
  className,
  ...rest
}: { shown?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      tabIndex={-1}
      className={cc([styles.rowAction, shown && styles.rowActionShown, className])}
      onMouseDown={e => e.stopPropagation()}
      {...rest}
    />
  );
}

/** The mark of a pinned row: the pin in its amber */
export function PinnedIcon({ className }: { className?: string }) {
  return <LuPin className={cc([styles.pinnedIcon, className])} aria-hidden />;
}

/** A quiet icon button in a group's title */
export function GroupTool({
  label,
  hint = label,
  ...rest
}: { label: string; hint?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const { children, ...button } = rest;
  return (
    <button type="button" className={styles.iconButton} aria-label={label} {...button}>
      {children}
      <HoverHint hint={() => hint} placement="top" />
    </button>
  );
}
