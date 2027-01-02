/**
 * A value edited in place, in the edge: the number input's way of editing
 * (`CompactNumberInput`) for a value typed as text, shared by the text field and the bytes field.
 *
 * - **At rest:** the value with no box; the edge's hover tint and frame. A click turns the same
 *   frame to its editing state (the dark ground and the amber frame) with the caret where it was
 *   clicked: same box, same font, same width, so the node doesn't jump.
 * - **Keys:** Enter confirms (Ctrl+Enter or Cmd+Enter in several lines, where Enter breaks a
 *   line); Escape cancels and puts the value back; a press outside confirms, as Tab does (the
 *   focus then goes on to the next control).
 * - **The check runs as you type:** a text with a problem is red at once, the problem on hover.
 *   Confirmed, it isn't sent: it stays as the field's draft, red, until it's right or cancelled,
 *   and the owner is told (`onDraft`, for the node's status).
 * - **The chips** sit on the frame's bottom edge, in the edge's pill (`EdgePill`).
 */
import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import cc from 'classcat';
import { EdgeFrame, EdgePill, EdgeStrip, edgeClasses } from '../edge-frame/edge-frame';
import { HoverHint } from '../hint-tooltip';
import { isFieldReplacement } from '../field-replacement';
import { useUncommitted } from '../uncommitted';
import { breaksAtSpaces } from '@shared/utils/field-text';
import { SEVERAL_LINES, watchLines } from './several-lines';
import styles from './edge-field.module.scss';
import { caretAt } from '@ui/caret-at';
import { ownerWindowOf } from '@ui/owner-window';

/** What the chips are drawn from */
export interface EdgeFieldState {
  /** The text the field shows: the one being typed, the draft, or the value */
  text: string;
  /** What's wrong with it, or null */
  problem: string | null;
  editing: boolean;
  /** Being edited in several lines */
  multiline: boolean;
  /** Edits it in several lines (the Lines chip), from rest or while editing */
  editLines: () => void;
}

export interface EdgeFieldProps {
  /** The value, as text in the form it's typed in */
  text: string;
  /** The value as drawn at rest (the view); the text itself when not given */
  view?: (text: string) => React.ReactNode;
  /**
   * Where a click in the view puts the caret: from an offset in the view's text to one in the
   * text (the view may draw characters differently); the offset itself when not given
   */
  textOffset?: (text: string, viewOffset: number) => number;
  /** What's wrong with a text, or null: a text with a problem is red and isn't sent */
  check?: (text: string) => string | null;
  /**
   * The form that the owner has the text read in, when there are several: a refused text is
   * confirmed once one is chosen that it is right in
   */
  form?: string;
  /** The field may hold line breaks: the Lines chip, and a pasted line break edits in lines */
  lines?: boolean;
  /**
   * No browser may keep what is typed. Edge has the text of a field with `off` in its form history,
   * not that of a code that is used once; and Chrome has the code's in the file it opens its tabs
   * from again, unless the form around it is `off`
   */
  isSecret?: boolean;
  /** The quiet text of an empty field */
  placeholder: string;
  /** The field's name, for its accessible label */
  label: string;
  /** Not editable (a wired value) */
  disabled?: boolean;
  /** The text's look (font, weight, width), on the view and the editor alike */
  className?: string;
  /**
   * The value is read as words: one that takes more than a line is read from the left and breaks at
   * its spaces. Without it every line stands at the right and breaks anywhere, as hex is read
   */
  words?: boolean;
  /** The chips on the edge */
  chips?: (state: EdgeFieldState) => React.ReactNode;
  /** Details of the text currently shown, below the edge's pill */
  details?: (state: EdgeFieldState) => React.ReactNode;
  /** A confirmed text the check passes, when it differs from the value */
  onConfirm: (text: string) => void;
  /** The editing ended; `isHeld`: with a text that has a problem, held as the field's draft */
  onFinish?: (isHeld: boolean) => void;
  /** Lets the owning document commit the current draft when typing pauses. */
  onTyping?: (field: HTMLTextAreaElement, confirm: () => void) => void;
  /**
   * The problem of the text the field holds in place of the value (a draft, or one typed), and that
   * text; null and null when it holds none
   */
  onDraft?: (problem: string | null, text: string | null) => void;
  /**
   * A draft to start from (a field drawn again: its sheet shown again): held as a draft
   * confirmed is, until the value changes or the user edits it
   */
  initialDraft?: string | null;
  /** Begin editing when a keyboard action elsewhere requests it. */
  editRequest?: number;
  /** Data attributes for the frame (tests, scripts) */
  frameProps?: Record<`data-${string}`, string | boolean | undefined>;
  /**
   * A key that changes the value in place (a number field's Up and Down): the new
   * text from the shown one, or null when the key isn't one. The new text is set as `set` does
   */
  keyStep?: (e: React.KeyboardEvent, shown: string) => string | null;
  /** Inside the frame, after the value (a number field's spin buttons) */
  trailing?: React.ReactNode;
  /** The field's text from outside (a number field's buttons and wheel) */
  handleRef?: React.Ref<EdgeFieldHandle>;
  /**
   * Said on hover when the text has no problem (a size limit's exact bytes), or
   * null; a problem is said instead when there is one
   */
  hint?: (text: string) => string | null;
}

/** What the owner can do to the field's text (`handleRef`) */
export interface EdgeFieldHandle {
  /** The text shown: the one being typed, the draft, or the value */
  shown: () => string;
  /**
   * Shows a text and confirms it when the check passes and it differs from the value; while
   * editing it replaces the typed text, and the editing goes on
   */
  set: (text: string) => void;
  /**
   * The text held (typed, or a draft) written in another form, when the owner changes the form it
   * is typed in: it goes on being edited and isn't confirmed. Nothing at rest with the value shown
   */
  rewrite: (text: string) => void;
}

/** The rows of the editor in several lines: at least this many, then it grows to the most */
const LINES_MIN = 4;
const LINES_MAX = 10;

/** The text offset under a point in an element, or null */
function viewOffsetAt(root: HTMLElement, x: number, y: number): number | null {
  // The root's own document: drawn in another window, the point is there
  const doc = root.ownerDocument;
  const caret = caretAt(doc, x, y);
  if (caret?.node.nodeType !== Node.TEXT_NODE || !root.contains(caret.node)) return null;
  let before = 0;
  const walk = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n === caret.node) return before + caret.offset;
    before += n.textContent?.length ?? 0;
  }
  return null;
}

export function EdgeField({
  text,
  view,
  textOffset,
  check,
  form,
  isSecret,
  lines = false,
  placeholder,
  label,
  disabled = false,
  className,
  words = false,
  chips,
  details,
  onConfirm,
  onFinish,
  onTyping,
  onDraft,
  initialDraft = null,
  editRequest,
  frameProps,
  keyStep,
  trailing,
  handleRef,
  hint,
}: EdgeFieldProps) {
  const [editing, setEditing] = useState(false);
  const [multiline, setMultiline] = useState(false);
  const [typed, setTyped] = useState('');
  /** The text editing began with, or the last one sent: the value may have changed since */
  const [settled, setSettled] = useState('');
  useUncommitted(editing && typed !== settled);
  /** A confirmed text with a problem: shown, red, not sent */
  const [draft, setDraft] = useState<string | null>(
    initialDraft !== null && initialDraft !== text ? initialDraft : null
  );
  const viewRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  /** Where the caret goes once the editor is there */
  const caretRef = useRef<number | null>(null);
  /** The editor is leaving by a key (Enter, Escape): its blur does nothing more */
  const leavingRef = useRef(false);

  // The value changed from outside (an undo, another control): a draft of the old one goes. Not at
  // the first draw: a draft given to start from stays
  const textRef = useRef(text);
  useEffect(() => {
    if (textRef.current === text) return;
    textRef.current = text;
    setDraft(null);
  }, [text]);

  const shown = editing ? typed : (draft ?? text);
  const problem = check?.(shown) ?? null;
  // A text with a problem held in place of the value: the node says what its output still uses
  const heldProblem = shown !== text ? problem : null;
  const heldText = heldProblem !== null ? shown : null;
  useEffect(() => onDraft?.(heldProblem, heldText), [heldProblem, heldText, onDraft]);
  useEffect(() => () => onDraft?.(null, null), [onDraft]);

  // The text shown, as of the last draw or the last `set` (a held button sets again before the
  // owner's value has come back)
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const setText = useCallback(
    (next: string) => {
      shownRef.current = next;
      const ok = !check?.(next);
      if (editing) {
        setTyped(next);
      } else {
        setDraft(ok || next === text ? null : next);
      }
      if (ok) setSettled(next);
      if (ok && next !== text) onConfirm(next);
    },
    [check, editing, onConfirm, text]
  );
  const rewrite = useCallback(
    (next: string) => {
      if (!editing && draft === null) return;
      shownRef.current = next;
      caretRef.current = next.length;
      leavingRef.current = false;
      if (draft !== null) setSettled(text);
      else if (typed === settled) setSettled(next);
      setDraft(null);
      setTyped(next);
      setEditing(true);
    },
    [draft, editing, settled, text, typed]
  );
  useImperativeHandle(handleRef, () => ({ shown: () => shownRef.current, set: setText, rewrite }), [
    setText,
    rewrite,
  ]);
  /** A step key: the new text set; true when it was one */
  const stepKey = (e: React.KeyboardEvent): boolean => {
    const next = keyStep?.(e, shownRef.current) ?? null;
    if (next === null) return false;
    e.preventDefault();
    e.stopPropagation();
    if (next !== shownRef.current) setText(next);
    return true;
  };

  const begin = useCallback(
    (caret: number | null, inLines: boolean) => {
      if (disabled) return;
      const start = draft ?? text;
      setTyped(start);
      setSettled(start);
      setMultiline(lines && (inLines || start.includes('\n')));
      caretRef.current = caret ?? start.length;
      leavingRef.current = false;
      setEditing(true);
    },
    [disabled, draft, lines, text]
  );
  const lastRequest = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (editRequest === undefined || lastRequest.current === editRequest) return;
    lastRequest.current = editRequest;
    begin(null, false);
  }, [begin, editRequest]);

  const finish = useCallback(
    (how: 'confirm' | 'cancel') => {
      // A refused text the user comes back to is theirs, though they change nothing in it
      const isTyped = typed !== settled || typed === draft;
      if (how === 'cancel' || !isTyped) {
        setDraft(null);
      } else if (check?.(typed)) {
        setDraft(typed === text ? null : typed);
      } else {
        setDraft(null);
        if (typed !== text) onConfirm(typed);
      }
      setEditing(false);
      setMultiline(false);
      onFinish?.(how === 'confirm' && isTyped && typed !== text && !!check?.(typed));
    },
    [check, draft, onConfirm, onFinish, settled, text, typed]
  );

  const lastForm = useRef(form);
  useEffect(() => {
    if (lastForm.current === form) return;
    lastForm.current = form;
    if (editing || draft === null || check?.(draft)) return;
    setDraft(null);
    if (draft !== text) onConfirm(draft);
    onFinish?.(false);
  }, [check, draft, editing, form, onConfirm, onFinish, text]);

  // The editor's height follows its text (in lines: from LINES_MIN rows to LINES_MAX, then it
  // scrolls), and the caret goes where the click was
  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!editing || !el) return;
    // Whole lines of the view's own line height, so the box is the view's to the fraction of a
    // pixel (scrollHeight is rounded)
    el.style.height = 'auto';
    const css = ownerWindowOf(el).getComputedStyle(el);
    // A line box's height as the layout keeps it: floored to its 1/64 px unit
    const lineHeight = Math.floor((parseFloat(css.lineHeight) || 16) * 64) / 64;
    const pad = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom);
    const rows = Math.max(1, Math.round((el.scrollHeight - pad) / lineHeight));
    const shown = Math.min(
      multiline ? LINES_MAX : Infinity,
      Math.max(multiline ? LINES_MIN : 1, rows)
    );
    el.style.height = `${shown * lineHeight + pad + (el.offsetHeight - el.clientHeight)}px`;
    el.style.overflowY = rows > shown ? 'auto' : 'hidden';
    el.toggleAttribute('data-from-left', words && rows > 1);
    el.toggleAttribute(SEVERAL_LINES, shown > 1);
    if (caretRef.current !== null) {
      el.focus({ preventScroll: true });
      const at = Math.min(caretRef.current, el.value.length);
      el.setSelectionRange(at, at);
      caretRef.current = null;
    }
  }, [editing, multiline, typed, words]);

  useLayoutEffect(() => {
    if (!editing && viewRef.current) return watchLines(viewRef.current);
  }, [editing]);

  const editLines = useCallback(() => {
    if (!lines) return;
    if (editing) {
      setMultiline(true);
      caretRef.current = editorRef.current?.selectionStart ?? typed.length;
    } else {
      begin(null, true);
    }
  }, [begin, editing, lines, typed.length]);

  const onViewClick = (e: React.MouseEvent) => {
    if (disabled || !viewRef.current) return;
    const at = viewOffsetAt(viewRef.current, e.clientX, e.clientY);
    const start = draft ?? text;
    begin(at === null ? null : (textOffset?.(start, at) ?? at), false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // The sheet's keys (Delete removes a node) aren't for the text being typed
    e.stopPropagation();
    if (stepKey(e)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      leavingRef.current = true;
      finish('cancel');
      viewRef.current?.focus({ preventScroll: true });
    } else if (e.key === 'Enter' && (!multiline || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      leavingRef.current = true;
      finish('confirm');
      viewRef.current?.focus({ preventScroll: true });
    }
  };

  // Without a space there is nowhere to break but anywhere: an alphabet keeps its full lines
  const atSpaces = words && breaksAtSpaces(shown) && styles.words;
  const drawn = view ? view(shown) : shown;
  const state: EdgeFieldState = { text: shown, problem, editing, multiline, editLines };

  const editor = (
    <textarea
      ref={editorRef}
      data-while-editing
      className={cc([styles.value, styles.editor, multiline && styles.lines, atSpaces, className])}
      value={typed}
      placeholder={placeholder}
      aria-label={label}
      aria-invalid={problem !== null}
      rows={1}
      spellCheck={false}
      autoComplete={isSecret ? 'one-time-code' : 'off'}
      onChange={e => {
        const next = e.target.value;
        shownRef.current = next;
        setTyped(next);
        onTyping?.(e.target, () => {
          if (!leavingRef.current && shownRef.current === next && next !== text && !check?.(next)) {
            setSettled(next);
            onConfirm(next);
          }
        });
      }}
      onKeyDown={onKeyDown}
      onPaste={e => {
        if (lines && !multiline && /[\r\n]/.test(e.clipboardData.getData('text'))) {
          setMultiline(true);
        }
      }}
      onBlur={e => {
        if (leavingRef.current) return;
        leavingRef.current = true;
        finish(isFieldReplacement(e.currentTarget) ? 'cancel' : 'confirm');
      }}
    />
  );

  return (
    <div className={cc([styles.root, chips ? edgeClasses.host : styles.plain])}>
      <EdgeFrame
        className={styles.frame}
        editing={editing}
        hoverable={!disabled}
        error={problem !== null}
        {...frameProps}
      >
        {editing ? (
          isSecret ? (
            <form autoComplete="off" className={styles.form}>
              {editor}
            </form>
          ) : (
            editor
          )
        ) : (
          <div
            ref={viewRef}
            role="button"
            tabIndex={disabled ? -1 : 0}
            aria-label={label}
            aria-disabled={disabled}
            aria-invalid={problem !== null}
            className={cc([
              styles.value,
              styles.view,
              disabled && styles.disabled,
              atSpaces,
              className,
            ])}
            onClick={onViewClick}
            onKeyDown={e => {
              if (stepKey(e)) return;
              if (e.key === 'Enter' || e.key === ' ' || e.key === 'F2') {
                e.preventDefault();
                e.stopPropagation();
                begin(null, false);
              }
            }}
          >
            {shown.length === 0 ? (
              <span className={styles.placeholder}>{placeholder}</span>
            ) : words ? (
              <span className={styles.block}>{drawn}</span>
            ) : (
              drawn
            )}
          </div>
        )}
        {trailing}
        <HoverHint
          kind="both"
          stateHint={() => problem}
          hint={() => problem ?? hint?.(shown) ?? null}
          disabled={problem === null && !hint}
        />
      </EdgeFrame>
      {chips && (
        <EdgeStrip
          editing={editing}
          // A press on a chip keeps the editor's focus (the Lines chip changes it in place); the
          // node doesn't take it as a drag
          onMouseDown={e => {
            e.stopPropagation();
            if (editing) e.preventDefault();
          }}
        >
          <EdgePill>{chips(state)}</EdgePill>
        </EdgeStrip>
      )}
      {details?.(state)}
    </div>
  );
}
