/**
 * The text area of the Input node's Text mode, shared with the Template node's editor: a real
 * textarea (an IME, the clipboard and the browser's own undo of the text work) drawn as the hex
 * editor is (its font, its row height, its padding, room under the text for the chips on the
 * frame's bottom edge).
 *
 * - Escape leaves the text (`onEscape`); the canvas never sees the text's keys (Delete would
 *   remove a node).
 * - `layer`: the text drawn under the area, its own spans coloured (the Template's slots), the
 *   area's text transparent over it and its caret and selection kept. The layer wraps as the area
 *   does (the same box, font and wrapping) and follows its scrolling.
 */
import React, { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import cc from 'classcat';
import styles from './input-editor.module.scss';

export interface EditorTextAreaProps {
  text: string;
  placeholder: string;
  ariaLabel: string;
  readOnly?: boolean;
  /** -1 after Escape: Tab then goes on to the next control, not back into the text */
  keysTabIndex?: number;
  style?: CSSProperties;
  areaRef?: React.RefObject<HTMLTextAreaElement | null>;
  /** The text drawn under the area (its spans for `text`), the area's own text then transparent */
  layer?: ReactNode;
  /** Data attributes for the area (the e2e checks' way in) */
  data?: Record<`data-${string}`, string | boolean>;
  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onScroll?: (area: HTMLTextAreaElement) => void;
  onEscape: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onContextMenu?: (e: React.MouseEvent<HTMLTextAreaElement>) => void;
  onClick?: (e: React.MouseEvent<HTMLTextAreaElement>) => void;
  onMouseMove?: (e: React.MouseEvent<HTMLTextAreaElement>) => void;
}

export function EditorTextArea({
  text,
  placeholder,
  ariaLabel,
  readOnly = false,
  keysTabIndex = 0,
  style,
  areaRef,
  layer,
  data,
  onChange,
  onKeyDown: onEditorKey,
  onScroll,
  onEscape,
  onFocus,
  onBlur,
  onContextMenu,
  onClick,
  onMouseMove,
}: EditorTextAreaProps) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = areaRef ?? own;
  const layerRef = useRef<HTMLDivElement>(null);

  // The layer follows the area's scrolling, and its size (a drag of the node's corner)
  useLayoutEffect(() => {
    const a = ref.current;
    const l = layerRef.current;
    if (!a || !l) return;
    l.scrollTop = a.scrollTop;
  });

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    onEditorKey?.(e);
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onEscape();
      return;
    }
    e.stopPropagation();
  };

  const area = (
    <textarea
      ref={ref}
      className={cc([styles.textArea, layer !== undefined && styles.overLayer])}
      tabIndex={keysTabIndex}
      style={style}
      value={text}
      placeholder={placeholder}
      readOnly={readOnly}
      aria-label={ariaLabel}
      spellCheck={false}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      onChange={onChange}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
      onContextMenu={onContextMenu}
      onClick={onClick}
      onMouseMove={onMouseMove}
      onScroll={e => {
        if (layerRef.current) layerRef.current.scrollTop = e.currentTarget.scrollTop;
        onScroll?.(e.currentTarget);
      }}
      {...data}
    />
  );
  if (layer === undefined) return area;
  return (
    <div
      className={styles.layered}
      style={style?.height !== undefined ? { height: style.height } : undefined}
    >
      <div ref={layerRef} className={styles.layer} aria-hidden>
        {layer}
        {/* A last line break takes a line in the area: the layer's takes one too */}
        {text.endsWith('\n') ? ' ' : ''}
      </div>
      {area}
    </div>
  );
}
