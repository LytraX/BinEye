/**
 * The Input node's field (UI.md, "The Input node's editor"; task 114), after Words' number input
 * (`CompactNumberInput`):
 * - **View:** the bytes sit in the node with no box around them.
 * - **Hover:** the number input's edit frame and tint. **Editing:** its dark ground and amber
 *   frame; a click edits in place, the caret where it was clicked.
 * - **On the bottom edge, in the middle:** the size chip, and the Hex | Text switch (the
 *   segmented control), with the encoding in Text mode and INS while insert is on.
 * - **On the bottom-right corner:** copy, as the number input has it.
 *
 * Unlike a number, data is many lines: the field grows with the value up to the node's height,
 * then scrolls; a click doesn't select everything (it puts the caret there); Escape leaves.
 */
import React, { memo, useCallback, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { TbClipboard as ClipboardIcon } from 'react-icons/tb';
import Menu from '@mui/joy/Menu';
import MenuItem from '@mui/joy/MenuItem';
import { ENCODINGS, encodingOrDefault } from '@shared/bitsmixer/encodings/encodings';
import { clipboardManager } from '@shared/services/clipboard-manager';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { Segmented } from '@ui/controls/segmented/segmented';
import { useSourceStore } from '../store/source-store';
import { formatSize } from '../ui/format';
import type { EditState } from './hex-edit-model';
import { HexEditor } from './hex-editor';
import { lookOf, type InputMode } from './input-value';
import { hexCopyText } from './paste';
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
  const [editing, setEditing] = useState(false);
  const [insert, setInsert] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  // A note about the text (bad bytes: a note; characters the encoding can't hold: an error)
  const [problem, setProblem] = useState<{ text: string; error: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [encodingOpen, setEncodingOpen] = useState(false);
  const encodingRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const length = value.bytes?.length ?? 0;
  const encoding = encodingOrDefault(look.encoding);
  // Text needs the bytes in memory: a value read in windows is edited in Hex
  const textOff = value.windowed;
  const mode: InputMode = textOff ? 'hex' : look.mode;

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
    setProblem(null);
    value.setLook({ mode: m, encoding: look.encoding });
  };

  const copy = async () => {
    const b = value.bytes;
    if (!b || b.length > COPY_MAX) return;
    const bytes = b.toBytes();
    if (!bytes) return;
    const text = mode === 'hex' ? hexCopyText(bytes) : encoding.decode(bytes).text;
    if (await clipboardManager.writeText(text)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    }
  };

  const placeholder =
    mode === 'hex'
      ? t('tools.bitsmixer.nodes.input.emptyHex')
      : t('tools.bitsmixer.nodes.input.emptyText');
  const line = value.failure ?? problem?.text ?? hint;

  let body: React.ReactNode;
  if (value.state === 'loading' || (value.state === 'ready' && !value.bytes)) {
    body = <div className={styles.quiet}>{t('tools.bitsmixer.nodes.input.loading')}</div>;
  } else if (value.state === 'none') {
    body = <div className={styles.quiet}>{t('tools.bitsmixer.nodes.input.noValue')}</div>;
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
      />
    );
  }

  return (
    <div
      ref={rootRef}
      className={styles.field}
      tabIndex={-1}
      onFocus={e => {
        if (e.target !== e.currentTarget) setEscaped(false);
      }}
      onMouseDown={() => setEscaped(false)}
      data-bm-input-field={nodeId}
      data-bm-input-state={editing ? 'editing' : 'view'}
    >
      <div className={styles.frameWrap}>
        <div
          className={cc([
            styles.frame,
            editing && styles.editing,
            value.readOnly && styles.readOnly,
            problem?.error && styles.frameProblem,
          ])}
        >
          {body}
        </div>
        <div className={styles.edge}>
          <div className={styles.chips} onMouseDown={e => e.stopPropagation()}>
            <span className={styles.pill} data-bm-input-size>
              {formatSize(length)}
              {editing && insert && mode === 'hex' && (
                <span className={styles.ins} title={t('tools.bitsmixer.nodes.input.insertHint')}>
                  INS
                </span>
              )}
            </span>
            <Segmented<InputMode>
              size="sm"
              label={t('tools.bitsmixer.nodes.input.mode')}
              value={mode}
              onChange={setMode}
              options={[
                { value: 'hex', label: t('tools.bitsmixer.nodes.input.hex') },
                {
                  value: 'text',
                  label: t('tools.bitsmixer.nodes.input.text'),
                  hint: textOff
                    ? t('tools.bitsmixer.nodes.input.textTooLarge', {
                        max: formatSize(MEMORY_EDIT_MAX),
                      })
                    : undefined,
                  disabled: textOff,
                },
              ]}
            />
            {mode === 'text' && (
              <>
                <button
                  ref={encodingRef}
                  type="button"
                  className={cc([styles.pill, styles.pillButton])}
                  aria-label={t('tools.bitsmixer.nodes.input.encoding')}
                  aria-haspopup="menu"
                  aria-expanded={encodingOpen}
                  data-bm-input-encoding
                  onMouseDown={e => e.stopPropagation()}
                  onClick={() => setEncodingOpen(o => !o)}
                >
                  {encoding.short}
                  <span className={styles.caretDown} aria-hidden>
                    ▾
                  </span>
                </button>
                <Menu
                  size="sm"
                  placement="bottom"
                  open={encodingOpen}
                  anchorEl={encodingRef.current}
                  onClose={() => setEncodingOpen(false)}
                  className={styles.menu}
                >
                  {ENCODINGS.map(e => (
                    <MenuItem
                      key={e.id}
                      selected={e.id === encoding.id}
                      onClick={() => {
                        setEncodingOpen(false);
                        setProblem(null);
                        value.setLook({ mode, encoding: e.id });
                      }}
                    >
                      {e.name}
                    </MenuItem>
                  ))}
                </Menu>
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          className={cc([styles.copy, copied && styles.copied])}
          aria-label={t('tools.bitsmixer.nodes.input.copy')}
          disabled={!value.bytes || length > COPY_MAX}
          onMouseDown={e => e.stopPropagation()}
          onClick={() => void copy()}
        >
          <ClipboardIcon />
          <HoverHint
            hint={() =>
              length > COPY_MAX
                ? t('tools.bitsmixer.nodes.input.copyTooLarge')
                : mode === 'hex'
                  ? t('tools.bitsmixer.nodes.input.copyHex')
                  : t('tools.bitsmixer.nodes.input.copyText', { encoding: encoding.name })
            }
          />
        </button>
      </div>
      {(line || value.readOnly || value.committing) && (
        <div
          className={cc([styles.line, (value.failure || problem?.error) && styles.lineProblem])}
          data-bm-input-line
        >
          {value.committing
            ? t('tools.bitsmixer.nodes.input.writing')
            : (line ??
              (value.readOnly
                ? t(value.readOnly as 'tools.bitsmixer.nodes.input.largeReadOnly')
                : ''))}
        </div>
      )}
    </div>
  );
}

export const InputField = memo(InputFieldComponent);
