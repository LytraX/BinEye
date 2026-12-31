/**
 * A pin's row: its state (a discreet icon, its words on hover), its name (double-click to rename), its
 * path, its value's start, its type's chip, and its port at the right edge.
 * A pin that finds nothing can be dragged onto a row of the tree: it points there, with its id,
 * port and wires. A copy button beside the value (on hover) copies it; a right-click opens the
 * copy menu (features/tree/copy.ts). A pin that finds several values offers "use the
 * first" and "Make it a Query": a Query node with the pin's path; the pin stays.
 */
import React, { memo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useViewClient } from '@/bitsmixer/features/secrets/view-shows';
import {
  LuCircleDashed,
  LuCopy,
  LuLayers,
  LuLoaderCircle,
  LuSearchX,
  LuTriangleAlert,
  LuX,
} from 'react-icons/lu';
import cc from 'classcat';
import { CopyIndicator } from '@ui/copy-feedback';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { pinNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { ListItem } from '@shared/tools/bitsmixer/list-types';
import type { TreePin } from '@shared/tools/bitsmixer/projection/sheet';
import { listIndexOf } from '@shared/tools/bitsmixer/projection/list-index';
import { numberText, pinPreview, pinStatus, type PinStatus } from '../pin-model';
import { boolShown } from '@shared/tools/bitsmixer/value-text';
import { isList } from '@shared/tools/bitsmixer/list-types';
import { useListFacts } from '@/bitsmixer/features/lists/use-list';
import { itemPreview, itemsWord } from '@/bitsmixer/features/lists/list-strip';
import {
  jsonText,
  lastName,
  pinBuiltCopy,
  pinItemBytes,
  pinOutputBytes,
  pinOutputText,
  valueText,
  type CopyWhat,
} from '../copy';
import { CopyMenu, type CopyMenuAt } from '../copy-menu';
import { PreparedCopy, useRowCopy } from '../row-reader';
import { RowValueError } from '../row-value';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { addQuery } from '@/bitsmixer/features/query/add-query';
import { PIN_DRAG } from '../pin-drag';
import { useIsAged } from '@/bitsmixer/features/nodes/use-wired-source';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import styles from '../pins.module.scss';
import { IndexField, PathField } from './path-field';
import { TypeChip } from './type-chip';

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

function StatusGlyph({ status }: { status: PinStatus }) {
  const { t } = useTranslation();
  const words = (): string => {
    switch (status.state) {
      case 'notFound':
        return t('tools.bitsmixer.nodes.tree.pins.notFound');
      case 'noData':
        return t('tools.bitsmixer.nodes.tree.pins.noData');
      case 'cancelled':
        return t('tools.bitsmixer.strip.cancelled');
      case 'pending':
        return t('tools.bitsmixer.nodes.tree.pins.pending');
      default:
        return status.text ?? (status.error ? errorText(status.error) : '');
    }
  };
  const icon =
    status.state === 'notFound' ? (
      <LuSearchX />
    ) : status.state === 'noData' || status.state === 'cancelled' ? (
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
      <HoverHint kind="state" hint={words} />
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
  item?: ListItem;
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
  const ensureClient = useViewClient();
  const node = pinNodeId(tree, pin.id);
  const result = useEngineStore(s => s.results[node]);
  const isAged = useIsAged(node);
  const cancelled = useEngineStore(s => s.cancelled[node] === true);
  // A list pin whose path isn't an index has no hidden op: its row says why
  const status: PinStatus =
    item && hasInput && listIndexOf(pin.path) === null
      ? { state: 'syntax', text: t('tools.bitsmixer.nodes.tree.pins.indexBad') }
      : pinStatus(result, hasInput, node, cancelled);
  const shownType = item ?? pin.type;
  const canvas = useNodeCanvasEngine();
  const [renaming, setRenaming] = useState(false);
  const missing = status.state === 'notFound';
  const [menu, setMenu] = useState<CopyMenuAt | null>(null);
  const rowCopy = useRowCopy();
  const copyButton = useRef<HTMLButtonElement>(null);
  const read = async (what: CopyWhat) => {
    let text: string | null;
    if (what === 'path') text = pin.path;
    else if (item) {
      // An item of a list: its value as its type reads, from the pin's own output
      const got = await pinOutputBytes(node, ensureClient);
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
      const got = await pinOutputText(node, ensureClient);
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
      const got = await pinBuiltCopy(tree, pin.path, !!pin.first, what, { ensureClient });
      if ('tooLarge' in got || 'nonFinite' in got) {
        throw new RowValueError('tooLarge' in got ? 'tooLarge' : 'nonFinite');
      }
      if ('error' in got) {
        throw new RowValueError('nothing');
      }
      text = got.text;
    } else {
      const got = await pinItemBytes(tree, pin.path, !!pin.first, { ensureClient });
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
    void rowCopy.copy(
      { anchor, restoreFocus: () => anchor.focus({ preventScroll: true }) },
      () => (what === 'path' ? pin.path : read(what)),
      anchor
    );
  };
  const copyHint = () =>
    t(rowCopy.unavailable ? 'ui.clipboard.refused' : 'tools.bitsmixer.nodes.tree.copy.button');
  return (
    <div
      data-node-control={missing ? '' : undefined}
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
          data-while-editing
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
            if (v && v !== e.target.defaultValue)
              useSheetStore.getState().updatePin(tree, pin.id, { name: v });
            setRenaming(false);
          }}
        />
      ) : (
        <span
          data-node-control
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
      <span className={cc([styles.preview, isAged && nodeStyles.old])} data-bm-pin-value={pin.id}>
        {status.state === 'cancelled' ? (
          t('tools.bitsmixer.strip.cancelled')
        ) : status.state === 'covered' ? (
          t('tools.bitsmixer.covered.word')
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
        disabled={status.state !== 'value'}
        aria-disabled={rowCopy.unavailable || undefined}
        aria-description={rowCopy.unavailable ? t('ui.clipboard.refused') : undefined}
        onMouseDown={e => e.stopPropagation()}
        onClick={rowCopy.unavailable ? undefined : () => void copy('value')}
      >
        <CopyIndicator>
          <LuCopy />
        </CopyIndicator>
        <HoverHint
          kind="both"
          stateHint={() => (rowCopy.unavailable ? copyHint() : null)}
          hint={copyHint}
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
            <HoverHint
              kind="help"
              hint={() => t('tools.bitsmixer.nodes.tree.pins.makeQueryHint')}
            />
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
        <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.tree.pins.remove')} />
      </button>
    </div>
  );
}

export const PinRow = memo(PinRowComponent);
