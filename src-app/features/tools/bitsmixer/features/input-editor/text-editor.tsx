/**
 * The Input node's Text mode (UI.md, "The Input node's editor"): the bytes as text in the field's
 * encoding, in the editor's text area (text-area.tsx: a real textarea drawn as the hex editor is,
 * shared with the Template node); every change is the bytes of the text in the encoding.
 *
 * Bytes that aren't valid in the encoding: the field shows the text it can read with each bad
 * stretch marked as its bytes (`\xNN`), and says so; the value changes only when the user types.
 * A character the encoding can't hold (Latin-1 and Greek) is said under the field, and the value
 * keeps its last good bytes until the text is one the encoding holds; the text stays (unheld-text.ts).
 *
 * Line ends (line-ends.ts): the text area holds LF alone, so the editor keeps each line end's kind
 * beside it. An edit keeps the kinds of the line ends it didn't touch; one typed (Enter) or pasted
 * is `enter`'s kind; the field's own undo and redo give back the kinds they had
 * (use-line-ends-edit.ts).
 */
import React, {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  encodingOrDefault,
  type DecodedSegment,
  type EncodingId,
} from '@shared/tools/bitsmixer/encodings/encodings';
import {
  FIELD_LEAST,
  FIELD_PAD_BOTTOM,
  textFieldHeight,
} from '@shared/tools/bitsmixer/input-field-layout';
import { joinLineEnds, splitLineEnds, type LineEnd } from '@shared/tools/bitsmixer/line-ends';
import { useSettled } from '@/bitsmixer/features/nodes/use-corner-resize';
import { isElement, ownerWindowOf } from '@ui/owner-window';
import { sameBytes } from '@shared/utils/same-bytes';
import { EditorTextArea } from './text-area';
import { dropUnheld, keepUnheld, unheldChars, useUnheldText } from './unheld-text';
import { useLineEndsEdit } from './use-line-ends-edit';
import type { InputBytes } from './use-input-bytes';
import styles from './input-editor.module.scss';

export interface TextEditorProps {
  sourceId: string;
  value: InputBytes;
  encoding: EncodingId;
  width: number;
  maxHeight: number;
  /** The text area is `maxHeight` high, whatever the text */
  fill?: boolean;
  /** Shown, selected and copied, never changed */
  readOnly?: boolean;
  placeholder: string;
  editing: boolean;
  onEditing: (editing: boolean) => void;
  onLeave: () => void;
  /**
   * A note about the text under the field (null: none): bytes that aren't valid (a note), or
   * characters the encoding can't hold (an error, the field framed in red)
   */
  onProblem: (problem: { text: string; error: boolean } | null) => void;
  /** -1 after Escape: Tab then goes on to the next control, not back into the field */
  keysTabIndex?: number;
  /** The line end Enter types (and a paste's line ends become) */
  enter: LineEnd;
  /**
   * The text's line ends' kinds, in order, each time they change, and a check of whether the
   * bytes are exactly the text in the encoding (then every line end can be rewritten), for the
   * chip to ask as its menu opens
   */
  onLineEnds: (ends: readonly LineEnd[], isConvertible: () => boolean) => void;
}

/** The characters past which a text that is only shown waits for a pause, and that pause */
const LONG_TEXT = 1 << 16;
const FOLLOW_MS = 1000;

/** The text's height. An area with room to spare says its own, so it's read with none */
function heightOfText(area: HTMLTextAreaElement): number {
  if (area.scrollHeight > area.clientHeight) return area.scrollHeight;
  const { height } = area.style;
  area.style.height = '0px';
  const text = area.scrollHeight;
  area.style.height = height;
  return text;
}

/** What is typed, with the bytes it made and the holder they're in */
interface Draft {
  text: string;
  ends: LineEnd[];
  holder: InputBytes['bytes'];
  made: Uint8Array | null;
}

/**
 * The index in the decoded text (each bad stretch one U+FFFD) of a point in the marked view: in a
 * text stretch the character there, on a bad stretch the place before or after it
 */
function textIndexAt(
  view: Element,
  x: number,
  y: number,
  segments: DecodedSegment[]
): number | null {
  const doc = view.ownerDocument as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  let node: Node | null = null;
  let offset = 0;
  const pos = doc.caretPositionFromPoint?.(x, y);
  if (pos) {
    node = pos.offsetNode;
    offset = pos.offset;
  } else {
    const r = doc.caretRangeFromPoint?.(x, y);
    if (r) {
      node = r.startContainer;
      offset = r.startOffset;
    }
  }
  const span = (isElement(node) ? node : node?.parentElement)?.closest('[data-seg]');
  if (!span) return null;
  const seg = Number(span.getAttribute('data-seg'));
  let index = 0;
  for (let i = 0; i < seg; i++) {
    const s = segments[i];
    index += s.kind === 'text' ? s.text.length : 1;
  }
  const s = segments[seg];
  if (s.kind === 'text') return index + Math.min(offset, s.text.length);
  // On a bad stretch: before it in its first half, after it in its second
  return index + (offset > (span.textContent?.length ?? 0) / 2 ? 1 : 0);
}

function TextEditorComponent({
  sourceId,
  value,
  encoding,
  width,
  maxHeight,
  fill = false,
  readOnly = false,
  placeholder,
  editing,
  onEditing,
  onLeave,
  onProblem,
  keysTabIndex = 0,
  enter,
  onLineEnds,
}: TextEditorProps) {
  const { t } = useTranslation();
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const bytes = value.bytes;
  const enc = encodingOrDefault(encoding);

  // The bytes as text, and their bad stretches (recomputed when the bytes or the encoding change)
  const decoded = useMemo(() => {
    const b = bytes?.toBytes() ?? new Uint8Array(0);
    return enc.decode(b);
    // value.version stands for the bytes' changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bytes, value.version, enc]);

  // The text as the area holds it (LF alone), and its line ends' kinds
  const split = useMemo(() => splitLineEnds(decoded.text), [decoded]);

  // While the user types, the text area holds their text and its line ends; else the bytes'
  const [typed, setDraft] = useState<Draft | null>(null);
  // Bytes from elsewhere meanwhile (the sheet's undo, an agent's edit) take the typed text's place
  const isStale = useMemo(() => {
    if (!typed || typed.holder === bytes) return false;
    const now = bytes?.toBytes();
    return !now || !typed.made || !sameBytes(now, typed.made);
  }, [typed, bytes]);
  const draft = isStale ? null : typed;
  // A text the encoding couldn't hold, typed here before or in the other place
  const unheld = useUnheldText(sourceId, enc.id, () => bytes?.toBytes());
  const own = draft ?? unheld;
  // Bad bytes are shown marked until the user starts typing over them
  const [takeOver, setTakeOver] = useState(false);
  const marked = decoded.badBytes > 0 && !takeOver && own === null;
  const now = own?.text ?? split.text;
  // A long text only shown is laid out whole each time it's another one, which would hold up the
  // typing in the sidebar: it follows once that pauses
  const text = useSettled(now, readOnly && now.length > LONG_TEXT, FOLLOW_MS);
  const ends = own?.ends ?? split.ends;

  useEffect(() => {
    if (!editing) {
      setDraft(null);
      setTakeOver(false);
    }
  }, [editing]);

  const editEnds = useLineEndsEdit(areaRef, text, ends);

  // Every line end can be rewritten when the text encodes back to these very bytes: with bad
  // bytes, or in an encoding where one text has several byte forms (ISO-2022-JP's ESC ( J,
  // Shift_JIS's duplicate codes), a rewrite would change bytes away from the line ends. It
  // encodes the whole text, so the chip asks only as its menu opens, not at every keystroke
  const isUnheld = unheld !== null;
  const isConvertible = useCallback(() => {
    if (decoded.badBytes > 0 || isUnheld) return false;
    const b = bytes?.toBytes();
    if (!b) return true;
    const back = enc.encode(decoded.text);
    return back.ok && back.bytes.length === b.length && back.bytes.every((x, i) => x === b[i]);
    // decoded stands for the bytes: it is worked out again whenever they change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decoded, enc, isUnheld]);
  useEffect(() => onLineEnds(ends, isConvertible), [ends, isConvertible, onLineEnds]);

  const badBytes = own ? 0 : decoded.badBytes;
  useEffect(() => {
    if (unheld) {
      const chars = unheldChars(unheld, enc.id);
      const text = t('tools.bitsmixer.nodes.input.cantHold', { encoding: enc.name, chars });
      onProblem({ text, error: true });
    } else if (badBytes > 0) {
      const values = { count: badBytes, encoding: enc.name };
      onProblem({ text: t('tools.bitsmixer.nodes.input.badText', values), error: false });
    } else onProblem(null);
  }, [badBytes, unheld, enc, onProblem, t]);

  // The text area's height follows its text, up to the field's greatest height (then it scrolls)
  const [height, setHeight] = useState(FIELD_LEAST);
  useLayoutEffect(() => {
    const a = areaRef.current;
    if (!a) return;
    const h = fill ? maxHeight : textFieldHeight(heightOfText(a), maxHeight);
    a.style.height = `${h}px`;
    setHeight(h);
  }, [text, width, maxHeight, fill, marked]);

  /** A press under the text's last line: the caret goes to the end, and a drag selects from there */
  const onGroundDown = (e: React.MouseEvent) => {
    const a = areaRef.current;
    if (!a || e.target !== a || e.button !== 0 || e.shiftKey) return;
    const textHeight = heightOfText(a);
    const isUnder = (y: number) => {
      const rect = a.getBoundingClientRect();
      const zoom = rect.height / a.offsetHeight || 1;
      return (y - rect.top) / zoom >= textHeight - FIELD_PAD_BOTTOM;
    };
    if (!isUnder(e.clientY)) return;
    // The browser starts at the last line's place nearest the pointer, and does so after the event
    const fromEnd = ({ clientY }: { clientY: number }) =>
      setTimeout(() => {
        const end = a.value.length;
        const at = a.selectionDirection === 'forward' ? a.selectionEnd : a.selectionStart;
        a.setSelectionRange(isUnder(clientY) ? end : at, end, 'backward');
      });
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) stop();
      else fromEnd(ev);
    };
    const win = ownerWindowOf(a);
    const stop = () => {
      win.removeEventListener('mousemove', move);
      win.removeEventListener('mouseup', stop);
      win.removeEventListener('blur', stop);
    };
    fromEnd(e);
    win.addEventListener('mousemove', move);
    win.addEventListener('mouseup', stop);
    win.addEventListener('blur', stop);
  };

  const onChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = e.target.value;
    // The line ends the edit didn't touch keep their kinds; the ones it added are Enter's
    const nextEnds = editEnds(text, ends, e, enter);
    const typing = { text: next, ends: nextEnds, holder: bytes };
    setTakeOver(true);
    const r = bytes && enc.encode(joinLineEnds(next, nextEnds, enter));
    if (!bytes || !r?.ok) {
      const over = bytes?.toBytes() ?? null;
      setDraft({ ...typing, made: over });
      if (over) keepUnheld(sourceId, { text: next, ends: nextEnds, encoding: enc.id, over });
      return;
    }
    setDraft({ ...typing, made: r.bytes });
    dropUnheld(sourceId);
    // Only the bytes that changed are an edit: the piece table holds what was typed, not the text
    bytes.setBytes(r.bytes);
    value.edited();
  };

  return (
    <div
      data-node-control
      className={styles.textEditor}
      style={{ width }}
      onMouseDown={e => {
        e.stopPropagation();
        onGroundDown(e);
      }}
    >
      {marked && (
        // What can be read, each bad stretch as its bytes; a click starts typing over it
        <div
          data-node-control
          className={styles.marked}
          style={{ maxHeight, minHeight: height }}
          aria-hidden
          onMouseDown={e => {
            if (readOnly) return;
            e.preventDefault();
            const last = e.currentTarget.lastElementChild?.getBoundingClientRect();
            const index =
              last && e.clientY >= last.bottom
                ? decoded.text.length
                : textIndexAt(e.currentTarget, e.clientX, e.clientY, decoded.segments);
            // In the area's text, where a CR LF is one character
            const at =
              index === null ? null : splitLineEnds(decoded.text.slice(0, index)).text.length;
            setTakeOver(true);
            ownerWindowOf(e.currentTarget).requestAnimationFrame(() => {
              const a = areaRef.current;
              if (!a) return;
              a.focus();
              // The caret where the click was, in the text the area now holds
              if (at !== null) a.setSelectionRange(at, at);
            });
          }}
        >
          {decoded.segments.map((s, i) =>
            s.kind === 'text' ? (
              <span key={i} data-seg={i}>
                {s.text}
              </span>
            ) : (
              <span key={i} data-seg={i} className={styles.bad}>
                {Array.from(s.bytes, b => `\\x${b.toString(16).padStart(2, '0')}`).join('')}
              </span>
            )
          )}
        </div>
      )}
      <EditorTextArea
        areaRef={areaRef}
        data={{ 'data-bm-input-text': true }}
        keysTabIndex={keysTabIndex}
        style={marked ? { position: 'absolute', opacity: 0, pointerEvents: 'none' } : undefined}
        text={text}
        placeholder={placeholder}
        readOnly={readOnly || !bytes}
        ariaLabel={t('tools.bitsmixer.nodes.input.textLabel', { encoding: enc.name })}
        onChange={onChange}
        onEscape={() => {
          value.flush();
          onLeave();
        }}
        onFocus={() => {
          onEditing(true);
          if (marked && !readOnly) setTakeOver(true);
        }}
        onBlur={() => {
          value.flush();
          onEditing(false);
        }}
      />
    </div>
  );
}

export const TextEditor = memo(TextEditorComponent);
