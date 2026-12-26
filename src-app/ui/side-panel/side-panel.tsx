/**
 * A side panel on the end side of a row: nothing while it's closed (it takes no width), the panel
 * while it's open. Its owner opens and closes it from a control of its own (a toolbar's toggle):
 * the panel holds no state, its owner gives the open state and the preferred width, and gets every
 * change.
 * - **The panel:** a header (the owner's) and the body. Its left edge is a splitter (`ui/controls/splitter`): a drag, the keys and a double-click
 *   change the preferred width. It's shown narrower while the row hasn't the room for it beside
 *   what the rest of the row keeps (`reserve`), and at its preferred width again when the room
 *   returns. Narrower than `min`, its body scrolls sideways and its header's buttons stay in
 *   reach.
 * - **Focus:** at each `focusAsk` (the owner's toggle used from the keyboard), the open panel
 *   focuses the element its owner marked `data-side-panel-focus` (the active tab, or the empty
 *   panel's heading).
 */
import React, { ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import cc from 'classcat';
import { Splitter } from '@ui/controls/splitter';
import { dropZoomWheel } from '@ui/own-wheel';
import { ownerWindowOf } from '@ui/owner-window';
import styles from './side-panel.module.scss';

/** The narrowest the panel is shown: its header's buttons in reach */
const MIN_SHOWN = 96;

export interface SidePanelProps {
  open: boolean;
  /** Bumped to move the focus into the panel (its owner's toggle used from the keyboard) */
  focusAsk?: number;
  /** The preferred width, in CSS pixels */
  width: number;
  onWidthChange: (width: number) => void;
  min: number;
  max: number;
  /** The width a double-click on the edge goes back to */
  defaultWidth: number;
  /** What the rest of the row keeps, in CSS pixels: the panel is never shown wider than the rest */
  reserve?: number;
  /** The panel's name for screen readers */
  label: string;
  resizeLabel: string;
  resizeHint?: string;
  /** The header's content (a tab strip) */
  header?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Data attribute values for proofs and styles */
  dataName?: string;
}

export function SidePanel({
  open,
  focusAsk = 0,
  width,
  onWidthChange,
  min,
  max,
  defaultWidth,
  reserve = 0,
  label,
  resizeLabel,
  resizeHint,
  header,
  children,
  className,
  dataName,
}: SidePanelProps) {
  const panelId = useId();
  const panelRef = useRef<HTMLElement>(null);
  // The focus asks already followed: only a newer one moves the focus
  const focusDone = useRef(focusAsk);
  // The row's width, for the width the panel is shown at
  const [row, setRow] = useState<number | null>(null);
  useLayoutEffect(() => {
    const parent = panelRef.current?.parentElement;
    if (!open || !parent) return;
    const measure = () => setRow(parent.clientWidth);
    measure();
    // The panel's own window: drawn in another window, it lays out there
    const win = ownerWindowOf(parent);
    if (typeof win.ResizeObserver === 'undefined') return;
    const observer = new win.ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [open]);
  const shown =
    row === null ? width : Math.max(MIN_SHOWN, Math.min(width, Math.floor(row - reserve)));

  useEffect(() => {
    const panel = panelRef.current;
    return open && panel ? dropZoomWheel(panel) : undefined;
  }, [open]);

  useEffect(() => {
    if (!open || focusAsk === focusDone.current) return;
    focusDone.current = focusAsk;
    const target =
      panelRef.current?.querySelector<HTMLElement>('[data-side-panel-focus]') ??
      panelRef.current?.querySelector<HTMLElement>('button');
    target?.focus();
  }, [open, focusAsk]);

  if (!open) return null;

  return (
    <aside
      ref={panelRef}
      id={panelId}
      className={cc([styles.panel, className])}
      style={{ width: shown, '--side-panel-min': `${min}px` } as React.CSSProperties}
      aria-label={label}
      data-side-panel={dataName ?? ''}
    >
      <div className={styles.header}>
        <div className={styles.headerContent}>{header}</div>
      </div>
      <div className={styles.body}>
        <div className={styles.bodyContent}>{children}</div>
      </div>
      <Splitter
        value={width}
        min={min}
        max={max}
        defaultValue={defaultWidth}
        edge="start"
        label={resizeLabel}
        title={resizeHint}
        controls={panelId}
        onChange={onWidthChange}
      />
    </aside>
  );
}
