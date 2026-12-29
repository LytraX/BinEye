import { hintProps } from '@ui/controls/hint-tooltip';
import React, { useCallback, useRef } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { EdgeChip, EdgeValue } from '../edge-frame/edge-frame';
import { EdgeField, type EdgeFieldHandle, type EdgeFieldProps } from '../edge-field/edge-field';
import { HoverHint } from '../hint-tooltip';
import { groupHex, hexLength, hexToText, lengthsText, parseTextInput } from './bytes-value';
import { SHOWN_BYTES } from '@shared/utils/field-text';
import { parseHexInput } from '@shared/utils/hex';
import { lengthOk, type LengthConstraint } from '@shared/utils/length-constraint';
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
  /** Shown, not edited: the value is set elsewhere */
  disabled?: boolean;
  /** The field's name, for its accessible label */
  label: string;
  /** What it says while it's empty, instead of the usual "empty" */
  placeholder?: string;
  /** The pill's first item, by the bytes being typed as hex: null at rest, or when they don't read */
  edgeAction?: (typed: string | null) => React.ReactNode;
  onTyping?: EdgeFieldProps['onTyping'];
  onChange: (hex: string) => void;
  onFormChange: (form: BytesFieldForm) => void;
}

/**
 * The bytes field (bitsmixer-nodes.md 4.2, `bytes`), edited in place in the edge (`EdgeField`):
 * the value as grouped hex (or text), with HEX and TEXT on the edge (the chosen one lit) and the
 * length, red when the length isn't one the parameter takes. A click edits it in place, in its
 * form; a 32-byte key wraps onto a second line of groups. Typed hex that isn't whole bytes is red
 * as it's typed, and isn't sent. HEX or TEXT pressed while editing writes the typed bytes in the
 * other form.
 */
export const BytesField: React.FC<BytesFieldProps> = ({
  hex,
  form,
  constraint,
  wired = null,
  disabled: readOnly = false,
  label,
  placeholder,
  edgeAction,
  onChange,
  onTyping,
  onFormChange,
}) => {
  const { t } = useTranslation();
  const disabled = wired !== null || readOnly;
  const text = form === 'text' ? hexToText(hex) : groupHex(hex);

  const check = useCallback(
    (typed: string) =>
      form === 'hex' && parseHexInput(typed) === null ? t('controls.bytesField.notHex') : null,
    [form, t]
  );
  const confirm = useCallback(
    (typed: string) => {
      const next = form === 'text' ? parseTextInput(typed) : parseHexInput(typed);
      if (next !== null && next !== hex) onChange(next);
    },
    [form, hex, onChange]
  );
  const field = useRef<EdgeFieldHandle>(null);
  const changeForm = (next: BytesFieldForm) => {
    if (next === form) return;
    const typed = field.current?.shown() ?? text;
    const typedHex = form === 'text' ? parseTextInput(typed) : parseHexInput(typed);
    // Typed text that isn't hex stays as it is: in the text form it's the value meant
    field.current?.rewrite(
      typedHex === null ? typed : next === 'text' ? hexToText(typedHex) : groupHex(typedHex)
    );
    onFormChange(next);
  };
  const lengthHint = useCallback(
    () =>
      constraint === undefined
        ? null
        : t('controls.bytesField.lengths', { lengths: lengthsText(constraint, t('controls.or')) }),
    [constraint, t]
  );

  return (
    <EdgeField
      handleRef={field}
      text={text}
      view={() => {
        const shownHex = hex.slice(0, SHOWN_BYTES * 2);
        const cut = hex.length > shownHex.length || (wired?.size ?? 0) > hexLength(shownHex);
        return (
          <>
            {form === 'text' ? hexToText(shownHex) : groupHex(shownHex)}
            {cut && <span className={styles.more}>…</span>}
          </>
        );
      }}
      check={check}
      placeholder={placeholder ?? t('controls.bytesField.empty')}
      label={label}
      disabled={disabled}
      className={cc([styles.bytes, form === 'text' && styles.text])}
      onTyping={onTyping}
      onConfirm={confirm}
      frameProps={{ 'data-bm-bytes-field': true }}
      chips={state => {
        const typed =
          state.editing && state.problem === null
            ? form === 'text'
              ? parseTextInput(state.text)
              : parseHexInput(state.text)
            : null;
        const length = typed === null ? (wired?.size ?? hexLength(hex)) : hexLength(typed);
        return (
          <>
            {edgeAction?.(typed)}
            <EdgeChip
              active={form === 'hex'}
              aria-pressed={form === 'hex'}
              disabled={disabled}
              {...hintProps({ help: t('controls.bytesField.formHint') })}
              data-bm-bytes-form="hex"
              onClick={() => changeForm('hex')}
            >
              {t('controls.bytesField.hex')}
            </EdgeChip>
            <EdgeChip
              active={form === 'text'}
              aria-pressed={form === 'text'}
              disabled={disabled}
              {...hintProps({ help: t('controls.bytesField.formHint') })}
              data-bm-bytes-form="text"
              onClick={() => changeForm('text')}
            >
              {t('controls.bytesField.text')}
            </EdgeChip>
            <EdgeValue
              verbatim
              className={cc([styles.length, !lengthOk(length, constraint) && styles.invalid])}
              data-bm-bytes-length
              data-invalid={!lengthOk(length, constraint)}
            >
              {t('controls.bytesField.length', { length })}
              <HoverHint kind="state" hint={lengthHint} disabled={constraint === undefined} />
            </EdgeValue>
          </>
        );
      }}
    />
  );
};
