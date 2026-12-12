import { useEffect, useRef, useState } from 'react';
import { EdgeChip, EdgeFrame, EdgePill } from '../edge-frame/edge-frame';
import styles from './paste-field.module.scss';

interface PasteFieldProps {
  label: string;
  placeholder: string;
  applyLabel: string;
  busyLabel: string;
  cancelLabel: string;
  warning?: string;
  onApply: (text: string, signal: AbortSignal) => Promise<void>;
  onDismiss: () => void;
}

/** A multiline paste surface with explicit apply and an error that leaves the text editable. */
export function PasteField({
  label,
  placeholder,
  applyLabel,
  busyLabel,
  cancelLabel,
  warning,
  onApply,
  onDismiss,
}: PasteFieldProps) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    return () => pending.current?.abort();
  }, []);

  const apply = async () => {
    if (pending.current || !text.trim()) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setProblem('');
    try {
      await onApply(text, request.signal);
      if (!request.signal.aborted) onDismiss();
    } catch (error) {
      if (request.signal.aborted) return;
      setProblem(error instanceof Error ? error.message : String(error));
      input.current?.focus({ preventScroll: true });
    } finally {
      if (!request.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-label={label}
      className={styles.paste}
      data-bm-popover-keep
      onMouseDown={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          onDismiss();
        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          void apply();
        }
      }}
    >
      <label className={styles.title}>
        {label}
        <EdgeFrame editing error={!!problem} className={styles.frame}>
          <textarea
            ref={input}
            className={styles.editor}
            value={text}
            spellCheck={false}
            autoComplete="off"
            readOnly={busy}
            aria-invalid={!!problem}
            placeholder={placeholder}
            onChange={e => {
              setText(e.target.value);
              setProblem('');
            }}
          />
        </EdgeFrame>
      </label>
      {warning && <div className={styles.warning}>{warning}</div>}
      {problem && (
        <div className={styles.problem} role="alert">
          {problem}
        </div>
      )}
      <div className={styles.actions}>
        <EdgePill inline>
          <EdgeChip onClick={onDismiss}>{cancelLabel}</EdgeChip>
          <EdgeChip active unavailable={busy || !text.trim()} onClick={() => void apply()}>
            {busy ? busyLabel : applyLabel}
          </EdgeChip>
        </EdgePill>
      </div>
    </div>
  );
}
