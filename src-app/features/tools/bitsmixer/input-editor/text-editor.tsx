/**
 * The Input node's Text mode (UI.md, "The Input node's editor"): the bytes as text in the field's
 * encoding, in a multi-line text area drawn as the hex editor is (its font, its row height, its
 * frame: the field's). A real textarea takes the typing, so an IME, the clipboard and the
 * browser's own undo of the text area work; every change is the bytes of the text in the encoding.
 *
 * Bytes that aren't valid in the encoding: the field shows the text it can read with each bad
 * stretch marked as its bytes (`\xNN`), and says so; the value changes only when the user types.
 * A character the encoding can't hold (Latin-1 and Greek) is said under the field, and the value
 * keeps its last good bytes until the text is one the encoding holds.
 */
import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  encodingOrDefault,
  type DecodedSegment,
  type EncodingId,
} from '@shared/bitsmixer/encodings/encodings';
import { ROW_HEIGHT } from '../hex/hex-render';
import type { InputBytes } from './use-input-bytes';
import styles from './input-editor.module.scss';

// The padding above the text and below it (the chips straddle the field's bottom edge)
const PAD_Y = 4 + 11;

export interface TextEditorProps {
  value: InputBytes;
  encoding: EncodingId;
  width: number;
  maxHeight: number;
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
}

/**
 * The index in the decoded text (each bad stretch one U+FFFD) of a point in the marked view: in a
 * text stretch the character there, on a bad stretch the place before or after it
 */
function textIndexAt(x: number, y: number, segments: DecodedSegment[]): number | null {
  const doc = document as Document & {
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
  const span = (node instanceof Element ? node : node?.parentElement)?.closest('[data-seg]');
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
  value,
  encoding,
  width,
  maxHeight,
  placeholder,
  editing,
  onEditing,
  onLeave,
  onProblem,
  keysTabIndex = 0,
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

  // While the user types, the text area holds their text; else the bytes' text
  const [draft, setDraft] = useState<string | null>(null);
  // Bad bytes are shown marked until the user starts typing over them
  const [takeOver, setTakeOver] = useState(false);
  const marked = decoded.badBytes > 0 && !takeOver && draft === null;
  const text = draft ?? decoded.text;

  useEffect(() => {
    if (!editing) {
      setDraft(null);
      setTakeOver(false);
    }
  }, [editing]);

  useEffect(() => {
    onProblem(
      decoded.badBytes > 0 && draft === null
        ? {
            text: t('tools.bitsmixer.nodes.input.badText', {
              count: decoded.badBytes,
              encoding: enc.name,
            }),
            error: false,
          }
        : null
    );
  }, [decoded.badBytes, draft, enc.name, onProblem, t]);

  // The text area's height follows its text, up to the field's greatest height (then it scrolls)
  const [height, setHeight] = useState(ROW_HEIGHT + PAD_Y);
  useLayoutEffect(() => {
    const a = areaRef.current;
    if (!a) return;
    a.style.height = '0px';
    const h = Math.min(maxHeight, Math.max(ROW_HEIGHT + PAD_Y, a.scrollHeight));
    a.style.height = `${h}px`;
    setHeight(h);
  }, [text, width, maxHeight, marked]);

  const onChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = e.target.value;
    setDraft(next);
    setTakeOver(true);
    if (!bytes || value.readOnly || value.committing) return;
    const r = enc.encode(next);
    if (!r.ok) {
      const chars = [...new Set(r.unencodable.map(u => u.char))].slice(0, 5).join(' ');
      onProblem({
        text: t('tools.bitsmixer.nodes.input.cantHold', { encoding: enc.name, chars }),
        error: true,
      });
      return;
    }
    onProblem(null);
    bytes.replace(0, bytes.length, r.bytes);
    value.edited();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      value.flush();
      onLeave();
      return;
    }
    // The canvas's keys (Delete removes a node) never see the text's
    e.stopPropagation();
  };

  const readOnly = value.readOnly !== null || value.committing || !bytes;

  return (
    <div className={styles.textEditor} style={{ width }} onMouseDown={e => e.stopPropagation()}>
      {marked && (
        // What can be read, each bad stretch as its bytes; a click starts typing over it
        <div
          className={styles.marked}
          style={{ maxHeight, minHeight: height }}
          aria-hidden
          onMouseDown={e => {
            e.preventDefault();
            const at = textIndexAt(e.clientX, e.clientY, decoded.segments);
            setTakeOver(true);
            requestAnimationFrame(() => {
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
      <textarea
        ref={areaRef}
        className={styles.textArea}
        data-bm-input-text
        tabIndex={keysTabIndex}
        style={marked ? { position: 'absolute', opacity: 0, pointerEvents: 'none' } : undefined}
        value={text}
        placeholder={placeholder}
        readOnly={readOnly}
        aria-label={t('tools.bitsmixer.nodes.input.textLabel', { encoding: enc.name })}
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        onChange={onChange}
        onKeyDown={onKeyDown}
        onFocus={() => {
          onEditing(true);
          if (marked) setTakeOver(true);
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
