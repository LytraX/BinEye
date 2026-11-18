import React from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import ButtonGroup from '@mui/joy/ButtonGroup';
import IconButton from '@mui/joy/IconButton';
import Tooltip from '@mui/joy/Tooltip';
import { CgMathMinus, CgMathPlus } from 'react-icons/cg';
import styles from './amount-stepper.module.scss';

/** What the stepper shows (Words: an amount operation's `AmountControlState`) */
export interface AmountStepperState {
  /** The range's top: the control offers `0 .. max` */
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
} as const;

/** The stepper as one control: a single outline around the buttons and the number */
const SX_STEPPER = {
  '--ButtonGroup-separatorColor': 'transparent',
  border: '1px solid var(--joy-palette-divider)',
  borderRadius: 'sm',
} as const;

/**
 * The amount stepper (Words: OPERATION.md, "Amounts"): − and + around the amount, disabled while
 * another input decides it. It shows the amount actually used, clamped, with the given one in its
 * tooltip; only the buttons fade when disabled - the number is the value in use. From the unset
 * state either button writes 0, the smallest amount, rather than guessing 1.
 */
export const AmountStepper: React.FC<{
  control: AmountStepperState;
  onAmount: (amount: number) => void;
}> = ({ control, onAmount }) => {
  const { t } = useTranslation();

  const adjust = (delta: 1 | -1) => () => {
    if (control.shown === null) {
      onAmount(0);
      return;
    }
    const next = Math.min(Math.max(control.shown + delta, 0), control.max);
    if (next !== control.shown) onAmount(next);
  };

  const clampedTip =
    control.clampedFrom === null
      ? undefined
      : t('tools.words.nodes.operationAmountClamped', { amount: control.clampedFrom });

  // The number is the amount in use: announced when the port takes over. The Clamped from N
  // tooltip hangs on it, not on the group, so it stays readable while the buttons are disabled
  const number = (
    <span
      className={cc([styles.amountNumber, control.shown === null && styles.amountUnset])}
      aria-live="polite"
    >
      {control.shown ?? '–'}
    </span>
  );

  return (
    <ButtonGroup variant="plain" size="sm" sx={SX_STEPPER}>
      <IconButton
        size="sm"
        disabled={control.disabled}
        onClick={adjust(-1)}
        sx={SX_BUTTON}
        aria-label={t('tools.words.nodes.operationAmountDecrease')}
      >
        <CgMathMinus />
      </IconButton>
      {clampedTip === undefined ? (
        number
      ) : (
        <Tooltip title={clampedTip} placement="top">
          {number}
        </Tooltip>
      )}
      <IconButton
        size="sm"
        disabled={control.disabled}
        onClick={adjust(1)}
        sx={SX_BUTTON}
        aria-label={t('tools.words.nodes.operationAmountIncrease')}
      >
        <CgMathPlus />
      </IconButton>
    </ButtonGroup>
  );
};
