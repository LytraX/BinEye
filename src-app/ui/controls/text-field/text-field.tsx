import React, { useCallback, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { useEditPopper } from '@ui/edit-popper';
import { HoverHint } from '../hint-tooltip';
import styles from '../bytes-field/bytes-field.module.scss';
import own from './text-field.module.scss';

export interface TextFieldProps {
  value: string;
  /** The field's name, for its accessible label */
  label: string;
  /** What's wrong with a value, or null: a value with a problem is shown red and isn't sent */
  check?: (value: string) => string | null;
  /** A quiet line in the editor saying what the field takes */
  hint?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

/** The most characters the field draws; a longer value ends in an ellipsis */
const SHOWN = 80;

/** A value as the field draws it: line breaks and tabs visible */
export function shownText(value: string): string {
  return Array.from(value.slice(0, SHOWN * 2))
    .slice(0, SHOWN)
    .map(c => (c === '\n' ? '⏎' : c === '\t' ? '→' : c === '\r' ? '' : c))
    .join('');
}

/**
 * The text field (bitsmixer-nodes.md 4.2, `text`): the value in the bytes field's look (the
 * compact number's edge: the value, then a quiet pill of chips under it), with a chip for its
 * length and one that opens it in several lines. A click edits it in the edit popper on one line;
 * the LINES chip, or a value that has a line break, edits it in the popper's text area (Enter breaks
 * a line, Ctrl+Enter keeps it).
 *
 * A value `check` finds a problem in is kept here, drawn red with the problem on hover, and not
 * sent: the parameter keeps its last good value until the text is right (as the number field does).
 */
export const TextField: React.FC<TextFieldProps> = ({
  value,
  label,
  check,
  hint,
  disabled = false,
  onChange,
}) => {
  const { t } = useTranslation();
  const { openEditPopper, closeEditPopper } = useEditPopper();
  const viewRef = useRef<HTMLDivElement>(null);
  /** A value with a problem: shown, not sent */
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const problem = draft !== null ? (check?.(draft) ?? null) : null;

  const edit = useCallback(
    (multiline: boolean) => {
      if (disabled || !viewRef.current) return;
      openEditPopper({
        anchorEl: viewRef.current,
        defaultValue: shown,
        multiline: multiline || shown.includes('\n'),
        hint,
        onConfirm: next => {
          if (check?.(next)) {
            setDraft(next);
          } else {
            setDraft(null);
            onChange(next);
          }
          closeEditPopper();
          return { valid: true };
        },
        onClose: () => undefined,
      });
    },
    [check, closeEditPopper, disabled, hint, onChange, openEditPopper, shown]
  );

  const length = Array.from(shown).length;
  return (
    <div className={styles.root}>
      <div
        ref={viewRef}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-disabled={disabled}
        aria-invalid={problem !== null}
        data-bm-text-field
        className={cc([
          styles.view,
          styles.text,
          own.view,
          disabled && styles.disabled,
          problem && own.bad,
        ])}
        onClick={() => edit(false)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            edit(false);
          }
        }}
      >
        {shown.length === 0 ? (
          <span className={styles.empty}>{t('controls.textField.empty')}</span>
        ) : (
          <>
            {shownText(shown)}
            {length > SHOWN && <span className={styles.more}>…</span>}
          </>
        )}
        {problem && <HoverHint hint={() => problem} />}
      </div>
      <div className={styles.chips}>
        <span
          role="button"
          tabIndex={disabled ? -1 : 0}
          className={styles.chip}
          title={t('controls.textField.linesHint')}
          onClick={() => edit(true)}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              edit(true);
            }
          }}
        >
          {t('controls.textField.lines')}
        </span>
        <span className={cc([styles.chip, styles.length, problem && styles.invalid])}>
          {t('controls.textField.length', { count: length })}
          <HoverHint hint={() => problem} disabled={problem === null} />
        </span>
      </div>
    </div>
  );
};
