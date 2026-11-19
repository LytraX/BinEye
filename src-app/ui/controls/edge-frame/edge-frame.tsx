/**
 * The edge (task 114 fix 1): Words' number input's frame, its chip pill on the middle of the
 * bottom edge and its corner button, as one component for every field drawn that way: Words'
 * number input (`CompactNumberInput`, `CompactNumberView`) and BitsMixer's Input field.
 *
 * - `EdgeFrame`: the frame's states: view (no box), hover (the amber tint and frame), editing (the
 *   dark ground and amber frame), error (red). The number input's frame is its own text element,
 *   styled from the same mixins (`_edge-frame.scss`).
 * - `EdgeStrip`: the strip under the frame, lifted so the pill sits on the frame's bottom edge.
 *   The field it belongs to takes the lift off its margin (`edgeClasses.host`).
 * - `EdgePill`: the quiet pill of chips, a rule between each, with the corner button at the
 *   row's right end. `EdgeChip`: a chip, plain or a control (a switch's side, lit when chosen).
 * - `EdgeCorner`: the corner button (copy), shown on the host's hover (`edgeClasses.cornerOnHover`)
 *   and, for a field typed into, while it has the focus (`edgeClasses.cornerOnFocus`).
 */
import React, { forwardRef } from 'react';
import cc from 'classcat';
import styles from './edge-frame.module.scss';

/** Classes the field around the edge puts on itself */
export const edgeClasses = {
  /** The field: the strip's lift off its bottom margin */
  host: styles.host,
  /** The corner shows while the pointer is over the element with this class */
  cornerOnHover: styles.cornerOnHover,
  /** ... and while the focus is in it */
  cornerOnFocus: styles.cornerOnFocus,
};

export interface EdgeFrameProps extends React.HTMLAttributes<HTMLDivElement> {
  /** The dark ground and the amber frame */
  editing?: boolean;
  /** The amber tint and frame on hover, in view (off for a value that can't be edited) */
  hoverable?: boolean;
  /** The error red */
  error?: boolean;
}

export const EdgeFrame = forwardRef<HTMLDivElement, EdgeFrameProps>(function EdgeFrame(
  { editing = false, hoverable = true, error = false, className, children, ...props },
  ref
) {
  return (
    <div
      ref={ref}
      className={cc([
        styles.frame,
        hoverable && !editing && styles.hoverable,
        editing && styles.editing,
        error && styles.error,
        className,
      ])}
      {...props}
    >
      {children}
    </div>
  );
});

export interface EdgeStripProps extends React.HTMLAttributes<HTMLDivElement> {
  /** The field is being edited: the strip steps back further while the value is typed */
  editing?: boolean;
}

export function EdgeStrip({
  editing = false,
  className,
  style,
  children,
  ...props
}: EdgeStripProps) {
  return (
    <div
      className={cc([styles.strip, className])}
      style={{ opacity: editing ? 0.6 : 0.8, ...style }}
      {...props}
    >
      {children}
    </div>
  );
}

export interface EdgePillProps extends React.HTMLAttributes<HTMLDivElement> {
  /** The corner button, at the row's right end */
  corner?: React.ReactNode;
}

export function EdgePill({ corner, className, children, ...props }: EdgePillProps) {
  return (
    <div className={styles.row}>
      <div className={cc([styles.pill, className])} {...props}>
        {children}
      </div>
      {corner}
    </div>
  );
}

export interface EdgeChipProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Lit: the chosen side of a switch */
  active?: boolean;
  /**
   * Can't be chosen here; still hoverable, so a hint inside it can say why (a disabled button
   * gets no pointer events)
   */
  unavailable?: boolean;
}

/** A chip that is a control; a plain chip is any element in the pill (a `span`) */
export const EdgeChip = forwardRef<HTMLButtonElement, EdgeChipProps>(function EdgeChip(
  { active = false, unavailable = false, className, onClick, children, ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type="button"
      className={cc([styles.chipButton, active && styles.chipActive, className])}
      aria-disabled={unavailable || undefined}
      onClick={unavailable ? undefined : onClick}
      {...props}
    >
      {children}
    </button>
  );
});

type EdgeCornerProps =
  | ({ as?: 'div' } & React.HTMLAttributes<HTMLDivElement>)
  | ({ as: 'button' } & React.ButtonHTMLAttributes<HTMLButtonElement>);

/** The corner button: a `div` as the number input has it, or a real `button` */
export function EdgeCorner({ as = 'div', className, ...props }: EdgeCornerProps) {
  const cls = cc([styles.corner, className]);
  return as === 'button' ? (
    <button
      type="button"
      className={cls}
      {...(props as React.ButtonHTMLAttributes<HTMLButtonElement>)}
    />
  ) : (
    <div className={cls} {...(props as React.HTMLAttributes<HTMLDivElement>)} />
  );
}
