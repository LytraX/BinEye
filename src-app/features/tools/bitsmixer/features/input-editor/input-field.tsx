/**
 * The Input node's field (UI.md, "The Input node's editor"), after Words' number input
 * (`CompactNumberInput`):
 * - **View:** the bytes sit in the node with no box around them.
 * - **Hover:** the number input's edit frame and tint. **Editing:** its dark ground and amber
 *   frame; a click edits in place, the caret where it was clicked.
 * - **On the bottom edge, in the middle:** the number input's chip pill (the edge,
 *   `ui/controls/edge-frame`): the size, HEX and TEXT (the chosen one lit), and in Text mode the
 *   encoding and the line ends (once the text has one), each a menu. Insert mode shows in the
 *   caret (a bar, not a box) and the line under it.
 * - **On the bottom-right corner:** copy, as the number input has it.
 *
 * Unlike a number, data is many lines: the field grows with the value up to the node's height,
 * then scrolls; a click doesn't select everything (it puts the caret there); Escape leaves.
 */
import React, { memo, useCallback, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { TbClipboard as ClipboardIcon } from 'react-icons/tb';
import { encodingOrDefault } from '@shared/tools/bitsmixer/encodings/encodings';
import { useClipboardRefusal } from '@ui/clipboard';
import { CopyIndicator, useCopyText } from '@ui/copy-feedback';
import {
  EdgeChip,
  EdgeCorner,
  EdgeFrame,
  EdgePill,
  EdgeStrip,
  EdgeValue,
  edgeClasses,
} from '@ui/controls/edge-frame/edge-frame';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useSourceReason } from '@/bitsmixer/features/nodes/status/source-status';
import { formatSize } from '@/bitsmixer/utils/format';
import type { EditState } from './hex-edit-model';
import { HexEditor } from './hex-editor';
import { exactText, lookOf, type InputLook, type InputMode } from './input-value';
import { LineEndsChip } from './line-ends-chip';
import { defaultEnter, lineEndsKind, splitLineEnds, joinLineEnds, type LineEnd } from './line-ends';
import { hexCopyText } from './paste';
import { EncodingChip } from './encoding-chip';
import { TextEditor } from './text-editor';
import { MEMORY_EDIT_MAX, useInputBytes } from './use-input-bytes';
import styles from './input-editor.module.scss';

export interface InputFieldProps {
  nodeId: string;
  sourceId: string;
  /** The field's width and greatest height, in CSS px */
  width: number;
  maxHeight: number;
}

/** The copy button takes values up to this (a larger one: select a range and copy it) */
const COPY_MAX = MEMORY_EDIT_MAX;

function InputFieldComponent({ nodeId, sourceId, width, maxHeight }: InputFieldProps) {
  const { t } = useTranslation();
  const ref = useSourceStore(s => s.sources[sourceId]?.ref);
  const look = lookOf(ref);
  const value = useInputBytes(nodeId, sourceId, look);
  // Why there's no value, in the source's own words
  const reason = useSourceReason(value.state === 'none' ? sourceId : null);
  const [editing, setEditing] = useState(false);
  const [insert, setInsert] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  // A note about the text (bad bytes: a note; characters the encoding can't hold: an error)
  const [problem, setProblem] = useState<{ text: string; error: boolean } | null>(null);
  const copyText = useCopyText();
  const refused = useClipboardRefusal(s => s.text);
  const rootRef = useRef<HTMLDivElement>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const length = value.bytes?.length ?? 0;
  const encoding = encodingOrDefault(look.encoding);
  // Text needs the bytes in memory: a value read in windows is edited in Hex
  const textOff = value.windowed;
  const mode: InputMode = textOff ? 'hex' : look.mode;

  // The text's line ends (Text mode reports them), and the kind Enter types
  const [lineEnds, setLineEnds] = useState<{
    ends: readonly LineEnd[];
    isConvertible: () => boolean;
  }>({ ends: [], isConvertible: () => true });
  const onLineEnds = useCallback(
    (ends: readonly LineEnd[], isConvertible: () => boolean) =>
      setLineEnds({ ends, isConvertible }),
    []
  );
  const endsKind = lineEndsKind(lineEnds.ends);
  const enter = look.enter ?? defaultEnter(lineEnds.ends);
  // A look with Enter written only when it isn't the text's own (the default)
  const withEnter = (l: InputLook, end: LineEnd | undefined): InputLook => {
    const { enter: _enter, ...rest } = l;
    void _enter;
    return end && end !== defaultEnter(lineEnds.ends) ? { ...rest, enter: end } : rest;
  };
  // Every line end rewritten, one step of the sheet's undo; Enter then types the new kind
  const convert = (to: LineEnd) => {
    const b = value.bytes?.toBytes();
    if (!b) return;
    const exact = exactText(b, encoding.id);
    if (exact === null) return;
    const { text, ends } = splitLineEnds(exact);
    const r = encoding.encode(
      joinLineEnds(
        text,
        ends.map(() => to)
      )
    );
    if (!r.ok) return;
    setProblem(null);
    value.replaceAll(r.bytes, withEnter(look, undefined), 'convertLineEnds');
  };

  // After Escape the field holds the focus, in view; its typing area leaves the tab order until
  // the focus moves on, so Tab goes to the next control rather than back into editing
  const [escaped, setEscaped] = useState(false);
  const leave = useCallback(() => {
    setEditing(false);
    setEscaped(true);
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  const showHint = useCallback((text: string | null) => {
    setHint(text);
    if (hintTimer.current) clearTimeout(hintTimer.current);
    if (text) hintTimer.current = setTimeout(() => setHint(null), 5000);
  }, []);

  const onCaret = useCallback((s: EditState) => setInsert(s.insert), []);

  const setMode = (m: InputMode) => {
    if (m === mode) return;
    setProblem(null);
    value.setLook({ ...look, mode: m });
  };

  const copy = (control: HTMLElement) => {
    const b = value.bytes;
    if (!b || b.length > COPY_MAX || refused) return;
    const bytes = b.toBytes();
    if (!bytes) return;
    const text = mode === 'hex' ? hexCopyText(bytes) : encoding.decode(bytes).text;
    copyText(control, text);
  };

  const placeholder =
    mode === 'hex'
      ? t('tools.bitsmixer.nodes.input.emptyHex')
      : t('tools.bitsmixer.nodes.input.emptyText');
  // Insert mode, while typing in hex: the caret is a bar, and this line says so quietly
  const insertLine =
    editing && insert && mode === 'hex' ? t('tools.bitsmixer.nodes.input.insertOn') : null;
  // Not in the document: said until the first edit gives it a value
  const absentLine = value.state === 'absent' ? t('tools.bitsmixer.nodes.input.absent') : null;
  const line = value.failure ?? absentLine ?? problem?.text ?? hint ?? insertLine;

  let body: React.ReactNode;
  if (value.state === 'loading' || (value.state === 'ready' && !value.bytes)) {
    body = <div className={styles.quiet}>{t('tools.bitsmixer.nodes.input.loading')}</div>;
  } else if (value.state === 'none') {
    // The source's reason, on the node: never "no value" alone
    body = (
      <div className={styles.quiet} data-bm-input-reason>
        {reason ?? t('tools.bitsmixer.nodes.input.noValueState', { state: 'none' })}
      </div>
    );
  } else if (mode === 'hex') {
    body = (
      <HexEditor
        value={value}
        encoding={look.encoding}
        width={width - 2}
        maxHeight={maxHeight}
        placeholder={placeholder}
        editing={editing}
        onEditing={setEditing}
        onLeave={leave}
        onHint={showHint}
        onCaret={onCaret}
        keysTabIndex={escaped ? -1 : 0}
      />
    );
  } else {
    body = (
      <TextEditor
        value={value}
        encoding={look.encoding}
        width={width - 2}
        maxHeight={maxHeight}
        placeholder={placeholder}
        editing={editing}
        onEditing={setEditing}
        onLeave={leave}
        onProblem={setProblem}
        keysTabIndex={escaped ? -1 : 0}
        enter={enter}
        onLineEnds={onLineEnds}
      />
    );
  }

  const stop = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <div
      ref={rootRef}
      className={cc([styles.field, edgeClasses.cornerOnFocus])}
      tabIndex={-1}
      onFocus={e => {
        if (e.target !== e.currentTarget) setEscaped(false);
      }}
      onMouseDown={() => setEscaped(false)}
      data-bm-input-field={nodeId}
      data-bm-input-state={editing ? 'editing' : 'view'}
    >
      <div className={cc([edgeClasses.host, edgeClasses.cornerOnHover])}>
        <EdgeFrame className={styles.frame} editing={editing} hoverable error={problem?.error}>
          {body}
        </EdgeFrame>
        <EdgeStrip editing={editing} onMouseDown={stop}>
          <EdgePill
            corner={
              <EdgeCorner
                as="button"
                className={styles.copy}
                aria-label={t('tools.bitsmixer.nodes.input.copy')}
                disabled={!value.bytes || length > COPY_MAX}
                aria-disabled={refused || undefined}
                aria-description={refused ? t('ui.clipboard.refused') : undefined}
                onMouseDown={stop}
                onClick={event => copy(event.currentTarget)}
              >
                <CopyIndicator>
                  <ClipboardIcon />
                </CopyIndicator>
                <HoverHint
                  hint={() =>
                    refused
                      ? t('ui.clipboard.refused')
                      : length > COPY_MAX
                        ? t('tools.bitsmixer.nodes.input.copyTooLarge')
                        : mode === 'hex'
                          ? t('tools.bitsmixer.nodes.input.copyHex')
                          : t('tools.bitsmixer.nodes.input.copyText', { encoding: encoding.name })
                  }
                />
              </EdgeCorner>
            }
          >
            <EdgeValue verbatim data-bm-input-size>
              {formatSize(length)}
            </EdgeValue>
            <EdgeChip
              active={mode === 'hex'}
              aria-pressed={mode === 'hex'}
              data-bm-input-mode="hex"
              onClick={() => setMode('hex')}
            >
              {t('tools.bitsmixer.nodes.input.hex')}
            </EdgeChip>
            <EdgeChip
              active={mode === 'text'}
              aria-pressed={mode === 'text'}
              unavailable={textOff}
              data-bm-input-mode="text"
              onClick={() => setMode('text')}
            >
              {t('tools.bitsmixer.nodes.input.text')}
              {textOff && (
                <HoverHint
                  hint={() =>
                    t('tools.bitsmixer.nodes.input.textTooLarge', {
                      max: formatSize(MEMORY_EDIT_MAX),
                    })
                  }
                />
              )}
            </EdgeChip>
            {mode === 'text' && (
              <EncodingChip
                encoding={encoding.id}
                onPick={id => {
                  setProblem(null);
                  value.setLook({ ...look, mode, encoding: id });
                }}
              />
            )}
            {mode === 'text' && (endsKind !== 'none' || look.enter) && (
              <LineEndsChip
                kind={endsKind}
                enter={enter}
                isConvertible={lineEnds.isConvertible}
                encodingName={encoding.name}
                onEnter={end => {
                  // A pick that leaves the stored Enter as it is writes nothing (no undo step)
                  const next = withEnter({ ...look, mode }, end);
                  if (next.enter !== look.enter) value.setLook(next);
                }}
                onConvert={convert}
              />
            )}
          </EdgePill>
        </EdgeStrip>
      </div>
      {line && (
        <div
          className={cc([
            styles.line,
            (value.failure || problem?.error || absentLine) && styles.lineProblem,
          ])}
          data-bm-input-line
          data-bm-input-absent={absentLine ? '' : undefined}
        >
          {line}
        </div>
      )}
    </div>
  );
}

export const InputField = memo(InputFieldComponent);
