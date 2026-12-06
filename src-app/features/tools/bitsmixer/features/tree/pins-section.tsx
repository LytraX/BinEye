/**
 * The Tree monitor's Pins section (UI.md, "Pins"): a row per pin, under the tree, so its port
 * doesn't move as the tree scrolls or folds. A row: its state (a discreet icon, its words on
 * hover), its name (double-click to rename), its path (edited in place, checked by the engine's
 * parser as it's typed), its value's start, its type's chip, and its port at the right edge.
 * A pin that finds nothing can be dragged onto a row of the tree: it points there, with its id,
 * port and wires. A copy button beside the value (on hover) copies it; a right-click opens the
 * copy menu (features/tree/copy.ts). A pin that finds several values offers "use the
 * first" and "Make it a Query": a Query node with the pin's path; the pin stays.
 */
import React, { memo, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LuCheck,
  LuCircleDashed,
  LuCopy,
  LuLayers,
  LuLoaderCircle,
  LuPencil,
  LuSearchX,
  LuTriangleAlert,
  LuX,
} from 'react-icons/lu';
import cc from 'classcat';
import { Popover } from '@ui/popover/popover';
import { VALUE_POPOVER_LAYER } from '@ui/popover/value-popover';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { errorText } from '@/bitsmixer/engine/ops';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { pinNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { PinType, TreePin } from '@shared/tools/bitsmixer/projection/sheet';
import { listIndexOf } from '@shared/tools/bitsmixer/projection/list-index';
import { numberText, numberWidth, pinPreview, pinStatus, type PinStatus } from './pin-model';
import { boolShown } from '@/bitsmixer/utils/value-text';
import { isList } from '@shared/tools/bitsmixer/list-types';
import { useListFacts } from '@/bitsmixer/features/lists/use-list';
import { itemPreview, itemsWord } from '@/bitsmixer/features/lists/list-strip';
import { usePathCheck } from './use-path-check';
import {
  jsonText,
  lastName,
  pinBuiltCopy,
  pinItemBytes,
  pinOutputBytes,
  pinOutputText,
  valueText,
  type CopyWhat,
} from './copy';
import { CopyMenu, type CopyMenuAt } from './copy-menu';
import { PreparedCopy, useRowCopy } from './row-reader';
import { RowValueError } from './row-value';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { addQuery } from '@/bitsmixer/features/query/add-query';
import { PIN_DRAG } from './pin-drag';
import styles from './pins.module.scss';

export const PIN_ROW_HEIGHT = 28;

/** A list pin's row: "list · 12 texts", from the list's trailer */
function PinListPreview({ tree, pin }: { tree: string; pin: TreePin }) {
  const { t } = useTranslation();
  const id = pinNodeId(tree, pin.id);
  const result = useEngineStore(s => s.results[id]);
  const list = useListFacts(id, undefined, !!result && !result.error);
  if (list.state !== 'value') return null;
  const { info, first } = list.facts;
  return (
    <>
      {t('tools.bitsmixer.list.summary', { items: itemsWord(t, info.item, info.count) })}
      {first ? ` ${itemPreview(t, info.item, first)}` : ''}
    </>
  );
}
const TYPES: readonly PinType[] = [
  'text',
  'number',
  'bool',
  'record',
  'bytes',
  // An array's items as a list
  'list<text>',
  'list<number>',
  'list<bool>',
  'list<bytes>',
];

function StatusGlyph({ status }: { status: PinStatus }) {
  const { t } = useTranslation();
  const words = (): string => {
    switch (status.state) {
      case 'notFound':
        return t('tools.bitsmixer.nodes.tree.pins.notFound');
      case 'noData':
        return t('tools.bitsmixer.nodes.tree.pins.noData');
      case 'pending':
        return t('tools.bitsmixer.nodes.tree.pins.pending');
      default:
        return status.text ?? (status.error ? errorText(status.error) : '');
    }
  };
  const icon =
    status.state === 'notFound' ? (
      <LuSearchX />
    ) : status.state === 'noData' ? (
      <LuCircleDashed />
    ) : status.state === 'several' ? (
      <LuLayers />
    ) : status.state === 'pending' ? (
      <LuLoaderCircle />
    ) : status.state === 'value' ? null : (
      <LuTriangleAlert />
    );
  if (!icon) return <span className={styles.status} />;
  return (
    <span className={cc([styles.status, styles[status.state]])} data-bm-pin-state={status.state}>
      {icon}
      <HoverHint hint={words} />
    </span>
  );
}

/**
 * The path, edited in place; red with its bad character marked while the engine refuses it. A
 * small pencil on hover says it's editable; a click anywhere on the path edits it
 */
function PathField({ tree, pin, xml }: { tree: string; pin: TreePin; xml?: boolean }) {
  const { t } = useTranslation();
  const draft = usePinDrafts(s => (s.drafts[tree]?.pin === pin.id ? s.drafts[tree].text : null));
  const check = usePathCheck(tree, pin.id);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const text = draft ?? pin.path;

  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  // A valid draft goes in at once: the pin keeps its last good path only while it's refused
  useEffect(() => {
    if (check.state === 'valid' && draft !== null && check.text === draft && draft !== pin.path) {
      useSheetStore.getState().updatePin(tree, pin.id, { path: draft });
    }
  }, [check, draft, pin.path, pin.id, tree]);

  const setDraft = (v: string | null) =>
    usePinDrafts
      .getState()
      .setDraft(
        tree,
        v === null ? null : { pin: pin.id, text: v, language: xml ? 'xpath' : 'jsonpath' }
      );
  const done = () => {
    setEditing(false);
    // A refused draft stays (red) until it's fixed or Escape drops it
    if (draft !== null && (draft === pin.path || check.state === 'valid')) setDraft(null);
  };

  const invalid = check.state === 'invalid' && check.text === text;
  const at = invalid ? Math.max(0, check.position - 1) : -1;
  const chars = [...text];
  const hint = () =>
    check.state === 'invalid' ? errorText({ key: check.key, values: check.values }) : null;
  return (
    <span
      className={cc([styles.path, invalid && styles.pathBad, editing && styles.pathEditing])}
      data-bm-pin-path={pin.id}
      aria-invalid={invalid}
      onMouseDown={e => e.stopPropagation()}
      onClick={() => setEditing(true)}
    >
      {editing ? (
        <input
          ref={input}
          className={styles.pathInput}
          value={text}
          spellCheck={false}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Enter') done();
            if (e.key === 'Escape') {
              setDraft(null);
              setEditing(false);
            }
          }}
          onBlur={done}
        />
      ) : (
        <span className={styles.pathText}>
          {invalid ? (
            <>
              {chars.slice(0, at).join('')}
              <span className={styles.pathMark} data-bm-pin-mark>
                {chars[at] ?? ' '}
              </span>
              {chars.slice(at + 1).join('')}
            </>
          ) : (
            text
          )}
        </span>
      )}
      {!editing && <LuPencil className={styles.pathPencil} aria-hidden data-bm-pin-pencil />}
      {invalid && <HoverHint hint={hint} />}
      {!invalid && !editing && (
        <HoverHint hint={() => t('tools.bitsmixer.nodes.tree.pins.pathHint')} />
      )}
    </span>
  );
}

/**
 * A list pin's path: the item's index in brackets, `[8]`, edited in place as a
 * record pin's path is (the pencil on hover, a click to edit). Checked here, not by the engine: an
 * index or nothing. A good one goes in at once; a bad one stays red until it's fixed or Escape
 * drops it
 */
function IndexField({ tree, pin }: { tree: string; pin: TreePin }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const text = draft ?? pin.path;
  const invalid = listIndexOf(text) === null;

  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  const change = (v: string) => {
    setDraft(v);
    if (listIndexOf(v) !== null && v.trim() !== pin.path) {
      useSheetStore.getState().updatePin(tree, pin.id, { path: v.trim() });
    }
  };
  const done = () => {
    setEditing(false);
    if (draft !== null && listIndexOf(draft) !== null) setDraft(null);
  };
  return (
    <span
      className={cc([styles.path, invalid && styles.pathBad, editing && styles.pathEditing])}
      data-bm-pin-path={pin.id}
      aria-invalid={invalid}
      onMouseDown={e => e.stopPropagation()}
      onClick={() => setEditing(true)}
    >
      {editing ? (
        <input
          ref={input}
          className={styles.pathInput}
          value={text}
          spellCheck={false}
          onChange={e => change(e.target.value)}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Enter') done();
            if (e.key === 'Escape') {
              setDraft(null);
              setEditing(false);
            }
          }}
          onBlur={done}
        />
      ) : (
        <span className={styles.pathText}>{text}</span>
      )}
      {!editing && <LuPencil className={styles.pathPencil} aria-hidden data-bm-pin-pencil />}
      {!editing && (
        <HoverHint
          hint={() =>
            invalid
              ? t('tools.bitsmixer.nodes.tree.pins.indexBad')
              : t('tools.bitsmixer.nodes.tree.pins.indexHint')
          }
        />
      )}
    </span>
  );
}

/**
 * The pin's type: a chip opening a menu above the canvas (a Popper at the page's root, as the
 * encoding control's panel), placed by the chip and flipped up when there's no room below, so a
 * node's edge never cuts it. The current type is marked; Up and Down move, Enter
 * picks, Escape closes (the focus back on the chip); a press outside closes it.
 */
function TypeChip({ tree, pin, item }: { tree: string; pin: TreePin; item?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const chipRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const result = useEngineStore(s => s.results[pinNodeId(tree, pin.id)]);
  const shownType = item ?? pin.type;
  const width = shownType === 'number' && result && !result.error ? numberWidth(result.head) : null;

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) chipRef.current?.focus();
  };
  const pick = (k: PinType) => {
    if (k !== pin.type) useSheetStore.getState().updatePin(tree, pin.id, { type: k });
    close(true);
  };

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, TYPES.indexOf(pin.type)));
    // Only on opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // A press outside the menu and its chip closes it
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || menuRef.current?.contains(target) || chipRef.current?.contains(target)) {
        return;
      }
      close(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const by = e.key === 'ArrowDown' ? 1 : -1;
      setActive(i => (i + by + TYPES.length) % TYPES.length);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setActive(e.key === 'Home' ? 0 : TYPES.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(TYPES[active]);
    }
  };

  // An item of a list: its type is the list's, nothing to choose
  if (item) {
    return (
      <span className={styles.typeWrap} onMouseDown={e => e.stopPropagation()}>
        <span className={styles.type} data-bm-pin-type={pin.id} data-bm-pin-type-fixed>
          {width ?? t(`tools.bitsmixer.nodes.tree.pins.types.${item as PinType}`)}
          <HoverHint hint={() => t('tools.bitsmixer.nodes.tree.pins.itemTypeHint')} />
        </span>
      </span>
    );
  }
  return (
    <span className={styles.typeWrap} onMouseDown={e => e.stopPropagation()}>
      <button
        ref={chipRef}
        type="button"
        className={cc([styles.type, open && styles.typeOpen])}
        data-bm-pin-type={pin.id}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={e => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }
        }}
      >
        {width ?? t(`tools.bitsmixer.nodes.tree.pins.types.${pin.type}`)}
        <span className={styles.caret} aria-hidden>
          ▾
        </span>
        {!open && <HoverHint hint={() => t('tools.bitsmixer.nodes.tree.pins.typeHint')} />}
      </button>
      <Popover
        onDismiss={() => close(false)}
        open={open}
        anchorEl={chipRef.current}
        placement="bottom-end"
        className={styles.menuPopper}
        slotProps={{ root: { style: { zIndex: VALUE_POPOVER_LAYER } } }}
        modifiers={[
          { name: 'offset', options: { offset: [0, 4] } },
          {
            name: 'flip',
            options: { fallbackPlacements: ['top-end', 'bottom-start', 'top-start'] },
          },
        ]}
      >
        <div
          ref={el => {
            // The portal mounts after the effects run: the menu takes the focus as it appears
            if (el && menuRef.current !== el) el.focus({ preventScroll: true });
            menuRef.current = el;
          }}
          className={styles.menu}
          role="listbox"
          tabIndex={-1}
          aria-label={t('tools.bitsmixer.nodes.tree.pins.typeHint')}
          aria-activedescendant={`${tree}-${pin.id}-type-${TYPES[active]}`}
          data-bm-pin-type-menu={pin.id}
          onKeyDown={onKeyDown}
          onMouseDown={e => e.stopPropagation()}
          onWheel={e => e.stopPropagation()}
        >
          {TYPES.map((k, i) => (
            <div
              key={k}
              id={`${tree}-${pin.id}-type-${k}`}
              role="option"
              aria-selected={k === pin.type}
              className={cc([
                styles.menuItem,
                i === active && styles.menuItemActive,
                k === pin.type && styles.menuItemOn,
              ])}
              data-bm-pin-type-item={k}
              onPointerMove={() => i !== active && setActive(i)}
              onClick={() => pick(k)}
            >
              <span className={styles.menuCheck} aria-hidden>
                {k === pin.type ? <LuCheck /> : null}
              </span>
              {t(`tools.bitsmixer.nodes.tree.pins.types.${k}`)}
            </div>
          ))}
        </div>
      </Popover>
    </span>
  );
}

interface PinRowProps {
  tree: string;
  pin: TreePin;
  hasInput: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  /** The record isn't JSON: Copy as JSON copies the item as written */
  asWritten?: boolean;
  /** A built record (Parse P-list's, Parse media's): Copy as JSON writes JSON from its items */
  built?: boolean;
  /** An XML tree: the path is an XPath */
  xml?: boolean;
  /** A Tree view on a list: the pin is an item, of this type; its path an index */
  item?: string;
}

function PinRowComponent({
  tree,
  pin,
  hasInput,
  anchorRef,
  asWritten,
  built,
  xml,
  item,
}: PinRowProps) {
  const { t } = useTranslation();
  const node = pinNodeId(tree, pin.id);
  const result = useEngineStore(s => s.results[node]);
  // A list pin whose path isn't an index has no hidden op: its row says why
  const status: PinStatus =
    item && hasInput && listIndexOf(pin.path) === null
      ? { state: 'syntax', text: t('tools.bitsmixer.nodes.tree.pins.indexBad') }
      : pinStatus(result, hasInput, node);
  const shownType = (item ?? pin.type) as PinType;
  const canvas = useNodeCanvasEngine();
  const [renaming, setRenaming] = useState(false);
  const missing = status.state === 'notFound';
  const [menu, setMenu] = useState<CopyMenuAt | null>(null);
  const [note, setNote] = useState<{ text: string; done: boolean } | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (noteTimer.current) clearTimeout(noteTimer.current);
    },
    []
  );
  const show = (text: string, done: boolean) => {
    setNote({ text, done });
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 2500);
  };
  const rowCopy = useRowCopy(show);
  const copyButton = useRef<HTMLButtonElement>(null);
  const read = async (what: CopyWhat) => {
    let text: string | null;
    if (what === 'path') text = pin.path;
    else if (item) {
      // An item of a list: its value as its type reads, from the pin's own output
      const got = await pinOutputBytes(node);
      if (got === 'tooLarge') {
        throw new RowValueError('tooLarge');
      }
      if (got === null) {
        throw new RowValueError('nothing');
      }
      text =
        item === 'text'
          ? new TextDecoder().decode(got)
          : item === 'number'
            ? numberText(got)
            : item === 'bool'
              ? boolShown(got)
              : [...got].map(b => b.toString(16).padStart(2, '0')).join('');
    } else if (what === 'key') text = lastName(pin.path);
    else if (what === 'value' && pin.type === 'text') {
      // A text pin's own value: the string read by its format (YAML's and TOML's too)
      const got = await pinOutputText(node);
      if (got === 'tooLarge') {
        throw new RowValueError('tooLarge');
      }
      if (got === null) {
        throw new RowValueError('nothing');
      }
      text = got;
    } else if (built && (what === 'json' || what === 'value')) {
      // A built record's container covers input bytes (or none): its JSON is written from its
      // items, as a row's copy writes it
      const got = await pinBuiltCopy(tree, pin.path, !!pin.first, what);
      if ('tooLarge' in got || 'nonFinite' in got) {
        throw new RowValueError('tooLarge' in got ? 'tooLarge' : 'nonFinite');
      }
      if ('error' in got) {
        throw new RowValueError('nothing');
      }
      text = got.text;
    } else {
      const got = await pinItemBytes(tree, pin.path, !!pin.first);
      if ('tooLarge' in got) {
        throw new RowValueError('tooLarge');
      }
      if ('error' in got) {
        throw new RowValueError('nothing');
      }
      text = what === 'json' ? jsonText(got.bytes) : valueText(got.bytes);
    }
    if (text === null) throw new RowValueError('nothing');
    return text;
  };
  const copy = (what: CopyWhat) => {
    const anchor = copyButton.current;
    if (!anchor) return;
    void rowCopy.copy({ anchor, restoreFocus: () => anchor.focus({ preventScroll: true }) }, () =>
      what === 'path' ? pin.path : read(what)
    );
  };
  return (
    <div
      ref={anchorRef as React.Ref<HTMLDivElement>}
      data-node-canvas-port-row
      className={cc([styles.row, status.state !== 'value' && styles.idle])}
      style={{ height: PIN_ROW_HEIGHT }}
      data-bm-pin={pin.id}
      draggable={missing}
      onDragStart={e => {
        e.stopPropagation();
        e.dataTransfer.setData(PIN_DRAG, pin.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onMouseDown={e => {
        // A missing pin drags (onto the tree); the node doesn't move under it
        if (missing) e.stopPropagation();
      }}
      onContextMenu={e => {
        e.preventDefault();
        e.stopPropagation();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <StatusGlyph status={status} />
      {renaming ? (
        <input
          className={styles.nameInput}
          defaultValue={pin.name}
          autoFocus
          onMouseDown={e => e.stopPropagation()}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setRenaming(false);
          }}
          onBlur={e => {
            const v = e.target.value.trim();
            if (v) useSheetStore.getState().updatePin(tree, pin.id, { name: v });
            setRenaming(false);
          }}
        />
      ) : (
        <span
          className={styles.name}
          data-bm-pin-name={pin.id}
          onDoubleClick={e => {
            e.stopPropagation();
            setRenaming(true);
          }}
        >
          {pin.name}
        </span>
      )}
      {item ? <IndexField tree={tree} pin={pin} /> : <PathField tree={tree} pin={pin} xml={xml} />}
      <span
        className={cc([styles.preview, note && styles.previewNote])}
        data-bm-pin-value={pin.id}
        data-bm-copy-note={note ? '' : undefined}
      >
        {note ? (
          note.text
        ) : isList(shownType) ? (
          <PinListPreview tree={tree} pin={pin} />
        ) : (
          pinPreview(shownType, result)
        )}
      </span>
      <button
        type="button"
        className={styles.copy}
        aria-label={t('tools.bitsmixer.nodes.tree.copy.button')}
        ref={copyButton}
        data-bm-pin-copy={pin.id}
        disabled={status.state !== 'value' || rowCopy.unavailable}
        onMouseDown={e => e.stopPropagation()}
        onClick={() => void copy('value')}
      >
        {note?.done ? <LuCheck /> : <LuCopy />}
        <HoverHint
          hint={() =>
            t(
              rowCopy.unavailable
                ? 'tools.bitsmixer.nodes.tree.copy.refused'
                : 'tools.bitsmixer.nodes.tree.copy.button'
            )
          }
        />
      </button>
      {rowCopy.prepared && <PreparedCopy target={rowCopy.prepared} onClose={rowCopy.clear} />}
      {/* One cell of the section's columns, empty but for a pin that finds several values */}
      <span className={styles.actions}>
        <CopyMenu
          at={menu}
          clipboardUnavailable={rowCopy.unavailable}
          hasKey={!xml && !item && lastName(pin.path) !== null}
          asWritten={asWritten}
          xml={xml}
          onClose={() => setMenu(null)}
          onPick={what => {
            setMenu(null);
            void copy(what);
          }}
        />
        {status.state === 'several' && (
          <button
            type="button"
            className={styles.action}
            data-bm-pin-first={pin.id}
            onMouseDown={e => e.stopPropagation()}
            onClick={() => useSheetStore.getState().updatePin(tree, pin.id, { first: true })}
          >
            {t('tools.bitsmixer.nodes.tree.pins.useFirst')}
          </button>
        )}
        {status.state === 'several' && (
          <button
            type="button"
            className={styles.action}
            data-bm-pin-query={pin.id}
            onMouseDown={e => e.stopPropagation()}
            onClick={() => addQuery(canvas, tree, pin.path)}
          >
            {t('tools.bitsmixer.nodes.tree.pins.makeQuery')}
            <HoverHint hint={() => t('tools.bitsmixer.nodes.tree.pins.makeQueryHint')} />
          </button>
        )}
      </span>
      <TypeChip tree={tree} pin={pin} item={item} />
      <button
        type="button"
        className={styles.remove}
        aria-label={t('tools.bitsmixer.nodes.tree.pins.remove')}
        data-bm-pin-remove={pin.id}
        onMouseDown={e => e.stopPropagation()}
        onClick={() => useSheetStore.getState().removePin(tree, pin.id)}
      >
        <LuX />
        <HoverHint hint={() => t('tools.bitsmixer.nodes.tree.pins.remove')} />
      </button>
    </div>
  );
}

const PinRow = memo(PinRowComponent);

export function PinsSection({
  tree,
  pins,
  hasInput,
  anchors,
  asWritten,
  built,
  xml,
  item,
}: {
  tree: string;
  pins: readonly TreePin[];
  hasInput: boolean;
  anchors: Map<string, React.RefObject<HTMLElement | null>>;
  /** The record isn't JSON: its pins' Copy as JSON copies the item as written */
  asWritten?: boolean;
  /** A built record: its pins' Copy as JSON writes JSON from its items */
  built?: boolean;
  /** An XML tree: its pins' paths are XPath */
  xml?: boolean;
  /** A Tree view on a list: its pins are items of this type */
  item?: string;
}) {
  const { t } = useTranslation();
  if (pins.length === 0) {
    // The hint only where a row can be pinned: a tree or a list shown
    return hasInput ? (
      <div className={styles.empty} data-bm-pins-hint>
        {t('tools.bitsmixer.nodes.tree.pins.none')}
      </div>
    ) : null;
  }
  return (
    <div className={styles.section} data-bm-pins={tree}>
      <div className={styles.heading}>{t('tools.bitsmixer.nodes.tree.pins.title')}</div>
      {pins.map(p => (
        <PinRow
          key={p.id}
          tree={tree}
          pin={p}
          hasInput={hasInput}
          anchorRef={anchors.get(p.id) ?? { current: null }}
          asWritten={asWritten}
          built={built}
          xml={xml}
          item={item}
        />
      ))}
    </div>
  );
}
