import React, { useCallback, useRef } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { EdgeChip, EdgeValue } from '../edge-frame/edge-frame';
import { EdgeField, type EdgeFieldHandle, type EdgeFieldProps } from '../edge-field/edge-field';
import { HoverHint } from '../hint-tooltip';
import styles from './text-field.module.scss';

export interface TextFieldProps {
  value: string;
  /** The field's name, for its accessible label */
  label: string;
  /** What's wrong with a value, or null: a value with a problem is shown red and isn't sent */
  check?: (value: string) => string | null;
  /**
   * The value may hold line breaks (the default): a Lines chip edits it in several lines. A
   * one-line field (an alphabet) has no Lines chip, and refuses a line break (red, not sent)
   */
  lines?: boolean;
  /** The length the value must have: the length chip counts against it (`0 / 58`) */
  need?: number;
  /** The most characters the value may have: the length chip counts against it (`12 / 64`) */
  max?: number;
  /** The value is kept trimmed: the length chip counts the text without its outer spaces */
  trim?: boolean;
  /** The quiet text of the empty field (what it takes) */
  placeholder?: string;
  disabled?: boolean;
  onTyping?: EdgeFieldProps['onTyping'];
  onChange: (value: string) => void;
  /**
   * The problem of a text the field holds in place of the value, and the text; nulls when none (the
   * node's status)
   */
  onDraft?: (problem: string | null, text: string | null) => void;
  /** A draft to start from (the field drawn again) */
  initialDraft?: string | null;
  editRequest?: number;
  /**
   * The length chip; by default a field of several lines, or one with a length it needs or may not
   * pass, has it
   */
  showLength?: boolean;
  /** Fit into a row beside other fields, keeping the value on one line at rest. */
  compact?: boolean;
  /** An action in the field's edge pill */
  edgeAction?: (fill: (value: string) => void, text: string) => React.ReactNode;
}

/** The most characters the field draws at rest; a longer value ends in an ellipsis */
const SHOWN = 80;

/** A value as the field draws it at rest: line breaks and tabs visible */
export function shownText(value: string): string {
  return Array.from(value.slice(0, SHOWN * 2))
    .slice(0, SHOWN)
    .map(c => (c === '\n' ? '⏎' : c === '\t' ? '→' : c === '\r' ? '' : c))
    .join('');
}

/** An offset in the drawn text (shownText's) as one in the value: a `\r` isn't drawn */
export function valueOffset(value: string, shownOffset: number): number {
  let drawn = 0;
  let at = 0;
  for (const c of Array.from(value)) {
    if (drawn >= shownOffset) break;
    if (c !== '\r') drawn += c.length;
    at += c.length;
  }
  return at;
}

/**
 * The text field (bitsmixer-nodes.md 4.2, `text`), edited in place in the edge (`EdgeField`): a
 * click turns the field into its editor, on one line (Enter confirms); the Lines chip, or a value
 * with a line break, edits it in several lines in the same frame (Enter breaks a line,
 * Ctrl+Enter confirms). The length chip counts the characters, against the length it needs or the
 * most it may have; a one-line field has neither chip unless it has one of those (an alphabet, a
 * name).
 *
 * A value `check` finds a problem in is red as it's typed, with the problem on hover; confirmed,
 * it's kept here, red, and not sent: the parameter keeps its last good value until the text is
 * right (as the number field does) or the edit is cancelled.
 */
export const TextField: React.FC<TextFieldProps> = ({
  value,
  label,
  check,
  lines = true,
  need,
  max,
  trim = false,
  placeholder,
  disabled = false,
  onChange,
  onTyping,
  onDraft,
  initialDraft,
  editRequest,
  showLength = lines || need !== undefined || max !== undefined,
  compact = false,
  edgeAction,
}) => {
  const { t } = useTranslation();
  const field = useRef<EdgeFieldHandle>(null);
  const fullCheck = useCallback(
    (text: string) =>
      !lines && /[\r\n]/.test(text) ? t('controls.textField.oneLine') : (check?.(text) ?? null),
    [check, lines, t]
  );

  return (
    <EdgeField
      text={value}
      view={text => (
        <>
          {shownText(text)}
          {Array.from(text).length > SHOWN && <span className={styles.more}>…</span>}
        </>
      )}
      textOffset={valueOffset}
      check={fullCheck}
      lines={lines}
      placeholder={placeholder ?? t('controls.textField.empty')}
      label={label}
      disabled={disabled}
      className={cc([styles.text, compact && styles.compact])}
      onTyping={onTyping}
      onConfirm={onChange}
      handleRef={field}
      onDraft={onDraft}
      initialDraft={initialDraft}
      editRequest={editRequest}
      frameProps={{ 'data-bm-text-field': true }}
      chips={
        lines || showLength || edgeAction
          ? state => {
              const length = Array.from(trim ? state.text.trim() : state.text).length;
              return (
                <>
                  {edgeAction?.(next => field.current?.set(next), state.text)}
                  {lines && (
                    <EdgeChip
                      active={state.multiline}
                      aria-pressed={state.multiline}
                      disabled={disabled}
                      title={t('controls.textField.linesHint')}
                      onClick={state.editLines}
                    >
                      {t('controls.textField.lines')}
                    </EdgeChip>
                  )}
                  {showLength && (
                    <EdgeValue
                      verbatim
                      className={cc([styles.length, state.problem !== null && styles.invalid])}
                      data-bm-text-length
                      data-invalid={state.problem !== null}
                    >
                      {need === undefined && max === undefined
                        ? t('controls.textField.length', { count: length })
                        : t('controls.textField.lengthOf', { count: length, need: need ?? max })}
                      <HoverHint hint={() => state.problem} disabled={state.problem === null} />
                    </EdgeValue>
                  )}
                </>
              );
            }
          : undefined
      }
    />
  );
};
