/**
 * The Input node's field (UI.md, "The Input node's editor"): a view you type into.
 * - **The bar on top:** the monitors' bar (`monitorBar`), the same height and parts. The value's
 *   facts on the left: its size, then "from <file>" for a loaded file (the first to give way when
 *   the node is narrow). The tools on the right, the views' order: what the text is read as (the
 *   encoding, then the line ends, Text mode only), then Hex | Text, then the actions (Load file…,
 *   Clear while there's something to clear, Copy last as every view has it).
 * - **The face:** the bytes or the text as the Hex view and the Text view draw them, on the views'
 *   ground; a click edits in place, the caret where it was clicked, a quiet amber frame while
 *   editing. Insert mode shows in the caret (a bar, not a box) and the line under it.
 *
 * Unlike a view, the face grows with the value up to the node's height, then scrolls, until the
 * node is given a height of its own; Escape leaves the editing. In the sidebar (`height`) the field
 * fills its tab. Meanwhile the node's (`editedIn`) shows the value and lets it be copied, its bar with
 * *Edit here* in place of the tools that change it.
 */
import React, { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuEllipsis, LuEraser, LuFolderOpen } from 'react-icons/lu';
import { encodingOrDefault, type EncodingId } from '@shared/tools/bitsmixer/encodings/encodings';
import { useClipboardRefusal } from '@ui/clipboard';
import { CopyIndicator, useCopyText } from '@ui/copy-feedback';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { ownerWindowOf } from '@ui/owner-window';
import { ContextMenu } from '@ui/menu';
import { Segmented } from '@ui/controls/segmented/segmented';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useEncodingState } from '@/bitsmixer/features/encoding-picker/use-encoding-ready';
import { SourceStatus } from '@/bitsmixer/features/nodes/status/source-status';
import { useSourceReason } from '@/bitsmixer/features/nodes/status/use-source-reason';
import { MonitorSizeChip } from '@/bitsmixer/features/nodes/monitor-size-chip';
import { HEX_COLORS, hexCharWidth } from '@/bitsmixer/features/hex/hex-render';
import { useSteadyText } from '@/bitsmixer/utils/use-steady-text';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import { formatSize } from '@shared/utils/format-size';
import type { EditState } from './hex-edit-model';
import { HexEditor, type HexEditorHandle } from './hex-editor';
import { lookOf, type InputLook, type InputMode } from '@shared/tools/bitsmixer/input-look';
import { exactText } from '@shared/tools/bitsmixer/edit/input-value';
import { LineEndsChip } from './line-ends-chip';
import {
  defaultEnter,
  lineEndsKind,
  splitLineEnds,
  joinLineEnds,
  type LineEnd,
  type LineEndsKind,
} from '@shared/tools/bitsmixer/line-ends';
import { hexCopyText } from '@shared/tools/bitsmixer/hex-paste';
import {
  FIELD_BAR_HEIGHT,
  FIELD_LEAST,
  hexFieldLayout,
} from '@shared/tools/bitsmixer/input-field-layout';
import { EditedElsewhere, useEditHere } from './edited-elsewhere';
import { askEditorFocus, useEditorFocus, type EditorPlace } from './editor-place';
import { EncodingChip } from './encoding-chip';
import { TextEditor } from './text-editor';
import { unheldBytes, useUnheldText } from './unheld-text';
import { MEMORY_EDIT_MAX, useInputBytes } from './use-input-bytes';
import styles from './input-editor.module.scss';

export interface InputFieldProps {
  nodeId: string;
  sourceId: string;
  /** The field's width and its face's greatest height, in CSS px */
  width: number;
  maxHeight?: number;
  /** The face is `maxHeight` high, whatever the value */
  fill?: boolean;
  /** The whole field's height, in place of `maxHeight`: its face takes what the rest leaves */
  height?: number;
  /** Where the field is */
  place?: EditorPlace | 'node';
  /** The value is edited there, and only shown here */
  editedIn?: EditorPlace;
  onEditHere?: () => void;
  /** Said under the field: why a file couldn't be loaded */
  notice?: string | null;
  /** A loaded file's name ("from <name>" in the bar), or null */
  from?: string | null;
  /** The value is a loaded file (Clear is offered even when it's empty) */
  loaded?: boolean;
  onLoad?: () => void;
  onClear?: () => void;
}

const SIZE_DATA = { 'data-bm-input-size': true };
const MODE_DATA = {
  hex: { 'data-bm-input-mode': 'hex' },
  text: { 'data-bm-input-mode': 'text' },
} as const;

/** The copy button takes values up to this (a larger one: select a range and copy it) */
const COPY_MAX = MEMORY_EDIT_MAX;

/** How a node's field last looked in Text mode, for when it's made anew and its value read again */
interface LastText {
  width: number;
  maxHeight: number;
  /** The whole field's */
  height: number;
  ends: LineEndsKind;
  enter: LineEnd;
}

/** By the source's reference: another value has another one, and so does another document's source */
const lastTexts = new WeakMap<SourceDoc, LastText>();

function InputFieldComponent({
  nodeId,
  sourceId,
  width,
  height,
  maxHeight = 0,
  fill = height !== undefined,
  place = 'node',
  editedIn,
  onEditHere,
  notice = null,
  from = null,
  loaded = false,
  onLoad,
  onClear,
}: InputFieldProps) {
  const { t } = useTranslation();
  const ref = useSourceStore(s => s.sources[sourceId]?.ref);
  const sourceSize = useSourceStore(s => s.sources[sourceId]?.size ?? 0);
  const look = lookOf(ref);
  const rootRef = useRef<HTMLDivElement>(null);
  const hexRef = useRef<HexEditorHandle>(null);
  const value = useInputBytes(nodeId, sourceId, look, rootRef);
  const readOnly = editedIn !== undefined;
  const editHere = useEditHere(onEditHere);
  // Why there's no value, in the source's own words
  const reason = useSourceReason(value.state === 'none' ? sourceId : null);
  const [editing, setEditing] = useState(false);
  const [insert, setInsert] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  // A note about the text (bad bytes: a note; characters the encoding can't hold: an error)
  const [problem, setProblem] = useState<{ text: string; error: boolean } | null>(null);
  const copyText = useCopyText();
  const refused = useClipboardRefusal(s => s.text);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const encoding = encodingOrDefault(look.encoding);
  const encodingState = useEncodingState(encoding);
  const isUnreadable = encodingState === 'failed';
  // Text needs the bytes in memory: a value read in windows is edited in Hex
  const textOff = value.windowed || isUnreadable;
  const mode: InputMode = textOff ? 'hex' : look.mode;

  const reading =
    value.state === 'loading' ||
    (value.state === 'ready' && (!value.bytes || encodingState === 'loading'));
  const readingText = useSteadyText(
    reading ? t('tools.bitsmixer.nodes.input.loading') : '',
    reading,
    sourceId,
    ref
  );
  const length = value.bytes?.length ?? (reading ? sourceSize : 0);
  const isBriefRead = reading && readingText === '';
  const lastText = ref && lastTexts.get(ref);

  // The text's line ends (null until Text mode reports them), and the kind Enter types
  const [lineEnds, setLineEnds] = useState<{
    ends: readonly LineEnd[];
    isConvertible: () => boolean;
  } | null>(null);
  const onLineEnds = useCallback(
    (ends: readonly LineEnd[], isConvertible: () => boolean) =>
      setLineEnds({ ends, isConvertible }),
    []
  );
  const endsKind = lineEnds ? lineEndsKind(lineEnds.ends) : (lastText?.ends ?? 'none');
  const textEnter = lineEnds ? defaultEnter(lineEnds.ends) : (lastText?.enter ?? defaultEnter([]));
  const enter = look.enter ?? textEnter;
  // A text its encoding can't hold: what is shown, and what another encoding is for
  const unheld = useUnheldText(sourceId, encoding.id, () => value.bytes?.toBytes());
  const setEncoding = (id: EncodingId) => {
    const next: InputLook = { ...look, mode, encoding: id };
    const bytes = unheld && unheldBytes(unheld, id);
    if (bytes) value.replaceAll(bytes, next, 'setMonitorEncoding');
    else value.setLook(next);
  };
  // A look with Enter written only when it isn't the text's own (the default)
  const withEnter = (l: InputLook, end: LineEnd | undefined): InputLook => {
    const { enter: _enter, ...rest } = l;
    void _enter;
    return end && end !== textEnter ? { ...rest, enter: end } : rest;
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

  // What was typed here is there for the editor that takes over
  const { flush } = value;
  useLayoutEffect(() => {
    if (readOnly) flush();
  }, [readOnly, flush]);
  let textOffHint: string | undefined;
  if (value.windowed)
    textOffHint = t('tools.bitsmixer.nodes.input.textTooLarge', {
      max: formatSize(MEMORY_EDIT_MAX),
    });
  else if (isUnreadable)
    textOffHint = t('tools.bitsmixer.sources.unsupported.text', { encoding: encoding.name });
  useEditorFocus(
    nodeId,
    place,
    () => {
      if (readOnly || reading) return null;
      const root = rootRef.current;
      // A text with its bad bytes marked is typed over once it has the focus
      const marked = root?.querySelector('[data-seg]');
      return marked ? root : root?.querySelector('textarea');
    },
    () => hexRef.current?.caretToEnd()
  );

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
    if (mode === 'hex') copyText(control, hexCopyText(bytes));
    else
      copyText(
        control,
        unheld ? joinLineEnds(unheld.text, unheld.ends) : encoding.decode(bytes).text
      );
  };

  const placeholder = readOnly
    ? ''
    : mode === 'hex'
      ? t('tools.bitsmixer.nodes.input.emptyHex')
      : t('tools.bitsmixer.nodes.input.emptyText');
  // Insert mode, while typing in hex: the caret is a bar, and this line says so quietly
  const insertLine =
    editing && !readOnly && insert && mode === 'hex'
      ? t('tools.bitsmixer.nodes.input.insertOn')
      : null;
  // Not in the document: said until the first edit gives it a value
  const absentLine = value.state === 'absent' ? t('tools.bitsmixer.nodes.input.absent') : null;
  const line = value.failure ?? notice ?? absentLine ?? problem?.text ?? hint ?? insertLine;

  const lineRef = useRef<HTMLDivElement>(null);
  const [lineHeight, setLineHeight] = useState(0);
  useLayoutEffect(() => {
    if (height !== undefined) setLineHeight(lineRef.current?.offsetHeight ?? 0);
  }, [height, width, line]);
  const faceHeight =
    height === undefined
      ? maxHeight
      : Math.max(FIELD_LEAST, height - FIELD_BAR_HEIGHT - lineHeight);

  // While the value is read, a node's field is as high as it will be with it
  let readingHeight: number | undefined;
  if (reading && height === undefined) {
    if (mode === 'hex')
      readingHeight =
        FIELD_BAR_HEIGHT +
        (fill ? maxHeight : hexFieldLayout(length, width, maxHeight, hexCharWidth()).height);
    else if (lastText?.width === width && lastText.maxHeight === maxHeight)
      readingHeight = lastText.height;
  }
  useLayoutEffect(() => {
    const field = rootRef.current;
    if (!field || !ref || reading || mode !== 'text' || height !== undefined) return;
    const { offsetHeight } = field;
    lastTexts.set(ref, {
      width,
      maxHeight,
      height: offsetHeight,
      ends: endsKind,
      enter: textEnter,
    });
  }, [ref, reading, mode, height, width, maxHeight, fill, endsKind, textEnter, line]);

  let body: React.ReactNode;
  if (reading) {
    // Empty until it lasts, and a row high
    body = <div className={styles.quiet}>{readingText || '\u00a0'}</div>;
  } else if (value.state === 'failed') {
    // Why the value couldn't be shown, and a way to wait and read again
    body = (
      <div className={cc([styles.quiet, styles.readFailed])} data-bm-input-read-failed>
        <span>{value.readFailure}</span>
        <button type="button" className={styles.retry} onClick={() => value.retry()}>
          {t('tools.bitsmixer.nodes.input.retry')}
        </button>
      </div>
    );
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
        ref={hexRef}
        value={value}
        encoding={look.encoding}
        width={width}
        maxHeight={faceHeight}
        fill={fill}
        narrowest={height === undefined ? 8 : 4}
        readOnly={readOnly}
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
        sourceId={sourceId}
        value={value}
        encoding={look.encoding}
        width={width}
        maxHeight={faceHeight}
        fill={fill}
        readOnly={readOnly}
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
  const clearable = loaded || length > 0;

  // A bar short of room (the node at its least width, a long encoding name, Mixed): Load file… and
  // Clear go into a ⋯ menu and the encoding's name may shorten. Kept as the width the whole bar
  // needed less the size's chip, so it opens again once there's that much room beside the chip as
  // it is then; what the bar holds measured afresh. The size isn't among what it holds: it changes
  // at every key, and its chip's width is added as it is, so a key sets no state of the bar's
  const barRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [needs, setNeeds] = useState<number | null>(null);
  const needsNow = useRef(needs);
  needsNow.current = needs;
  const [moreOpen, setMoreOpen] = useState(false);
  const compact = needs !== null;
  const holds = [mode, encoding.id, endsKind, look.enter, clearable, readOnly].join();
  useLayoutEffect(() => setNeeds(null), [holds]);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const size = bar.querySelector<HTMLElement>('[data-bm-input-size]');
    const fit = () => {
      const chip = size?.offsetWidth ?? 0;
      const n = needsNow.current;
      const next =
        n === null
          ? bar.scrollWidth > bar.clientWidth
            ? bar.scrollWidth - chip
            : null
          : bar.clientWidth >= n + chip
            ? null
            : n;
      if (next !== n) setNeeds(next);
    };
    fit();
    const win = ownerWindowOf(bar);
    if (typeof win.ResizeObserver === 'undefined') return;
    const watch = new win.ResizeObserver(fit);
    watch.observe(bar);
    if (size) watch.observe(size);
    return () => watch.disconnect();
  }, [holds, compact]);
  const load = (
    <button
      type="button"
      className={nodeStyles.monitorIcon}
      aria-label={t('tools.bitsmixer.nodes.input.load')}
      data-bm-input-load
      onClick={onLoad}
    >
      <LuFolderOpen />
      <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.input.load')} />
    </button>
  );

  const copyHint = () =>
    refused
      ? t('ui.clipboard.refused')
      : length > COPY_MAX
        ? t('tools.bitsmixer.nodes.input.copyTooLarge')
        : mode === 'hex'
          ? t('tools.bitsmixer.nodes.input.copyHex')
          : t('tools.bitsmixer.nodes.input.copyText', { encoding: encoding.name });
  return (
    <div
      data-node-control
      ref={rootRef}
      className={styles.field}
      style={{ minHeight: readingHeight }}
      tabIndex={-1}
      onFocus={e => {
        if (e.target !== e.currentTarget) setEscaped(false);
      }}
      onMouseDown={() => setEscaped(false)}
      data-bm-input-field={nodeId}
      data-bm-input-state={readOnly ? 'elsewhere' : editing ? 'editing' : 'view'}
    >
      <div
        ref={barRef}
        className={cc([nodeStyles.monitorBar, styles.bar, compact && styles.barCompact])}
        style={{ height: FIELD_BAR_HEIGHT }}
        onMouseDown={stop}
        data-bm-input-bar={compact ? 'compact' : 'full'}
      >
        <MonitorSizeChip data={SIZE_DATA}>{formatSize(length)}</MonitorSizeChip>
        {from && (
          // A quiet mark that opens the source's popover: where the file was, Copy path, Show in
          // folder; the first to give way when the bar is short of room
          <span
            className={cc([nodeStyles.monitorAt, styles.from])}
            data-bm-input-from
            data-bar-info
          >
            <SourceStatus sourceId={sourceId} variant="mode">
              {t('tools.bitsmixer.nodes.input.loaded', { name: from })}
            </SourceStatus>
          </span>
        )}
        <span className={nodeStyles.monitorTools} data-monitor-tools>
          {editedIn && <EditedElsewhere place={editedIn} onEditHere={editHere.onPress} />}
          {!readOnly && mode === 'text' && (
            <span className={nodeStyles.monitorEncoding}>
              <EncodingChip encoding={encoding.id} onPick={setEncoding} />
            </span>
          )}
          {!readOnly && mode === 'text' && (endsKind !== 'none' || look.enter) && (
            <LineEndsChip
              kind={endsKind}
              enter={enter}
              isConvertible={() => lineEnds?.isConvertible() ?? true}
              encodingName={encoding.name}
              onEnter={end => {
                // A pick that leaves the stored Enter as it is writes nothing (no undo step)
                const next = withEnter({ ...look, mode }, end);
                if (next.enter !== look.enter) value.setLook(next);
              }}
              onConvert={convert}
            />
          )}
          {!readOnly && (
            <span
              className={nodeStyles.entropyMode}
              data-node-control
              // What is typed or pasted next is meant for here. A press by a key is no click of any
              // count, and keeps the focus on the button
              onClick={e => {
                if (e.detail && value.state === 'ready') askEditorFocus(nodeId, place);
              }}
            >
              <Segmented<InputMode>
                options={[
                  {
                    value: 'hex',
                    label: t('tools.bitsmixer.nodes.input.hex'),
                    data: MODE_DATA.hex,
                  },
                  {
                    value: 'text',
                    label: t('tools.bitsmixer.nodes.input.text'),
                    data: MODE_DATA.text,
                    off: textOff,
                    hint: textOffHint,
                  },
                ]}
                value={mode}
                label={t('tools.bitsmixer.nodes.input.modeLabel')}
                onChange={setMode}
              />
            </span>
          )}
          {readOnly ? null : compact ? (
            <>
              <button
                ref={moreRef}
                type="button"
                className={nodeStyles.monitorIcon}
                aria-label={t('tools.bitsmixer.nodes.input.more')}
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                data-bm-input-more
                onClick={() => setMoreOpen(o => !o)}
              >
                <LuEllipsis aria-hidden />
              </button>
              {moreOpen && moreRef.current && (
                <ContextMenu
                  open
                  anchorEl={moreRef.current}
                  triggerEl={moreRef.current}
                  placement="bottom-end"
                  onClose={() => setMoreOpen(false)}
                >
                  <ContextMenu.Item
                    label={t('tools.bitsmixer.nodes.input.load')}
                    symbol={<LuFolderOpen />}
                    onAction={() => {
                      setMoreOpen(false);
                      onLoad?.();
                    }}
                  />
                  {clearable && (
                    <ContextMenu.Item
                      label={t('tools.bitsmixer.nodes.input.clear')}
                      symbol={<LuEraser />}
                      onAction={() => {
                        setMoreOpen(false);
                        onClear?.();
                      }}
                    />
                  )}
                </ContextMenu>
              )}
            </>
          ) : (
            <>
              {load}
              {clearable && (
                <button
                  type="button"
                  className={nodeStyles.monitorIcon}
                  aria-label={t('tools.bitsmixer.nodes.input.clear')}
                  data-bm-input-clear
                  onClick={onClear}
                >
                  <LuEraser />
                  <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.input.clear')} />
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className={nodeStyles.monitorIcon}
            aria-label={t('tools.bitsmixer.nodes.input.copy')}
            data-bm-input-copy
            disabled={(!value.bytes && !isBriefRead) || length === 0 || length > COPY_MAX}
            aria-disabled={refused || undefined}
            aria-description={refused ? t('ui.clipboard.refused') : undefined}
            onClick={event => copy(event.currentTarget)}
          >
            <CopyIndicator>
              <LuCopy />
            </CopyIndicator>
            <HoverHint
              kind="both"
              stateHint={() => (refused || length > COPY_MAX ? copyHint() : null)}
              hint={copyHint}
            />
          </button>
        </span>
        {!readOnly && editHere.cover}
      </div>
      <div
        className={cc([
          styles.face,
          readOnly ? styles.faceReadOnly : editing && styles.faceEditing,
          problem?.error && styles.faceError,
        ])}
        style={{ backgroundColor: HEX_COLORS.view, ...(fill ? { height: faceHeight } : {}) }}
        data-bm-input-face={problem?.error ? 'error' : ''}
      >
        {body}
      </div>
      {line && (
        <div
          ref={lineRef}
          className={cc([
            styles.line,
            styles.fieldLine,
            (value.failure || notice || problem?.error || absentLine) && styles.lineProblem,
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
