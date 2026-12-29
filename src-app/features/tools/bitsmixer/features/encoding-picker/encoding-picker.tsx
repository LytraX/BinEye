import { hintProps } from '@ui/controls/hint-tooltip';
/**
 * The `encoding` control (bitsmixer-nodes.md 4.2; UI.md, "The encoding control"): a trigger with
 * the encoding's short name, opening a panel of the common encodings as chips over a searchable
 * list of every encoding, in its groups (Unicode, ISO-8859, Windows, Mac, DOS, KOI8). The same
 * component is an op's encoding parameter (in its row), the Text view's and the Input's encoding
 * (in their bars), so all offer the same table.
 *
 * The panel closes on a pick, on Escape (the focus back on the trigger) and on a press anywhere
 * outside it and its trigger (the sheet keeps the focus where it was when it's
 * pressed, so a close on blur alone would leave it open over the sheet). The search field has the
 * focus while it's open: typing filters, the arrows move through the rows, Enter picks.
 */
import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { Popover } from '@ui/popover/popover';
import {
  encodingOf,
  encodingOrDefault,
  loadEncoding,
  type EncodingGroup,
  type EncodingId,
} from '@shared/tools/bitsmixer/encodings/encodings';
import type { TranslationKey } from '@i18n';
import { COMMON_ENCODINGS, grouped, matchingRows, step } from './encoding-search';
import styles from './encoding-picker.module.scss';
import { ownerDocumentOf } from '@ui/owner-window';

export interface EncodingPickerProps {
  value: EncodingId;
  onPick: (id: EncodingId) => void;
  /** The trigger's name for assistive tech */
  label: string;
  disabled?: boolean;
  /** Data attributes for the trigger and the panel (the Input's e2e hooks) */
  triggerAttrs?: Record<string, string | boolean>;
  panelAttrs?: Record<string, string | boolean>;
  /**
   * A parameter's own choices besides the encodings (Fix mojibake's Auto, Decode text's
   * Detect, the Text view's Auto), first, as chips. `shown` and `title` are the trigger's
   * text and hover while it's the value ("Auto: windows-1253"), its label when not given
   */
  extras?: readonly { id: string; label: string; shown?: string; title?: string }[];
}

function EncodingPickerComponent({
  value,
  onPick,
  label,
  disabled = false,
  triggerAttrs,
  panelAttrs,
  extras = [],
}: EncodingPickerProps) {
  const { t } = useTranslation();
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  // An id this build doesn't have (a newer document's) shows as itself, never as another one
  const extra = extras.find(x => x.id === value) ?? null;
  const known = extra ? null : encodingOf(value);
  const current = known ?? encodingOrDefault(value);

  const groupName = useCallback(
    (g: EncodingGroup) => t(`tools.bitsmixer.encoding.groups.${g}` as TranslationKey),
    [t]
  );
  const rows = useMemo(() => matchingRows(query, groupName), [query, groupName]);
  const groups = useMemo(() => grouped(rows), [rows]);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    setQuery('');
    if (refocus) triggerRef.current?.focus();
  }, []);

  // A CJK encoding's codec is a chunk of its own: it's here before the choice is
  // reported, so whatever takes it can decode at once
  const pick = (id: EncodingId) => {
    close(true);
    if (extras.some(x => x.id === id)) onPick(id);
    else void loadEncoding(id).then(() => onPick(id));
  };

  // Opening: the current encoding is the active row, in view
  useEffect(() => {
    if (!open) return;
    setActive(rows.findIndex(r => r.encoding.id === current.id));
    // Only on opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // A new search: its first row is the active one
  useEffect(() => {
    if (open && query) setActive(rows.length ? 0 : -1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    // The list scrolls itself (scrollIntoView could move the page under the canvas too)
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(`[data-row="${active}"]`);
    if (!open || !list || !row) return;
    const top = row.offsetTop - list.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + row.offsetHeight - list.clientHeight;
    }
  }, [open, active]);

  // A press outside the panel and its trigger closes it
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || panelRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      close(false);
    };
    // The document the trigger is in: drawn in another window, the presses are there
    const doc = ownerDocumentOf(triggerRef.current);
    doc.addEventListener('pointerdown', onDown, true);
    return () => doc.removeEventListener('pointerdown', onDown, true);
  }, [open, close]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(i => step(i, rows.length, e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = rows[active] ?? rows[0];
      if (row) pick(row.encoding.id);
    }
    // The sheet's own keys (delete, the picker's shortcuts) mustn't see typing here
    e.stopPropagation();
  };

  const toggle = () => {
    if (disabled) return;
    if (open) close(false);
    else setOpen(true);
  };

  const shortName = extra
    ? (extra.shown ?? extra.label)
    : known
      ? current.short
      : value.toUpperCase();
  const triggerProps = {
    ref: triggerRef,
    'aria-label': label,
    'aria-haspopup': 'listbox' as const,
    'aria-expanded': open,
    'aria-controls': open ? listId : undefined,
    'aria-description':
      !extra && !known ? t('tools.bitsmixer.encoding.unknown', { id: value }) : undefined,
    ...hintProps({
      state: extra
        ? (extra.title ?? extra.label)
        : known
          ? current.name
          : t('tools.bitsmixer.encoding.unknown', { id: value }),
    }),
    onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
    onClick: toggle,
    ...triggerAttrs,
  };

  let index = -1;
  return (
    <>
      <button
        type="button"
        className={cc([styles.field, !known && !extra && styles.fieldUnknown])}
        disabled={disabled}
        {...triggerProps}
      >
        <span className={styles.fieldText}>{shortName}</span>
        <span className={styles.caret} aria-hidden>
          ▾
        </span>
      </button>
      {/* The rows only while they're shown: a hundred, with each render of every Text view else */}
      {open && (
        <Popover
          onDismiss={() => close(false)}
          open
          anchorEl={triggerRef.current}
          placement="bottom-start"
          className={styles.popper}
          modifiers={[{ name: 'offset', options: { offset: [0, 4] } }]}
        >
          <div
            ref={panelRef}
            className={styles.panel}
            role="dialog"
            aria-label={label}
            onKeyDown={onKeyDown}
            onMouseDown={e => e.stopPropagation()}
            onWheel={e => e.stopPropagation()}
            {...panelAttrs}
          >
            <input
              className={styles.search}
              autoFocus
              value={query}
              placeholder={t('tools.bitsmixer.encoding.search')}
              aria-label={t('tools.bitsmixer.encoding.search')}
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
              onChange={e => setQuery(e.target.value)}
            />
            {!query && extras.length > 0 && (
              <div className={styles.chips} role="group" aria-label={label}>
                {extras.map(x => (
                  <button
                    key={x.id}
                    type="button"
                    className={cc([styles.chip, x.id === value && styles.chipOn])}
                    {...hintProps({ state: x.label })}
                    data-bm-encoding-extra={x.id}
                    onClick={() => pick(x.id)}
                  >
                    {x.label}
                  </button>
                ))}
              </div>
            )}
            {!query && (
              <div
                className={styles.chips}
                role="group"
                aria-label={t('tools.bitsmixer.encoding.common')}
              >
                {COMMON_ENCODINGS.map(id => {
                  const e = encodingOrDefault(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      className={cc([styles.chip, e.id === current.id && known && styles.chipOn])}
                      {...hintProps({ state: e.name })}
                      onClick={() => pick(e.id)}
                    >
                      {e.short}
                    </button>
                  );
                })}
              </div>
            )}
            <div
              ref={listRef}
              id={listId}
              className={styles.list}
              role="listbox"
              aria-label={label}
            >
              {groups.length === 0 && (
                <div className={styles.none}>{t('tools.bitsmixer.encoding.none', { query })}</div>
              )}
              {groups.map(g => (
                <div key={g.group} role="group" aria-label={groupName(g.group)}>
                  <div className={styles.groupName} aria-hidden>
                    {groupName(g.group)}
                  </div>
                  {g.rows.map(r => {
                    index++;
                    const i = index;
                    const selected = known !== null && r.encoding.id === current.id;
                    return (
                      <div
                        key={r.encoding.id}
                        id={`${listId}-${i}`}
                        data-row={i}
                        role="option"
                        aria-selected={selected}
                        className={cc([
                          styles.row,
                          i === active && styles.rowActive,
                          selected && styles.rowSelected,
                        ])}
                        onPointerMove={() => i !== active && setActive(i)}
                        onClick={() => pick(r.encoding.id)}
                      >
                        <span className={styles.rowName}>{r.encoding.name}</span>
                        <span className={styles.rowShort}>{r.encoding.short}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}

export const EncodingPicker = memo(EncodingPickerComponent);
