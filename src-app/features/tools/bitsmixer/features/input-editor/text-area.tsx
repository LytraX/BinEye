/**
 * The text area of the Input node's Text mode, shared with the Template node's editor, the Report's
 * and a list's lines (in their own look): a real textarea (an IME, the clipboard and the context menu work) drawn as the hex
 * editor is (its font, its row height, its padding).
 *
 * - **Not controlled by React.** React writes a textarea's `defaultValue` at every render it
 *   updates the element in, and again after every input event it sees (its change events'
 *   restore), and Chrome keeps the text of each such write: on a long text that is the whole text
 *   per key. So the textarea is drawn by a memoised child whose props stay the same while the
 *   user types; its input events are taken where they happen and go no further, so React's change
 *   handling never sees them; and its value is written only when the text it is given isn't the
 *   one it holds: a change from outside the field (the sheet's undo, a loaded file, Convert,
 *   another node). The field's own undo is the editor's (use-line-ends-edit.ts).
 * - Escape leaves the text (`onEscape`); the canvas never sees the text's keys (Delete would
 *   remove a node).
 * - `layer`: the text drawn under the area, its own spans coloured (the Template's slots), the
 *   area's text transparent over it and its caret and selection kept. The layer wraps as the area
 *   does (the same box, font and wrapping) and follows its scrolling.
 * - A text of many lines is `readonly` until the area is first focused (or something is dragged
 *   over it): Chrome 161's time for a writable textarea's lines grows with the square of the lines
 *   in all of the page's (ten of 2,000 lines: 4.5 s, read-only 0.3 s; 159 hasn't this). Selecting,
 *   copying and finding work in both.
 */
import React, {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import cc from 'classcat';
import { isHistoryKey } from '@features/history/history-controls';
import { undoIsSheets } from './use-line-ends-edit';
import styles from './input-editor.module.scss';

export interface EditorTextAreaProps {
  text: string;
  placeholder?: string;
  ariaLabel: string;
  readOnly?: boolean;
  /** -1 after Escape: Tab then goes on to the next control, not back into the text */
  keysTabIndex?: number;
  /** Its look, when it isn't the editors' own */
  className?: string;
  /** Its height in rows, when `style` gives none */
  rows?: number;
  style?: CSSProperties;
  areaRef?: React.RefObject<HTMLTextAreaElement | null>;
  /** The text drawn under the area (its spans for `text`), the area's own text then transparent */
  layer?: ReactNode;
  /** Data attributes for the area (the e2e checks' way in) */
  data?: Record<`data-${string}`, string | boolean>;
  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onScroll?: (area: HTMLTextAreaElement) => void;
  /** Without it, the field's keys go on to the page as any field's */
  onEscape?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onContextMenu?: (e: React.MouseEvent<HTMLTextAreaElement>) => void;
  onClick?: (e: React.MouseEvent<HTMLTextAreaElement>) => void;
  onMouseMove?: (e: React.MouseEvent<HTMLTextAreaElement>) => void;
  onMouseLeave?: () => void;
}

type Handlers = Pick<
  EditorTextAreaProps,
  | 'onChange'
  | 'onScroll'
  | 'onEscape'
  | 'onFocus'
  | 'onBlur'
  | 'onContextMenu'
  | 'onClick'
  | 'onMouseMove'
  | 'onMouseLeave'
> & { onKeyDown?: EditorTextAreaProps['onKeyDown'] };

interface AreaProps {
  areaRef: React.RefObject<HTMLTextAreaElement | null>;
  className: string;
  rows?: number;
  tabIndex: number;
  style?: CSSProperties;
  placeholder?: string;
  readOnly: boolean;
  ariaLabel: string;
  data?: Record<`data-${string}`, string | boolean>;
  /** Stable for the area's life: each reads the editor's latest handler */
  on: {
    keyDown: React.KeyboardEventHandler<HTMLTextAreaElement>;
    scroll: React.UIEventHandler<HTMLTextAreaElement>;
    focus: () => void;
    blur: () => void;
    dragEnter: () => void;
    contextMenu: React.MouseEventHandler<HTMLTextAreaElement>;
    click: React.MouseEventHandler<HTMLTextAreaElement>;
    mouseMove: React.MouseEventHandler<HTMLTextAreaElement>;
    mouseLeave: () => void;
  };
  /** Whether the editor handles these (a context menu given or not changes the browser's) */
  has: { contextMenu: boolean; click: boolean; mouseMove: boolean; mouseLeave: boolean };
}

/** The lines past which a text is read-only until its area is focused */
const MANY_LINES = 200;

function hasManyLines(text: string): boolean {
  let at = -1;
  for (let n = 0; n < MANY_LINES; n++) {
    at = text.indexOf('\n', at + 1);
    if (at < 0) return false;
  }
  return true;
}

/** Two flat records with the same keys and values (a style, the data attributes) */
function sameRecord(a: object | undefined, b: object | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a);
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  return ka.length === Object.keys(b).length && ka.every(k => ra[k] === rb[k]);
}

const sameArea = (a: AreaProps, b: AreaProps) =>
  a.areaRef === b.areaRef &&
  a.className === b.className &&
  a.rows === b.rows &&
  a.tabIndex === b.tabIndex &&
  a.placeholder === b.placeholder &&
  a.readOnly === b.readOnly &&
  a.ariaLabel === b.ariaLabel &&
  a.on === b.on &&
  sameRecord(a.style, b.style) &&
  sameRecord(a.data, b.data) &&
  sameRecord(a.has, b.has);

/** The textarea itself: drawn again only when one of its props changes, never for its text */
const Area = memo(function Area({
  areaRef,
  className,
  rows,
  tabIndex,
  style,
  placeholder,
  readOnly,
  ariaLabel,
  data,
  on,
  has,
}: AreaProps) {
  return (
    <textarea
      ref={areaRef}
      className={className}
      rows={rows}
      tabIndex={tabIndex}
      style={style}
      placeholder={placeholder}
      readOnly={readOnly}
      aria-label={ariaLabel}
      spellCheck={false}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      onKeyDown={on.keyDown}
      onFocus={on.focus}
      onBlur={on.blur}
      onDragEnter={on.dragEnter}
      onContextMenu={has.contextMenu ? on.contextMenu : undefined}
      onClick={has.click ? on.click : undefined}
      onMouseMove={has.mouseMove ? on.mouseMove : undefined}
      onMouseLeave={has.mouseLeave ? on.mouseLeave : undefined}
      onScroll={on.scroll}
      {...data}
    />
  );
}, sameArea);

export function EditorTextArea({
  text,
  placeholder,
  ariaLabel,
  readOnly = false,
  keysTabIndex = 0,
  className = styles.textArea,
  rows,
  style,
  areaRef,
  layer,
  data,
  ...handlers
}: EditorTextAreaProps) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = areaRef ?? own;
  const layerRef = useRef<HTMLDivElement>(null);
  const latest = useRef<Handlers>(handlers);
  latest.current = handlers;
  // Once writable it stays so: each change of `readonly` costs the browser the lines again
  const [isUsed, setIsUsed] = useState(false);

  const on = useMemo<AreaProps['on']>(
    () => ({
      keyDown: e => {
        latest.current.onKeyDown?.(e);
        const { onEscape } = latest.current;
        if (e.defaultPrevented || !onEscape) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onEscape();
          return;
        }
        if (undoIsSheets(e.currentTarget) && isHistoryKey(e)) return;
        e.stopPropagation();
      },
      scroll: e => {
        if (layerRef.current) layerRef.current.scrollTop = e.currentTarget.scrollTop;
        latest.current.onScroll?.(e.currentTarget);
      },
      focus: () => {
        setIsUsed(true);
        latest.current.onFocus?.();
      },
      dragEnter: () => setIsUsed(true),
      blur: () => latest.current.onBlur?.(),
      contextMenu: e => latest.current.onContextMenu?.(e),
      click: e => latest.current.onClick?.(e),
      mouseMove: e => latest.current.onMouseMove?.(e),
      mouseLeave: () => latest.current.onMouseLeave?.(),
    }),
    []
  );
  const has = {
    contextMenu: !!handlers.onContextMenu,
    click: !!handlers.onClick,
    mouseMove: !!handlers.onMouseMove,
    mouseLeave: !!handlers.onMouseLeave,
  };

  // An input method's composition under way: the editor's text when it began. While it lasts the
  // area holds half-typed text the editor hasn't heard of, and nothing writes the area's value: a
  // write would end the composition in Chrome and drop what was composed
  const composing = useRef<{ base: string } | null>(null);
  // A layered area while composing draws its own text, as a plain one does, and its layer steps
  // aside: the layer holds the editor's text, without the half-typed text, and the browser paints
  // the composition's mark in the area, over whatever lies under it (with the area's text
  // transparent, the composed characters would be an empty mark)
  const [composingShown, setComposingShown] = useState(false);
  const textNow = useRef(text);
  textNow.current = text;

  // The text, written only when the area doesn't hold it already (typing never writes it back)
  // The area's text the editor last heard of: its own write, or the last input passed on
  const seen = useRef<string | null>(null);
  useLayoutEffect(() => {
    const a = ref.current;
    if (!a || composing.current) return;
    if (a.value !== text) a.value = text;
    seen.current = text;
  });

  // Each input is the editor's change, taken here and not passed on, when the text isn't the one
  // the editor last heard of (a change event, the browser's as the area loses the focus, usually
  // is). A composition is one change, passed on as it ends: its updates are half-typed text, and
  // each passed on would be an undo step and a commit of its own. When the editor's text changed
  // from elsewhere while it lasted, that text is written instead, once, and the composition, made
  // over a text that is gone, is dropped.
  // A layer added or taken away draws the area anew: its listeners go on the new one
  const layered = layer !== undefined;
  useLayoutEffect(() => {
    const a = ref.current;
    if (!a) return;
    const input = (e: Event) => {
      e.stopPropagation();
      if (composing.current || (e as InputEvent).isComposing) {
        if (layered) setComposingShown(true);
        return;
      }
      const value = a.value;
      if (value === seen.current) return;
      seen.current = value;
      latest.current.onChange(e as unknown as React.ChangeEvent<HTMLTextAreaElement>);
    };
    const start = () => {
      composing.current = { base: textNow.current };
    };
    const end = (e: Event) => {
      const began = composing.current;
      composing.current = null;
      setComposingShown(false);
      if (began && textNow.current !== began.base) {
        a.value = textNow.current;
        seen.current = textNow.current;
        return;
      }
      input(e);
    };
    a.addEventListener('input', input);
    a.addEventListener('change', input);
    a.addEventListener('compositionstart', start);
    a.addEventListener('compositionend', end);
    return () => {
      a.removeEventListener('input', input);
      a.removeEventListener('change', input);
      a.removeEventListener('compositionstart', start);
      a.removeEventListener('compositionend', end);
    };
  }, [ref, layered]);

  // The layer follows the area's scrolling, and its size (a drag of the node's corner)
  useLayoutEffect(() => {
    const a = ref.current;
    const l = layerRef.current;
    if (!a || !l) return;
    l.scrollTop = a.scrollTop;
  });

  const area = (
    <Area
      areaRef={ref}
      className={cc([className, layer !== undefined && styles.overLayer])}
      rows={rows}
      tabIndex={keysTabIndex}
      style={style}
      placeholder={placeholder}
      readOnly={readOnly || (!isUsed && hasManyLines(text))}
      ariaLabel={ariaLabel}
      data={data}
      on={on}
      has={has}
    />
  );
  if (layer === undefined) return area;
  return (
    <div
      className={cc([styles.layered, composingShown && styles.composing])}
      style={style?.height !== undefined ? { height: style.height } : undefined}
      data-bm-composing={composingShown ? '' : undefined}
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
