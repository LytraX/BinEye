/**
 * A field of a dialog: its label, a box to type in, and under it what's wrong with the text. A
 * secret one shows dots until its eye is pressed, and no copy of the dots gives the text. Enter is
 * the dialog's main button, but in a text of several lines, where it starts the next one.
 */
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuEye, LuEyeOff } from 'react-icons/lu';
import cc from 'classcat';
import { HoverHint } from '../hint-tooltip';
import { KEPT_IN } from './kept-in';
import styles from './dialog-field.module.scss';

export interface DialogFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onEnter: () => void;
  isSecret?: boolean;
  /** Whether a secret one is shown, where its owner says so */
  isSeen?: boolean;
  onSeen?: (isSeen: boolean) => void;
  /** At the end of the label's line */
  beside?: ReactNode;
  /** A button in the box, before the eye */
  inBox?: ReactNode;
  /** The text may have line breaks; without it a pasted one is left out */
  lines?: boolean;
  problem?: string | null;
  readOnly?: boolean;
  autoFocus?: boolean;
}

const LINES_MAX = 6;

export function DialogField({
  label,
  value,
  onChange,
  onEnter,
  isSecret = false,
  isSeen: isSeenByOwner,
  onSeen,
  beside,
  inBox,
  lines = false,
  problem = null,
  readOnly = false,
  autoFocus = false,
}: DialogFieldProps) {
  const { t } = useTranslation();
  const [isSeenHere, setSeen] = useState(!isSecret);
  const isSeen = isSeenByOwner ?? isSeenHere;
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const eye = t(`ui.secrets.${isSeen ? 'hide' : 'show'}`);

  useLayoutEffect(() => {
    if (autoFocus) box.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    const css = getComputedStyle(el);
    const line = parseFloat(css.lineHeight) || 18;
    const pad = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom) || 0;
    const rows = Math.max(1, Math.round((el.scrollHeight - pad) / line));
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(rows, LINES_MAX) * line + pad + border}px`;
    el.style.overflowY = rows > LINES_MAX ? 'auto' : 'hidden';
  }, [value, isSeen]);

  return (
    // No browser may keep what is typed (edge-field.tsx, `isSecret`)
    <form autoComplete="off" className={styles.field} onSubmit={e => e.preventDefault()}>
      <div className={styles.head}>
        <label htmlFor={id}>{label}</label>
        {beside && <div className={styles.beside}>{beside}</div>}
      </div>
      <div className={styles.box} {...(isSeen ? {} : KEPT_IN)}>
        <textarea
          ref={box}
          id={id}
          className={cc([
            isSecret && styles.secret,
            !isSeen && styles.dotted,
            !!inBox && styles.withMore,
          ])}
          value={value}
          rows={1}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete={isSecret ? 'one-time-code' : 'off'}
          readOnly={readOnly}
          aria-invalid={problem !== null}
          onChange={e => onChange(lines ? e.target.value : e.target.value.replace(/[\r\n]+/g, ''))}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            if (lines && !e.ctrlKey && !e.metaKey && (e.shiftKey || /[\r\n]/.test(value))) return;
            e.preventDefault();
            onEnter();
          }}
        />
        {isSecret && (
          <div className={styles.buttons}>
            {inBox}
            <button
              type="button"
              aria-label={eye}
              aria-pressed={isSeen}
              onMouseDown={e => e.preventDefault()}
              onClick={() => (onSeen ?? setSeen)(!isSeen)}
            >
              {isSeen ? <LuEyeOff aria-hidden /> : <LuEye aria-hidden />}
              <HoverHint kind="help" hint={() => eye} />
            </button>
          </div>
        )}
      </div>
      {problem !== null && (
        <div className={styles.problem} role="alert">
          {problem}
        </div>
      )}
    </form>
  );
}
