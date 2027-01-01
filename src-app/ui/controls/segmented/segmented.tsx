import React, { useRef } from 'react';
import cc from 'classcat';
import { HoverHint } from '../hint-tooltip';
import styles from './segmented.module.scss';

export interface SegmentedOption<V extends string> {
  value: V;
  /** The short text in the segment */
  label: string;
  /** A longer text, shown on hover (the option's full name when the label is short) */
  hint?: string;
  /** A quiet word after the label, such as a count; it gives way where there is no room */
  note?: string;
  /**
   * Not offered: drawn faded, not chosen by a click or the arrow keys; its hint
   * says why. Not a disabled button, so the hint still shows on hover
   */
  off?: boolean;
  /** Data attributes for the option's button (the e2e checks' way in) */
  data?: Record<`data-${string}`, string>;
}

export interface SegmentedProps<V extends string> {
  options: readonly SegmentedOption<V>[];
  value: V;
  /** The control's name, for its accessible label */
  label: string;
  disabled?: boolean;
  /** As wide as its place, the segments with it; five or more fit a narrow one in smaller letters */
  fills?: boolean;
  onChange: (value: V) => void;
}

/** The option an arrow key moves to: the next or previous one, stopping at the ends */
export function stepOption<V>(values: readonly V[], current: V, delta: 1 | -1): V {
  const i = values.indexOf(current);
  if (i < 0) return values[0];
  return values[Math.min(Math.max(i + delta, 0), values.length - 1)];
}

/**
 * The segmented control (bitsmixer-nodes.md 4.2, `segmented`): 2 to 4 short options in one
 * outline, in the amount stepper's look (`amount-stepper/`); the chosen one is filled. A radio
 * group: the arrow keys move the choice.
 */
export function Segmented<V extends string>({
  options,
  value,
  label,
  disabled = false,
  fills = false,
  onChange,
}: SegmentedProps<V>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // The arrow keys move between the options offered
  const values = options.filter(o => !o.off || o.value === value).map(o => o.value);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const delta =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (!delta || disabled) return;
    e.preventDefault();
    const next = stepOption(values, value, delta);
    if (next !== value) onChange(next);
    refs.current[values.indexOf(next)]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled}
      className={cc([styles.root, disabled && styles.disabled, fills && styles.fills])}
      onKeyDown={onKeyDown}
    >
      {options.map(o => {
        const selected = o.value === value;
        return (
          <button
            key={o.value}
            ref={el => {
              refs.current[values.indexOf(o.value)] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-disabled={o.off || undefined}
            tabIndex={selected ? 0 : -1}
            disabled={disabled}
            className={cc([styles.segment, selected && styles.selected, o.off && styles.off])}
            onClick={() => !selected && !o.off && onChange(o.value)}
            {...o.data}
          >
            {o.label}
            {o.note && <span className={styles.note}>{o.note}</span>}
            {o.hint && (
              <HoverHint
                kind="both"
                stateHint={() => (o.off ? o.hint : null)}
                hint={() => o.hint ?? null}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
