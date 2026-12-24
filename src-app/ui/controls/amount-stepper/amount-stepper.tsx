import React, { useEffect, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import ButtonGroup from '@mui/joy/ButtonGroup';
import IconButton from '@mui/joy/IconButton';
import Tooltip from '@mui/joy/Tooltip';
import { CgMathMinus, CgMathPlus } from 'react-icons/cg';
import { LuChevronLeft, LuChevronRight } from 'react-icons/lu';
import styles from './amount-stepper.module.scss';
import { useUncommitted } from '../uncommitted';

/** What the stepper shows (Words: an amount operation's `AmountControlState`) */
export interface AmountStepperState {
  /** The range's top: the control offers `min .. max` */
  max: number;
  /** Another input decides the amount (a connected port): the control stays visible, disabled */
  disabled: boolean;
  /** The amount actually used; `null` is the unset state */
  shown: number | null;
  /** The amount a clamp reduced to `shown`; the tooltip's `{{amount}}` */
  clampedFrom: string | null;
}

/** The stepper's buttons: the app's own control colors, sized to the option row beside them */
const SX_BUTTON = {
  // Height matches the option-row checkbox (measured on the live canvas: control 16, row 18-20)
  '--IconButton-size': '20px',
  minWidth: '20px',
  padding: 0,
  // The group draws no separators; a disabled button would bring back its own border
  '&.Mui-disabled': { borderColor: 'transparent' },
} as const;

/** The stepper as one control: a single outline around the buttons and the number */
const SX_STEPPER = {
  '--ButtonGroup-separatorColor': 'transparent',
  border: '1px solid var(--joy-palette-divider)',
  borderRadius: 'sm',
} as const;

/** The next amount a button or an arrow key gives, or null when it gives none */
export function stepAmount(
  shown: number | null,
  delta: 1 | -1,
  min: number,
  max: number
): number | null {
  // From the unset state either button writes the smallest amount, rather than guessing
  if (shown === null) return min;
  // Above the top only − moves, to the top; below the bottom only +, to the bottom
  if (delta > 0 && shown >= max) return null;
  if (delta < 0 && shown <= min) return null;
  const next = Math.min(Math.max(shown + delta, min), max);
  return next === shown ? null : next;
}

/**
 * The amount stepper (Words: OPERATION.md, "Amounts"): − and + around the amount, disabled while
 * another input decides it, and each at its end of the range. It shows the amount actually used,
 * clamped, with the given one in its tooltip; only the buttons fade when disabled - the number is
 * the value in use. It never writes the amount it shows.
 *
 * `typeable`: the number is a field too (BitsMixer's parameter rows): a click or the focus
 * selects it, digits replace it (and `-` where the range goes below 0), Enter or leaving writes
 * it, Escape gives it up, and the arrow keys step as the buttons do. A typed amount outside the
 * range isn't written: it stays red, with the number field's words, until the amount changes or
 * another is typed. A stored amount outside the range (a pick past the last of what an op found)
 * is red with the same words.
 */
export const AmountStepper: React.FC<{
  control: AmountStepperState;
  onAmount: (amount: number) => void;
  /** The range's bottom (0 unless given) */
  min?: number;
  typeable?: boolean;
  /** The field's name, for a screen reader (the row's label) */
  label?: string;
  /** The amount picks one of so many: "‹ 7 / 48 ›", as a list's items are stepped through */
  of?: number | null;
}> = ({ control, onAmount, min = 0, typeable = false, label, of }) => {
  const { t } = useTranslation();
  const { shown, max } = control;
  // The text being typed (null: not editing), and a typed amount refused for its range
  const [draft, setDraft] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  /** What the field was given, or a step made of it: not typed, so nothing to write */
  const [settled, setSettled] = useState('');
  useUncommitted(draft !== null && draft !== settled);
  const cancelled = useRef(false);
  useEffect(() => setRefused(null), [shown]);

  const step = (delta: 1 | -1) => {
    // From the number being typed, not from the one before it
    const typed = draft !== null && draft !== settled && /^-?\d+$/.test(draft);
    const next = stepAmount(typed ? Number(draft) : shown, delta, min, max);
    if (next === null) return;
    setRefused(null);
    onAmount(next);
    if (draft !== null) {
      setDraft(String(next));
      setSettled(String(next));
    }
  };

  const commit = (text: string) => {
    if (!/^-?\d+$/.test(text)) return;
    const n = Number(text);
    if (n === shown) {
      setRefused(null);
      return;
    }
    if (!Number.isSafeInteger(n) || n < min || n > max) {
      setRefused(text);
      return;
    }
    setRefused(null);
    onAmount(n);
  };

  // A stored amount outside the range, or a typed one refused: red, with the number field's words
  const outside = typeable && shown !== null && (shown < min || shown > max);
  const redValue = refused ?? (outside ? String(shown) : null);
  const tip =
    redValue !== null
      ? t('controls.numberField.outOfRange', {
          value: redValue,
          min,
          max,
          kept: shown ?? '–',
        })
      : control.clampedFrom === null
        ? undefined
        : t('controls.amountStepper.clamped', { amount: control.clampedFrom });

  const numberClass = cc([
    styles.amountNumber,
    shown === null && draft === null && styles.amountUnset,
    redValue !== null && draft === null && styles.amountOutside,
  ]);
  // Sized to its text, as the plain number is, so a wide range's label keeps its line
  const fieldText = draft ?? refused ?? (shown === null ? '–' : String(shown));
  // The number is the amount in use: announced when the port takes over. Its tooltip hangs on
  // it, not on the group, so it stays readable while the buttons are disabled
  const number = typeable ? (
    <input
      className={cc([
        numberClass,
        styles.amountField,
        typeof of === 'number' && styles.amountPicked,
      ])}
      data-amount-field
      data-amount-outside={redValue !== null || undefined}
      aria-label={label}
      aria-invalid={redValue !== null || undefined}
      inputMode="numeric"
      disabled={control.disabled}
      size={Math.max(typeof of === 'number' ? String(of).length : 2, fieldText.length)}
      value={fieldText}
      onFocus={e => {
        cancelled.current = false;
        // A refused amount stays to be corrected
        const start = refused ?? (shown === null ? '' : String(shown));
        setDraft(start);
        setSettled(start);
        const input = e.currentTarget;
        requestAnimationFrame(() => input.select());
      }}
      onChange={e => {
        const text = e.target.value;
        if ((min < 0 ? /^-?\d*$/ : /^\d*$/).test(text)) setDraft(text);
      }}
      onKeyDown={e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelled.current = true;
          e.currentTarget.blur();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          step(e.key === 'ArrowUp' ? 1 : -1);
        }
      }}
      onBlur={() => {
        const text = draft;
        setDraft(null);
        if (!cancelled.current && text !== null && text !== settled) commit(text);
        cancelled.current = false;
      }}
    />
  ) : (
    <span className={numberClass} aria-live="polite">
      {shown ?? '–'}
    </span>
  );

  return (
    <ButtonGroup variant="plain" size="sm" sx={SX_STEPPER}>
      <IconButton
        size="sm"
        disabled={control.disabled || stepAmount(shown, -1, min, max) === null}
        onClick={() => step(-1)}
        sx={SX_BUTTON}
        aria-label={t('controls.amountStepper.decrease')}
      >
        {of === undefined ? <CgMathMinus /> : <LuChevronLeft />}
      </IconButton>
      {/* Always in its tooltip, so the field isn't mounted again (and its focus lost) when the
          words come: an empty title shows none */}
      <Tooltip title={tip ?? ''} placement="top">
        {number}
      </Tooltip>
      {typeof of === 'number' && <span className={styles.amountOf}>{`/ ${of}`}</span>}
      <IconButton
        size="sm"
        disabled={control.disabled || stepAmount(shown, 1, min, max) === null}
        onClick={() => step(1)}
        sx={SX_BUTTON}
        aria-label={t('controls.amountStepper.increase')}
      >
        {of === undefined ? <CgMathPlus /> : <LuChevronRight />}
      </IconButton>
    </ButtonGroup>
  );
};
