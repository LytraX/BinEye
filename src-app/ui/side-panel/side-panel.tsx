/**
 * A side panel on the end side of a row: a slim rail while it's closed, the panel while it's open.
 * It holds no state of its own: its owner gives the open state and the preferred width, and gets
 * every change.
 * - **The rail:** a button that opens the panel (Enter or Space from the keyboard), and what the
 *   owner puts under it.
 * - **The panel:** a header (the owner's, then a button that closes the panel to its rail) and the
 *   body. Its left edge is a splitter (`ui/controls/splitter`): a drag, the keys and a double-click
 *   change the preferred width. It's shown narrower while the row hasn't the room for it beside
 *   what the rest of the row keeps (`reserve`), and at its preferred width again when the room
 *   returns. Narrower than `min`, its body scrolls sideways and its header's buttons stay in
 *   reach.
 * - **Focus:** opened from the keyboard, the panel focuses the element its owner marked
 *   `data-side-panel-focus` (the active tab, or the empty panel's heading); closed from its button,
 *   focus goes back to the rail's button.
 */
import React, { ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import cc from 'classcat';
import { LuPanelRightClose, LuPanelRightOpen } from 'react-icons/lu';
import { Splitter } from '@ui/controls/splitter';
import styles from './side-panel.module.scss';

/** The narrowest the panel is shown: its header's buttons in reach */
const MIN_SHOWN = 96;

export interface SidePanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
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
  openLabel: string;
  closeLabel: string;
  resizeLabel: string;
  resizeHint?: string;
  /** The header's content before the close button (a tab strip) */
  header?: ReactNode;
  /** Under the rail's open button */
  rail?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Data attribute values for proofs and styles */
  dataName?: string;
}

export function SidePanel({
  open,
  onOpenChange,
  width,
  onWidthChange,
  min,
  max,
  defaultWidth,
  reserve = 0,
  label,
  openLabel,
  closeLabel,
  resizeLabel,
  resizeHint,
  header,
  rail,
  children,
  className,
  dataName,
}: SidePanelProps) {
  const panelId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const railButton = useRef<HTMLButtonElement>(null);
  // Where focus goes once the panel or the rail is drawn: set by a keyboard open or a close
  const focusNext = useRef<'panel' | 'rail' | null>(null);
  // The row's width, for the width the panel is shown at
  const [row, setRow] = useState<number | null>(null);
  useLayoutEffect(() => {
    const parent = panelRef.current?.parentElement;
    if (!open || !parent) return;
    const measure = () => setRow(parent.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [open]);
  const shown =
    row === null ? width : Math.max(MIN_SHOWN, Math.min(width, Math.floor(row - reserve)));

  useEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (next === 'panel' && open) {
      const target =
        panelRef.current?.querySelector<HTMLElement>('[data-side-panel-focus]') ??
        panelRef.current?.querySelector<HTMLElement>('button');
      target?.focus();
    } else if (next === 'rail' && !open) {
      railButton.current?.focus();
    }
  }, [open]);

  if (!open) {
    return (
      <aside
        id={panelId}
        className={cc([styles.rail, className])}
        aria-label={label}
        data-side-panel-rail={dataName ?? ''}
      >
        <button
          ref={railButton}
          type="button"
          className={styles.iconButton}
          aria-label={openLabel}
          title={openLabel}
          aria-expanded={false}
          data-side-panel-open
          onClick={e => {
            // A click from the keyboard (Enter or Space) has no pointer position
            if (e.detail === 0) focusNext.current = 'panel';
            onOpenChange(true);
          }}
        >
          <LuPanelRightOpen />
        </button>
        {rail}
      </aside>
    );
  }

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
        <button
          type="button"
          className={styles.iconButton}
          aria-label={closeLabel}
          title={closeLabel}
          aria-expanded
          aria-controls={panelId}
          data-side-panel-close
          onClick={() => {
            focusNext.current = 'rail';
            onOpenChange(false);
          }}
        >
          <LuPanelRightClose />
        </button>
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
