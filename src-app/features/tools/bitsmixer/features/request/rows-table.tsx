/**
 * The one table of a Request: its parameters, its headers and its form fields. A row is made of the
 * Tree node's parts (tree/row-parts.tsx). The last row is always empty: what is typed there is a new
 * one.
 */
import { memo, useMemo, useRef, useState, type MouseEvent } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuChevronDown } from 'react-icons/lu';
import type { RowEdit } from '@shared/tools/bitsmixer/projection/request-address';
import type { SecretNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useRowMove } from '@features/node-canvas/geometry/use-row-move';
import { isElement } from '@ui/owner-window';
import { InlineField, type InlineFieldHandle } from '@ui/controls/inline-field/inline-field';
import { CompletionMenu } from '@/bitsmixer/features/completion/completion-menu';
import { useSuggestions } from '@/bitsmixer/features/completion/use-suggestions';
import {
  rowClasses,
  RowGrip,
  RowProblem,
  RowSwitch,
  useRowMenu,
  type RowMenuItem,
} from '@/bitsmixer/features/tree/row-parts';
import { flushHistory, historyTyping } from '@/bitsmixer/stores/history';
import { slotMarks } from './slot-text';
import { secretsHere } from './use-secret';
import styles from './request.module.scss';

const K = 'tools.bitsmixer.nodes.request.rows';
const ROW_ATTRIBUTE = 'data-bm-request-row';

export interface TableRow {
  name: string;
  value: string;
  off?: boolean;
}

/** What is offered while a row is typed in */
export interface RowSuggestions {
  names: (typed: string) => readonly string[];
  values: (name: string, typed: string) => readonly string[];
}

interface RowsTableProps {
  /** What a row is, for the empty one */
  kind: 'newParameter' | 'newHeader' | 'newField';
  rows: readonly TableRow[];
  edit: (change: RowEdit) => void;
  /** A row's value into a Secret, a new one without it; null where a secret can't go */
  useSecret: ((at: number, secret?: SecretNode) => void) | null;
  problemOf?: (row: TableRow) => string | null;
  /** The same object at each render */
  suggestions?: RowSuggestions;
}

export function RowsTable({ kind, rows, edit, useSecret, problemOf, suggestions }: RowsTableProps) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const latest = useRef({ edit, useSecret });
  latest.current = { edit, useSecret };
  // The same for every row, so that one is drawn again only for a change of its own
  const on = useMemo(
    () => ({
      edit: (change: RowEdit) => {
        latest.current.edit(change);
        // What is typed ends its own step; a press is one
        if (change.action !== 'set') flushHistory();
      },
      useSecret: (at: number, secret?: SecretNode) => latest.current.useSecret?.(at, secret),
    }),
    []
  );
  const startMove = useRowMove(listRef, ROW_ATTRIBUTE, rows, (row, to) => {
    on.edit({ action: 'move', at: Number(row), to });
    setSelected(to);
  });
  const start = useRef(startMove);
  start.current = startMove;
  const grip = useMemo(
    () => (at: number, event: MouseEvent) => start.current(String(at), event),
    []
  );
  return (
    <div className={styles.table} data-bm-request-rows={rows.length}>
      <div ref={listRef} className={styles.rows}>
        {[...rows, null].map((row, at) => (
          <Row
            key={at}
            at={at}
            name={row?.name ?? ''}
            value={row?.value ?? ''}
            off={row?.off ?? false}
            isNew={!row}
            newText={t(`${K}.${kind}`)}
            selected={selected === at && !!row}
            problem={(row && problemOf?.(row)) ?? null}
            takesSecret={!!useSecret}
            suggestions={suggestions}
            on={on}
            select={setSelected}
            grip={grip}
          />
        ))}
      </div>
    </div>
  );
}

interface RowProps {
  at: number;
  name: string;
  value: string;
  off: boolean;
  isNew: boolean;
  newText: string;
  selected: boolean;
  problem: string | null;
  takesSecret: boolean;
  suggestions?: RowSuggestions;
  on: { edit: (change: RowEdit) => void; useSecret: (at: number, secret?: SecretNode) => void };
  select: (at: number) => void;
  grip: (at: number, event: MouseEvent) => void;
}

const NOTHING = (): readonly string[] => [];

/** A name or a value, with what is offered for it */
function Cell({
  value,
  label,
  offers = NOTHING,
  marksFirst = false,
  isValue = false,
  onChange,
}: {
  value: string;
  label: string;
  offers?: (typed: string) => readonly string[];
  marksFirst?: boolean;
  isValue?: boolean;
  onChange: (text: string) => void;
}) {
  const field = useRef<InlineFieldHandle>(null);
  const list = useSuggestions(offers, text => field.current?.take(text), { marksFirst });
  const anchor = field.current?.area;
  const hasOffers = offers('').length > 0;
  return (
    <div className={cc([styles.cell, isValue && styles.valueCell, hasOffers && styles.offering])}>
      <InlineField
        handleRef={field}
        value={value}
        label={label}
        placeholder={label}
        view={slotMarks}
        onText={list.onText}
        onKey={list.onKey}
        onLeave={list.close}
        onTyping={historyTyping}
        onChange={onChange}
      />
      {hasOffers && (
        // The keys have Arrow down for it
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          className={styles.offersButton}
          data-bm-request-offer
          // The focus is the field's: the list closes once it goes
          onMouseDown={e => {
            e.preventDefault();
            field.current?.area?.focus({ preventScroll: true });
          }}
          onClick={list.toggleAll}
        >
          <LuChevronDown aria-hidden />
        </button>
      )}
      {list.isOpen && anchor && (
        <CompletionMenu
          options={list.options.map(text => ({ label: text, insert: text }))}
          active={list.active}
          typed={list.typed.trim()}
          anchor={anchor}
          data={{ 'data-bm-request-offers': true }}
          setActive={list.setActive}
          onPick={list.pick}
          onClose={list.close}
        />
      )}
    </div>
  );
}

const Row = memo(function Row({
  at,
  name,
  value,
  off,
  isNew,
  newText,
  selected,
  problem,
  takesSecret,
  suggestions,
  on,
  select,
  grip,
}: RowProps) {
  const { t } = useTranslation();
  const secretItem = (): RowMenuItem => {
    const label = t(`${K}.secret`);
    if (!takesSecret) return { label, reason: t(`${K}.secretInAddress`) };
    const items = secretsHere().map(secret => ({
      label: secret.name,
      action: () => on.useSecret(at, secret),
    }));
    return {
      label,
      items: [...items, { label: t(`${K}.newSecret`), action: () => on.useSecret(at) }],
    };
  };
  const menu = useRowMenu(
    [
      secretItem(),
      { label: t(`${K}.duplicate`), action: () => on.edit({ action: 'duplicate', at }) },
      { label: t(`${K}.remove`), action: () => on.edit({ action: 'remove', at }) },
    ],
    t(`${K}.menu`)
  );
  return (
    <div
      className={cc([isNew ? styles.newRow : rowClasses.row, styles.row, off && styles.rowOff])}
      {...(isNew ? { 'data-bm-request-new': true } : { [ROW_ATTRIBUTE]: at })}
      data-row-selected={selected || undefined}
      data-node-control
      onMouseDownCapture={() => select(at)}
      onFocusCapture={() => select(at)}
      onContextMenu={e => {
        if (isNew || !isElement(e.target) || e.target.closest('textarea')) return;
        menu.openAt(e);
      }}
    >
      <div className={styles.cells}>
        {isNew ? (
          <span className={styles.beforeNew} />
        ) : (
          <>
            <RowGrip label={t(`${K}.grip`)} onGrip={event => grip(at, event)} />
            <RowSwitch
              on={!off}
              label={t(`${K}.on`, { name: name || t(`${K}.row`) })}
              word=""
              onChange={isOn => on.edit({ action: 'turn', at, off: !isOn })}
            />
          </>
        )}
        <Cell
          value={name}
          label={isNew ? newText : t(`${K}.name`)}
          offers={suggestions?.names}
          marksFirst
          onChange={text => on.edit({ action: 'set', at, name: text })}
        />
        <Cell
          value={value}
          label={t(`${K}.value`)}
          offers={suggestions && (typed => suggestions.values(name, typed))}
          isValue
          onChange={text => on.edit({ action: 'set', at, value: text })}
        />
        {isNew ? (
          <span />
        ) : (
          <div className={rowClasses.actions} data-open={menu.isOpen || undefined}>
            {menu.menuButton({ 'data-bm-request-menu': true })}
          </div>
        )}
      </div>
      {problem && (
        <div className={styles.problem}>
          <RowProblem>{problem}</RowProblem>
        </div>
      )}
      {menu.menu}
    </div>
  );
});
