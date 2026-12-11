/**
 * A number field: a whole number between bounds, edited in place in the edge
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
 * Its owner can change how the number is read and shown, and what a step is (the
 * Repeat popover's size limit: hex and units, doubling and halving): `parse`, `format` and
 * `stepTo`. With `optional`, an empty field is a value too (null: the owner's default, named by
 * `placeholder`). The field itself knows no units.
 *
 * Whole numbers only. Decimals would go in `parseNumber` (the text's form), the default `stepTo`
 * (rounding a step to the step's decimals) and the range's message.
 */
import React, { useEffect, useRef } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { EdgeField, type EdgeFieldHandle } from '../edge-field/edge-field';
import styles from './number-field.module.scss';
import { ownerWindowOf } from '@ui/owner-window';

/** A step: up or down, and a big one (Shift, PageUp/PageDown) */
export type StepTo = (from: number, dir: 1 | -1, big: boolean) => number;

export interface NumberFieldProps {
  /** The number; null for an empty field (`optional`) */
  value: number | null;
  min: number;
  max: number;
  /** The step of a button press, a key or a wheel notch; 1 when not given (the default `stepTo`) */
  step?: number;
  /**
   * A number in bounds, confirmed or stepped to, and its text (the owner may keep the form it was
   * typed in); null and "" for an empty field (`optional`). Called when the text differs from the
   * one shown, even for the same number
   */
  onChange: (value: number | null, text: string) => void;
  /** The field's name, for its accessible label */
  label: string;
  /** Another rule for a number in bounds: what's wrong with it, or null */
  check?: (value: number) => string | null;
  /** The text's look (width, font), on the view and the editor alike */
  className?: string;
  disabled?: boolean;
  /** Data attributes for the frame (tests, scripts) */
  frameProps?: Record<`data-${string}`, string | boolean | undefined>;
  /** A text as a number, or null when it isn't one; whole numbers in digits when not given */
  parse?: (text: string) => number | null;
  /** A number as shown; its digits when not given */
  format?: (value: number) => string;
  /** What a step gives (clamped after); `step` added or taken (ten of them when big) if not given */
  stepTo?: StepTo;
  /** An empty field is allowed: it gives null */
  optional?: boolean;
  /** The quiet text of an empty field; `min` when not given */
  placeholder?: string;
  /** Where a step from an empty field starts; `min` when not given */
  emptyFrom?: number;
  /** The message of a text out of range or not a number; "A whole number from min to max" */
  rangeText?: string;
  /** Said on hover when nothing is wrong (the exact value of a shortened form), or null */
  hint?: (value: number | null) => string | null;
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

/** What a key does: a step (up or down, big or not), a bound, or nothing */
export function keyAction(
  e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>
): { dir: 1 | -1; big: boolean } | 'min' | 'max' | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  switch (e.key) {
    case 'ArrowUp':
      return { dir: 1, big: e.shiftKey };
    case 'ArrowDown':
      return { dir: -1, big: e.shiftKey };
    case 'PageUp':
      return { dir: 1, big: true };
    case 'PageDown':
      return { dir: -1, big: true };
    case 'Home':
      return 'min';
    case 'End':
      return 'max';
    default:
      return null;
  }
}

/** `step` added or taken, ten of them when big */
export const addStep =
  (step: number): StepTo =>
  (from, dir, big) =>
    from + dir * step * (big ? 10 : 1);

/** What a step key does to a number: the new one, clamped, or null when the key isn't one */
export function keyTarget(
  e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>,
  from: number,
  { min, max, step = 1, stepTo }: { min: number; max: number; step?: number; stepTo?: StepTo }
): number | null {
  const a = keyAction(e);
  if (a === null) return null;
  if (a === 'min') return min;
  if (a === 'max') return max;
  return clamp((stepTo ?? addStep(step))(from, a.dir, a.big), min, max);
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
  parse = parseNumber,
  format = String,
  stepTo,
  optional = false,
  placeholder,
  emptyFrom,
  rangeText,
  hint,
}: NumberFieldProps) {
  const { t } = useTranslation();
  const field = useRef<EdgeFieldHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const stepFn = stepTo ?? addStep(step);
  // Plain digits, as typed (a locale's separator, "1.000.000", isn't one the field reads)
  const range =
    rangeText ?? t('controls.numberField.wholeRange', { min: String(min), max: String(max) });
  const isEmpty = (text: string) => optional && text.trim() === '';
  const problemOf = (text: string): string | null => {
    if (isEmpty(text)) return null;
    const n = parse(text);
    if (n === null || n < min || n > max) return range;
    return check?.(n) ?? null;
  };
  /** The hover's text for a shown text: the owner's, for its number or for an empty field */
  const hintOf = (text: string, of: (value: number | null) => string | null) => {
    if (isEmpty(text)) return of(null);
    const n = parse(text);
    return n === null ? null : of(n);
  };
  const start = value === null ? (emptyFrom ?? min) : value;
  /** The number a step starts from: the one shown, or the value while the text isn't one */
  const current = () => {
    const n = parse(field.current?.shown() ?? '');
    return n === null ? start : clamp(n, min, max);
  };
  /** Sets a number reached by a step or a bound; false when it was there already */
  const goTo = (next: number): boolean => {
    const from = current();
    if (next === from && format(next) === field.current?.shown()) return false;
    field.current?.set(format(next));
    return next !== from;
  };
  const stepBy = (dir: 1 | -1, big = false): boolean =>
    goTo(clamp(stepFn(current(), dir, big), min, max));
  const stepRef = useRef(stepBy);
  stepRef.current = stepBy;

  // The wheel, only while the field has the focus: a native listener, so it can be consumed
  // (React's wheel listener is passive)
  useEffect(() => {
    const el = root.current;
    if (!el || disabled) return;
    const onWheel = (e: WheelEvent) => {
      if (!el.contains(el.ownerDocument.activeElement) || e.deltaY === 0) return;
      e.preventDefault();
      e.stopPropagation();
      stepRef.current(e.deltaY < 0 ? 1 : -1, e.shiftKey);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [disabled]);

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
    if (!stepRef.current(dir)) return;
    // The release comes in the button's own window
    const win = ownerWindowOf(e.currentTarget as Node);
    let wait = HOLD_FIRST;
    const again = () => {
      if (!stepRef.current(dir)) return stop();
      wait = Math.max(HOLD_LAST, wait * 0.85);
      state.timer = window.setTimeout(again, wait);
    };
    const stop = () => {
      window.clearTimeout(state.timer);
      win.removeEventListener('pointerup', stop, true);
      win.removeEventListener('pointercancel', stop, true);
      win.removeEventListener('blur', stop);
      if (hold.current === state) hold.current = null;
    };
    const state = { timer: window.setTimeout(again, HOLD_DELAY), stop };
    hold.current = state;
    win.addEventListener('pointerup', stop, true);
    win.addEventListener('pointercancel', stop, true);
    win.addEventListener('blur', stop);
  };

  const shownValue = clamp(start, min, max);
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
          if (e.detail === 0) stepRef.current(dir);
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
        text={value === null ? '' : format(value)}
        check={problemOf}
        hint={hint ? text => hintOf(text, hint) : undefined}
        placeholder={placeholder ?? String(min)}
        label={label}
        disabled={disabled}
        className={cc([styles.value, className])}
        chips={() => null}
        frameProps={frameProps}
        keyStep={(e, shown) => {
          const a = keyAction(e);
          if (a === null) return null;
          const n = parse(shown);
          const from = n === null ? start : clamp(n, min, max);
          const next =
            a === 'min' ? min : a === 'max' ? max : clamp(stepFn(from, a.dir, a.big), min, max);
          return format(next);
        }}
        onConfirm={text => {
          if (isEmpty(text)) {
            if (value !== null) onChange(null, '');
            return;
          }
          const n = parse(text);
          if (n !== null) onChange(n, text);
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
