/**
 * A list typed as lines, one item each (the List input's field, and a list's default or test value
 * on a Chain input): a text area, with the same lines again under it, invisible but for the mark on
 * the line refused, so the mark sits under its line and scrolls with it.
 *
 * Given a `height` (the List input's, from its node's corner), the field is that tall, edge to edge
 * in the node with a line above it, and scrolls past it under the app's scrollbar; without one it
 * grows with its lines up to `maxRows`, framed, with its own grip.
 */
import { useDeferredValue, useLayoutEffect, useMemo, useRef } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { FlexyScrollbar, type FlexyScrollbarHandle } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { listFieldRows, splitLines } from '@shared/tools/bitsmixer/edit/node-sizes';
import { defaultEnter, joinLineEnds, splitLineEnds } from '@shared/tools/bitsmixer/line-ends';
import { EditorTextArea } from '@/bitsmixer/features/input-editor/text-area';
import { useLineEndsEdit } from '@/bitsmixer/features/input-editor/use-line-ends-edit';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';

export interface ListLinesFieldProps {
  value: string;
  /** The line refused, from 1, marked under it */
  badLine: number | null;
  label: string;
  onChange: (text: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  /** The most lines shown before it scrolls */
  maxRows?: number;
  /** The field's height in px, set by its node: it fills the node's width and scrolls past it */
  height?: number;
  /** A line under the field too (a row other than the strip comes under it) */
  lineUnder?: boolean;
  /** Shown, selected and copied, never changed */
  readOnly?: boolean;
  data?: Record<`data-${string}`, string>;
}

export function ListLinesField({
  value: latest,
  badLine,
  label,
  onChange,
  onFocus,
  onBlur,
  maxRows = 12,
  height,
  lineUnder = false,
  readOnly = false,
  data,
}: ListLinesFieldProps) {
  const { t } = useTranslation();
  const marksRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const barRef = useRef<FlexyScrollbarHandle>(null);
  // Typed in the sidebar with this one on screen too: the key is drawn there first
  const deferred = useDeferredValue(latest);
  const value = readOnly ? deferred : latest;
  const { text, ends } = useMemo(() => splitLineEnds(value), [value]);
  const editEnds = useLineEndsEdit(textRef, text, ends);
  const lines = useMemo(() => splitLines(value), [value]);
  const marks = useMemo(
    () =>
      badLine !== null &&
      lines.map((line, i) => (
        <div
          key={i}
          className={i + 1 === badLine ? styles.listFieldBad : undefined}
          data-bm-list-bad-line={i + 1 === badLine ? i + 1 : undefined}
        >
          {line || ' '}
        </div>
      )),
    [lines, badLine]
  );
  const sized = height !== undefined;
  // A text's lines change its scroll height with nothing resized: the bar measures again, and the
  // marks keep the area's scroll (a shorter text pulls it back)
  useLayoutEffect(() => {
    barRef.current?.refresh();
    if (marksRef.current && textRef.current) marksRef.current.scrollTop = textRef.current.scrollTop;
  }, [value, height, badLine]);
  return (
    <div
      className={cc([
        styles.listField,
        sized && styles.listFieldSized,
        sized && lineUnder && styles.listFieldLineUnder,
      ])}
      style={sized ? { height } : undefined}
    >
      {/* The lines again under the field, the refused one marked: the textarea draws the
          text, this only its mark (the same font and wrapping), scrolled with it */}
      <div ref={marksRef} className={styles.listFieldMarks} aria-hidden>
        {marks}
      </div>
      <EditorTextArea
        areaRef={textRef}
        className={cc([styles.listFieldText, readOnly && styles.listFieldReadOnly])}
        readOnly={readOnly}
        text={text}
        rows={sized ? undefined : listFieldRows(lines.length, maxRows)}
        placeholder={readOnly ? undefined : t('tools.bitsmixer.nodes.listInput.placeholder')}
        ariaLabel={label}
        onFocus={onFocus}
        onBlur={onBlur}
        onChange={e => {
          const enter = defaultEnter(ends);
          onChange(joinLineEnds(e.target.value, editEnds(text, ends, e, enter), enter));
        }}
        onScroll={area => {
          if (marksRef.current) marksRef.current.scrollTop = area.scrollTop;
        }}
        data={data}
      />
      {sized && (
        <FlexyScrollbar
          ref={barRef}
          contentRef={textRef}
          orientation="vertical"
          size={6}
          visibleOnHover={false}
          backgroundColor="transparent"
        />
      )}
    </div>
  );
}
