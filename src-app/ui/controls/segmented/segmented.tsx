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
  /** This option can't be chosen here (its hint says why) */
  disabled?: boolean;
}

export interface SegmentedProps<V extends string> {
  options: readonly SegmentedOption<V>[];
  value: V;
  /** The control's name, for its accessible label */
  label: string;
  disabled?: boolean;
  /**
   * `md` (the default): the amount stepper's look, for a parameter row. `sm`: the chips' look of
   * the compact number (a quiet pill, small caps), for a switch on a field's edge (the Input node)
   */
  size?: 'md' | 'sm';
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
  size = 'md',
  onChange,
}: SegmentedProps<V>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const values = options.map(o => o.value);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const delta =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (!delta || disabled) return;
    e.preventDefault();
    const enabled = options.filter(o => !o.disabled).map(o => o.value);
    const next = stepOption(enabled, value, delta);
    if (next !== value) onChange(next);
    refs.current[values.indexOf(next)]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled}
      className={cc([styles.root, size === 'sm' && styles.small, disabled && styles.disabled])}
      onKeyDown={onKeyDown}
    >
      {options.map((o, i) => {
        const selected = o.value === value;
        return (
          <button
            key={o.value}
            ref={el => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={disabled || o.disabled}
            className={cc([styles.segment, selected && styles.selected])}
            onClick={() => !selected && onChange(o.value)}
          >
            {o.label}
            {o.hint && <HoverHint hint={() => o.hint ?? null} />}
          </button>
        );
      })}
    </div>
  );
}
