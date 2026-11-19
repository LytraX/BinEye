import React, { useCallback, useRef } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { useEditPopper } from '@ui/edit-popper';
import { HoverHint } from '../hint-tooltip';
import {
  LengthConstraint,
  groupHex,
  hexLength,
  hexToText,
  lengthOk,
  lengthsText,
  parseHexInput,
  parseTextInput,
} from './bytes-value';
import styles from './bytes-field.module.scss';

export type BytesFieldForm = 'hex' | 'text';

export interface BytesFieldProps {
  /** The value, as hex */
  hex: string;
  /** How it is shown and typed: hex digits or text */
  form: BytesFieldForm;
  /** The lengths it may have: the length chip turns red outside them */
  constraint?: LengthConstraint;
  /**
   * Another input decides the value (a wired parameter): the field shows that value, disabled.
   * `size` is its whole length when only its start is shown
   */
  wired?: { size: number | null } | null;
  /** The field's name, for its accessible label and the editor */
  label: string;
  /**
   * `inline` (a parameter's value, right-aligned, a frame only on hover) or `well` (a value that is
   * the node itself, an input's: a visible field, left-aligned, several lines)
   */
  variant?: 'inline' | 'well';
  /** The text an empty value shows (the controls' own by default) */
  emptyText?: string;
  onChange: (hex: string) => void;
  onFormChange: (form: BytesFieldForm) => void;
}

/** The most bytes the field draws; a longer value ends in an ellipsis (its chip has its length) */
const SHOWN_BYTES = 64;

/**
 * The bytes field (bitsmixer-nodes.md 4.2, `bytes`): the value as grouped hex (or text) in the
 * compact number's look, with a chip for its form (HEX, TEXT) and one for its length, red when
 * the length isn't one the parameter takes. A click edits it in the edit popper, in its form; a
 * value of a 32-byte key wraps onto a second line of groups rather than a multi-line editor.
 */
export const BytesField: React.FC<BytesFieldProps> = ({
  hex,
  form,
  constraint,
  wired = null,
  label,
  variant = 'inline',
  emptyText,
  onChange,
  onFormChange,
}) => {
  const { t } = useTranslation();
  const { openEditPopper, closeEditPopper } = useEditPopper();
  const viewRef = useRef<HTMLDivElement>(null);
  const length = wired?.size ?? hexLength(hex);
  const valid = lengthOk(length, constraint);
  const disabled = wired !== null;

  const shownHex = hex.slice(0, SHOWN_BYTES * 2);
  const cut = hex.length > shownHex.length || (wired?.size ?? 0) > hexLength(shownHex);
  const text = form === 'text' ? hexToText(shownHex) : groupHex(shownHex);

  const edit = useCallback(() => {
    if (disabled || !viewRef.current) return;
    openEditPopper({
      anchorEl: viewRef.current,
      defaultValue: form === 'text' ? hexToText(hex) : groupHex(hex),
      onConfirm: value => {
        const next = form === 'text' ? parseTextInput(value) : parseHexInput(value);
        if (next === null) return { valid: false, error: t('controls.bytesField.notHex') };
        onChange(next);
        closeEditPopper();
        return { valid: true };
      },
      onClose: () => undefined,
    });
  }, [closeEditPopper, disabled, form, hex, onChange, openEditPopper, t]);

  const lengthHint = useCallback(
    () =>
      constraint === undefined
        ? null
        : t('controls.bytesField.lengths', { lengths: lengthsText(constraint, t('controls.or')) }),
    [constraint, t]
  );

  return (
    <div className={styles.root}>
      <div
        ref={viewRef}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-disabled={disabled}
        className={cc([
          styles.view,
          variant === 'well' && styles.well,
          disabled && styles.disabled,
          form === 'text' && styles.text,
        ])}
        onClick={edit}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            edit();
          }
        }}
      >
        {hex.length === 0 && !wired ? (
          <span className={styles.empty}>{emptyText ?? t('controls.bytesField.empty')}</span>
        ) : (
          <>
            {text}
            {cut && <span className={styles.more}>…</span>}
          </>
        )}
      </div>
      <div className={styles.chips}>
        <span
          role="button"
          tabIndex={0}
          className={styles.chip}
          title={t('controls.bytesField.formHint')}
          onClick={() => onFormChange(form === 'hex' ? 'text' : 'hex')}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onFormChange(form === 'hex' ? 'text' : 'hex');
            }
          }}
        >
          {form === 'hex' ? t('controls.bytesField.hex') : t('controls.bytesField.text')}
        </span>
        <span className={cc([styles.chip, styles.length, !valid && styles.invalid])}>
          {t('controls.bytesField.length', { length })}
          <HoverHint hint={lengthHint} disabled={constraint === undefined} />
        </span>
      </div>
    </div>
  );
};
