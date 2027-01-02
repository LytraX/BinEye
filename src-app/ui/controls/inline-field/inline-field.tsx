import {
  Fragment,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import type { EdgeFieldProps } from '../edge-field/edge-field';
import { useUncommitted } from '../uncommitted';
import styles from './inline-field.module.scss';

/** What a list of suggestions beside the field does to it */
export interface InlineFieldHandle {
  area: HTMLTextAreaElement | null;
  /** This text, as if it was typed and confirmed; the focus stays */
  take: (text: string) => void;
}

interface InlineFieldProps {
  handleRef?: Ref<InlineFieldHandle>;
  /** Each text as it is typed, before it is sent */
  onText?: (text: string) => void;
  /** Asked before the field's own keys; true: the key was for something beside it */
  onKey?: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  onLeave?: () => void;
  value: string;
  label: string;
  placeholder?: string;
  fixedHeight?: boolean;
  compact?: boolean;
  multiline?: boolean;
  /** Several lines are its value's own form: Enter starts the next one, and does not finish */
  enterBreaks?: boolean;
  disabled?: boolean;
  editRequest?: number;
  /** An `editRequest` selects the text: it was given, and what is typed takes its place */
  selectOnRequest?: boolean;
  check?: (value: string) => string | null;
  /** How a line of the text is drawn while it isn't typed in (a slot coloured): the same letters */
  view?: (line: string) => ReactNode;
  onDraft?: (problem: string | null) => void;
  onTyping?: EdgeFieldProps['onTyping'];
  onChange: (value: string) => void;
}

/** A text-sized editor that shows line breaks inline when it loses focus. */
export function InlineField({
  handleRef,
  onText,
  onKey,
  onLeave,
  value,
  label,
  placeholder,
  fixedHeight,
  compact,
  multiline = false,
  enterBreaks = false,
  disabled,
  editRequest,
  selectOnRequest = false,
  check,
  view = line => line,
  onDraft,
  onTyping,
  onChange,
}: InlineFieldProps) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const cancelled = useRef(false);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<{
    value: string;
    text: string;
    /** The value the typing began over, or the text last sent: the value may have changed since */
    settled: string;
  } | null>(null);
  const shown = draft && (focused || draft.value === value) ? draft.text : value;
  const problem = check?.(shown) ?? null;
  useUncommitted(focused && draft !== null && draft.text !== draft.settled);
  const lines = shown.split(/\r\n?|\n/);

  useImperativeHandle(handleRef, () => ({
    area: editor.current,
    take: text => {
      setDraft({ value, text, settled: text });
      if (text !== value) onChange(text);
    },
  }));

  useEffect(() => onDraft?.(problem), [onDraft, problem]);
  useEffect(() => () => onDraft?.(null), [onDraft]);
  useEffect(() => {
    if (editRequest === undefined || !editor.current) return;
    editor.current.focus({ preventScroll: true });
    const end = editor.current.value.length;
    editor.current.setSelectionRange(selectOnRequest ? 0 : end, end);
  }, [editRequest, selectOnRequest]);

  return (
    <div
      className={styles.field}
      data-compact={compact || undefined}
      data-invalid={!!problem || undefined}
    >
      <textarea
        ref={editor}
        value={shown}
        placeholder={placeholder}
        aria-label={label}
        aria-invalid={!!problem}
        aria-multiline={multiline}
        rows={!fixedHeight && focused && multiline ? Math.min(lines.length, 5) : 1}
        wrap="off"
        spellCheck={false}
        readOnly={disabled}
        tabIndex={disabled ? -1 : undefined}
        onFocus={() => {
          setFocused(true);
          cancelled.current = false;
        }}
        onChange={event => {
          const target = event.currentTarget;
          const text = target.value;
          if (!multiline && /[\r\n]/.test(text)) return;
          const settled = draft?.settled ?? value;
          setDraft({ value, text, settled });
          onText?.(text);
          onTyping?.(target, () => {
            if (
              target.ownerDocument.activeElement === target &&
              text === target.value &&
              text !== value &&
              !check?.(text)
            ) {
              setDraft({ value, text, settled: text });
              onChange(text);
            }
          });
        }}
        onPaste={event => {
          if (!multiline && /[\r\n]/.test(event.clipboardData.getData('text')))
            event.preventDefault();
        }}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing || onKey?.(event)) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            cancelled.current = true;
            event.currentTarget.blur();
          } else if (event.key === 'Enter' && !(multiline && (event.shiftKey || enterBreaks))) {
            event.preventDefault();
            if (!event.shiftKey) event.currentTarget.blur();
          }
        }}
        onBlur={() => {
          setFocused(false);
          onLeave?.();
          if (cancelled.current || !problem) {
            setDraft(null);
            if (!cancelled.current && draft && shown !== draft.settled && shown !== value)
              onChange(shown);
          } else {
            setDraft({ value, text: shown, settled: draft?.settled ?? value });
          }
        }}
      />
      <span className={styles.preview} aria-hidden>
        {!shown && placeholder && <span className={styles.placeholder}>{placeholder}</span>}
        {lines.map((line, index) => (
          <Fragment key={index}>
            {index > 0 && <span className={styles.break}>↵</span>}
            {view(line)}
          </Fragment>
        ))}
      </span>
    </div>
  );
}
