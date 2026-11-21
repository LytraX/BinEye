/**
 * A number field (task 123 fix 2): a whole number between bounds, edited in place in the edge
 * (`EdgeField`: its look, its focus ring, its check's red state with the reason on hover), with a
 * small pair of spin buttons inside the frame's right edge.
 *
 * - **The buttons** step by `step`; held, they repeat (a short delay, then faster). Each is
 *   disabled at its bound. They don't take the focus from the text, and aren't in the tab order:
 *   the keys do the same.
 * - **Keys:** Up/Down step; Shift+Up/Down and PageUp/PageDown step by 10 × `step`; Home/End go to
 *   `min`/`max`. Enter confirms a typed text, Escape puts the value back (the edge field's keys).
 * - **The wheel** steps only while the field has the focus, so scrolling the canvas or a popover
 *   never changes a number; then the wheel is the field's (the canvas doesn't zoom).
 * - **Bounds:** a typed text outside `min..max` is red, with the range, and isn't sent; a step is
 *   clamped to them.
 *
 * Whole numbers only. Decimals would go in `parseNumber` (the text's form), `stepFrom` (rounding
 * a step to the step's decimals) and `rangeProblem`'s message.
 */
import React, { useEffect, useRef } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { EdgeField, type EdgeFieldHandle } from '../edge-field/edge-field';
import styles from './number-field.module.scss';

export interface NumberFieldProps {
  value: number;
  min: number;
  max: number;
  /** The step of a button press, a key or a wheel notch; 1 when not given */
  step?: number;
  /** A number in bounds, confirmed or stepped to, when it differs from the value */
  onChange: (value: number) => void;
  /** The field's name, for its accessible label */
  label: string;
  /** Another rule for a number in bounds: what's wrong with it, or null */
  check?: (value: number) => string | null;
  /** The text's look (width, font), on the view and the editor alike */
  className?: string;
  disabled?: boolean;
  /** Data attributes for the frame (tests, scripts) */
  frameProps?: Record<`data-${string}`, string | boolean | undefined>;
}

/** A typed text as a whole number (thousands separators and spaces allowed), or null */
export function parseNumber(text: string): number | null {
  const t = text.replace(/[\s,_]/g, '');
  if (!/^[-+]?\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : null;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** What a step key does to a number: the new one, clamped, or null when the key isn't one */
export function keyTarget(
  e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>,
  from: number,
  { min, max, step }: { min: number; max: number; step: number }
): number | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  const big = 10 * step;
  switch (e.key) {
    case 'ArrowUp':
      return clamp(from + (e.shiftKey ? big : step), min, max);
    case 'ArrowDown':
      return clamp(from - (e.shiftKey ? big : step), min, max);
    case 'PageUp':
      return clamp(from + big, min, max);
    case 'PageDown':
      return clamp(from - big, min, max);
    case 'Home':
      return min;
    case 'End':
      return max;
    default:
      return null;
  }
}

/** A held button: the first repeat after this, then faster down to the last */
const HOLD_DELAY = 400;
const HOLD_FIRST = 90;
const HOLD_LAST = 30;

export function NumberField({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  check,
  className,
  disabled = false,
  frameProps,
}: NumberFieldProps) {
  const { t } = useTranslation();
  const field = useRef<EdgeFieldHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  // Plain digits, as typed (a locale's separator, "1.000.000", isn't one the field reads)
  const range = t('controls.numberField.wholeRange', { min: String(min), max: String(max) });
  const problemOf = (text: string): string | null => {
    const n = parseNumber(text);
    if (n === null || n < min || n > max) return range;
    return check?.(n) ?? null;
  };
  /** The number a step starts from: the one shown, or the value while the text isn't one */
  const current = () => {
    const n = parseNumber(field.current?.shown() ?? '');
    return n === null ? value : clamp(n, min, max);
  };
  /** Steps by `delta` (clamped); false when it was at the bound already */
  const stepBy = (delta: number): boolean => {
    const from = current();
    const next = clamp(from + delta, min, max);
    if (next === from && String(next) === field.current?.shown()) return false;
    field.current?.set(String(next));
    return next !== from;
  };
  const stepRef = useRef(stepBy);
  stepRef.current = stepBy;

  // The wheel, only while the field has the focus: a native listener, so it can be consumed
  // (React's wheel listener is passive)
  useEffect(() => {
    const el = root.current;
    if (!el || disabled) return;
    const onWheel = (e: WheelEvent) => {
      if (!el.contains(document.activeElement) || e.deltaY === 0) return;
      e.preventDefault();
      e.stopPropagation();
      stepRef.current((e.deltaY < 0 ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [disabled, step]);

  // A held button: one step at once, then again after a pause, faster and faster
  const hold = useRef<{ timer: number; stop: () => void } | null>(null);
  const release = () => hold.current?.stop();
  useEffect(() => release, []);
  const press = (dir: 1 | -1) => (e: React.PointerEvent) => {
    // The main button only (a pointer event without one, as jsdom makes, is a press too)
    if (e.button > 0 || disabled) return;
    // Keep the focus where it is (the text being typed), and the node from taking it as a drag
    e.preventDefault();
    e.stopPropagation();
    release();
    if (!stepRef.current(dir * step)) return;
    let wait = HOLD_FIRST;
    const again = () => {
      if (!stepRef.current(dir * step)) return stop();
      wait = Math.max(HOLD_LAST, wait * 0.85);
      state.timer = window.setTimeout(again, wait);
    };
    const stop = () => {
      window.clearTimeout(state.timer);
      window.removeEventListener('pointerup', stop, true);
      window.removeEventListener('pointercancel', stop, true);
      window.removeEventListener('blur', stop);
      if (hold.current === state) hold.current = null;
    };
    const state = { timer: window.setTimeout(again, HOLD_DELAY), stop };
    hold.current = state;
    window.addEventListener('pointerup', stop, true);
    window.addEventListener('pointercancel', stop, true);
    window.addEventListener('blur', stop);
  };

  const shownValue = clamp(value, min, max);
  const button = (dir: 1 | -1) => {
    const atBound = disabled || (dir > 0 ? shownValue >= max : shownValue <= min);
    return (
      <button
        type="button"
        tabIndex={-1}
        className={cc([styles.spin, dir > 0 ? styles.up : styles.down])}
        aria-label={t(dir > 0 ? 'controls.numberField.increase' : 'controls.numberField.decrease')}
        disabled={atBound}
        data-number-step={dir > 0 ? 'up' : 'down'}
        onPointerDown={press(dir)}
        onPointerLeave={release}
        onMouseDown={e => {
          e.preventDefault();
          e.stopPropagation();
        }}
        // A press is the pointer's; a click from the keyboard or a reader steps once
        onClick={e => {
          if (e.detail === 0) stepRef.current(dir * step);
        }}
      >
        <svg viewBox="0 0 8 5" width="8" height="5" aria-hidden="true">
          <path d={dir > 0 ? 'M0.5 4.5 4 1 7.5 4.5' : 'M0.5 0.5 4 4 7.5 0.5'} />
        </svg>
      </button>
    );
  };

  return (
    <div ref={root} className={styles.root} data-number-field>
      <EdgeField
        handleRef={field}
        text={String(value)}
        check={problemOf}
        placeholder={String(min)}
        label={label}
        disabled={disabled}
        className={cc([styles.value, className])}
        chips={() => null}
        frameProps={frameProps}
        keyStep={(e, shown) => {
          const n = parseNumber(shown);
          const next = keyTarget(e, n === null ? value : clamp(n, min, max), { min, max, step });
          return next === null ? null : String(next);
        }}
        onConfirm={text => {
          const n = parseNumber(text);
          if (n !== null && n !== value) onChange(n);
        }}
        trailing={
          <span className={styles.spins} aria-hidden={disabled || undefined} data-export="skip">
            {button(1)}
            {button(-1)}
          </span>
        }
      />
    </div>
  );
}
