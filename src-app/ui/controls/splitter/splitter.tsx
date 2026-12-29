import { hintProps } from '@ui/controls/hint-tooltip';
/**
 * The splitter: the handle on a pane's edge that resizes it. It holds no size of its
 * own: its owner gives the size and its limits, and gets every new size, clamped. When the pane
 * (the handle's parent) is shown smaller than that size, because its owner caps it to the room
 * there is, a drag or a key starts from the size shown.
 * - **The pointer:** a drag moves the edge by the pointer's travel, in CSS pixels; from its first
 *   move a cover over the page keeps the cursor and takes the moves, so nothing under it (a
 *   sheet's canvas) pans or selects, and no text is selected. A double-click goes back to the
 *   default. The pointer doesn't focus the handle (the keyboard does).
 * - **The keyboard:** the handle is focusable (`role="separator"`, with its values); Left and Right
 *   (Up and Down for a horizontal one) step by `step`, Home and End go to the limits.
 * - **The look:** a few pixels to grab, laid over the pane's edge; a discreet line on hover, while
 *   dragging and on keyboard focus. It is placed absolutely: its owner's pane is `position:
 *   relative`, and the handle never takes room from what is beside it.
 */
import React, { useEffect, useRef, useState } from 'react';
import cc from 'classcat';
import { ownerWindowOf } from '@ui/owner-window';
import styles from './splitter.module.scss';

export interface SplitterLimits {
  min: number;
  max: number;
}

/** A size between the limits, a whole number of pixels; the minimum for one that isn't a number */
export function clampSize(value: number, { min, max }: SplitterLimits): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * The size a key gives, or `null` for a key the splitter doesn't take. `sign` is +1 when the
 * increasing key (Right, or Down for a horizontal splitter) grows the pane, -1 when it shrinks it
 */
export function sizeForKey(
  key: string,
  value: number,
  limits: SplitterLimits & { step: number },
  orientation: 'vertical' | 'horizontal' = 'vertical',
  sign: 1 | -1 = 1
): number | null {
  const [less, more] =
    orientation === 'vertical' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
  if (key === less) return clampSize(value - sign * limits.step, limits);
  if (key === more) return clampSize(value + sign * limits.step, limits);
  if (key === 'Home') return limits.min;
  if (key === 'End') return limits.max;
  return null;
}

export interface SplitterProps {
  /** The pane's size now, in CSS pixels */
  value: number;
  min: number;
  max: number;
  /** The size a double-click goes back to */
  defaultValue: number;
  /** A double-click does this instead, where it changes more than this pane */
  onReset?: () => void;
  /** A key's step (16 by default) */
  step?: number;
  /**
   * `vertical`: a line between two panes side by side, dragged left and right (the default);
   * `horizontal`: between panes one above the other
   */
  orientation?: 'vertical' | 'horizontal';
  /**
   * Which edge of its pane the handle is on: `end` (right or bottom, the default: dragging right
   * grows the pane) or `start` (left or top: dragging right shrinks it)
   */
  edge?: 'start' | 'end';
  /** Every new size, clamped to the limits; called only when it changes */
  onChange: (value: number) => void;
  /** The handle's name for screen readers */
  label: string;
  /** The hover (what a drag and a double-click do) */
  title?: string;
  /** The pane it resizes (`aria-controls`) */
  controls?: string;
  className?: string;
}

export function Splitter({
  value,
  min,
  max,
  defaultValue,
  onReset,
  step = 16,
  orientation = 'vertical',
  edge = 'end',
  onChange,
  label,
  title,
  controls,
  className,
}: SplitterProps) {
  const [dragging, setDragging] = useState(false);
  const limits = { min, max };
  const sign = edge === 'end' ? 1 : -1;
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  const set = (next: number) => {
    const clamped = clampSize(next, limits);
    if (clamped !== valueRef.current) onChangeRef.current(clamped);
  };

  // The size a drag or a key starts from: the pane's as shown when its owner shows it smaller than
  // `value` (a pane capped by the room there is), so the edge moves from where it is
  const startSize = (handle: HTMLElement): number => {
    const pane = handle.parentElement?.getBoundingClientRect();
    const shown = pane ? Math.round(orientation === 'vertical' ? pane.width : pane.height) : 0;
    return shown > 0 && shown < valueRef.current ? shown : valueRef.current;
  };

  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    // No text selection, no focus change of the page, and nothing under it sees the press. The
    // handle takes no focus from the pointer, so its line isn't left on after a drag
    e.preventDefault();
    e.stopPropagation();
    const start = orientation === 'vertical' ? e.clientX : e.clientY;
    const startValue = startSize(e.currentTarget as HTMLElement);
    const win = ownerWindowOf(e.currentTarget as HTMLElement);
    let moved = false;
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end();
      const at = orientation === 'vertical' ? ev.clientX : ev.clientY;
      // The cover goes up at the first move, not at the press: a click's release must land on the
      // handle, or the browser sends no double-click to it
      if (!moved) {
        moved = true;
        setDragging(true);
      }
      set(startValue + sign * (at - start));
    };
    const end = () => {
      win.removeEventListener('mousemove', move, true);
      win.removeEventListener('mouseup', end, true);
      win.removeEventListener('blur', end);
      cleanup.current = null;
      setDragging(false);
    };
    // Captured, so the moves go to the splitter before anything else on the page (of the window
    // the splitter is in)
    win.addEventListener('mousemove', move, true);
    win.addEventListener('mouseup', end, true);
    win.addEventListener('blur', end);
    cleanup.current = end;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const from = startSize(e.currentTarget as HTMLElement);
    const next = sizeForKey(e.key, from, { min, max, step }, orientation, sign);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    set(next);
  };

  return (
    <>
      <div
        role="separator"
        tabIndex={0}
        aria-orientation={orientation}
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-label={label}
        aria-controls={controls}
        {...hintProps({ help: dragging ? undefined : title })}
        className={cc([
          styles.handle,
          styles[orientation],
          styles[edge],
          dragging && styles.dragging,
          className,
        ])}
        data-splitter
        onMouseDown={onMouseDown}
        onDoubleClick={onReset ?? (() => set(defaultValue))}
        onKeyDown={onKeyDown}
      />
      {dragging && <div className={cc([styles.cover, styles[orientation]])} data-splitter-cover />}
    </>
  );
}
