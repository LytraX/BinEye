/**
 * A row of the Check monitor: `[what] [is] [against]`, each a picker, with its state's icon (Lucide's
 * check, cross, minus, dashed circle), a failing row's line under it in our words, its name, its grip
 * (its left edge, on hover) and its menu (Name, Duplicate, Move up and down, Turn off, Remove). A
 * double-click names it.
 */
import React, { memo, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import {
  LuCircleCheck,
  LuCircleDashed,
  LuCircleMinus,
  LuCircleX,
  LuEllipsis,
  LuGripVertical,
} from 'react-icons/lu';
import { hintProps } from '@ui/controls/hint-tooltip';
import { ContextMenu } from '@ui/menu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  MAX_ROWS,
  needsAgainst,
  quantified,
  rowNodeId,
  type CheckRow,
} from '@shared/tools/bitsmixer/projection/check';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import {
  failureWords,
  rowLine,
  rowTypes,
  type Typing,
} from '@shared/tools/bitsmixer/check/check-words';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { useRowFacts } from './use-row-facts';
import { useQueryCount } from '@/bitsmixer/features/query/use-query-count';
import { useIsAged } from '@/bitsmixer/features/nodes/use-wired-source';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import styles from './check.module.scss';
import { useRowResult } from './use-row-result';
import { type RowInfo } from '@shared/tools/bitsmixer/check/row-result';
import { useRowHighlight } from './use-row-highlight';
import { WhatChip } from './what-chip';
import { IsChip, QuantChip } from './is-chip';
import { AgainstChip } from './against-chip';

const K = 'tools.bitsmixer.nodes.check';

const STATE_ICON = {
  passed: LuCircleCheck,
  failed: LuCircleX,
  notChecked: LuCircleMinus,
  running: LuCircleDashed,
  off: LuCircleMinus,
} as const;

interface CheckRowProps {
  check: string;
  row: CheckRow;
  index: number;
  count: number;
  info: RowInfo;
  typing: Typing;
  letters: readonly string[];
  selected: boolean;
  onSelect: (row: string) => void;
  open: { chip: 'what' | 'is'; seq: number } | null;
  /** This row is being dragged */
  dragging?: boolean;
  /** A row is being dragged (the grips' hints stay hidden) */
  dragActive?: boolean;
  /** A press on the row's grip: starts dragging it */
  onGrip?: (row: string, e: React.MouseEvent) => void;
}

function CheckRowComponent({
  check,
  row,
  index,
  count,
  info,
  typing,
  letters,
  selected,
  onSelect,
  open,
  dragging = false,
  dragActive = false,
  onGrip,
}: CheckRowProps) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const result = useRowResult(t, check, row, info);
  const ends = info.ends;
  const isOld = useIsAged(ends?.final ?? null);
  const old = isOld && nodeStyles.old;
  const { subject } = rowTypes(row, typing);
  const facts = useRowFacts(
    check,
    row,
    ends,
    subject ?? 'bytes',
    result.state === 'failed' && !result.error
  );
  const [renaming, setRenaming] = useState(false);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; trigger?: HTMLElement } | null>(
    null
  );
  const update = (patch: Partial<Omit<CheckRow, 'id'>>) =>
    useSheetStore.getState().updateCheckRow(check, row.id, patch);
  const line =
    result.state === 'failed' && !result.error
      ? facts
        ? failureWords(t, row, subject ?? 'bytes', facts)
        : '…'
      : result.line;
  const Icon = STATE_ICON[result.state];
  const highlight = useRowHighlight(check, row, ends, facts, result.state === 'failed');
  const isQuant = quantified(row.what, row.test);
  // A path that finds one value reads as that value (the design's `a $.version matches …`): its
  // quantifier shows when it finds more or fewer, or isn't *all*
  const pathCount = useQueryCount(
    rowNodeId(check, row.id, 'q'),
    isQuant && row.what.prop === 'path' && !!ends
  );
  const showQuant =
    isQuant &&
    !(
      row.what.prop === 'path' &&
      (row.quant ?? 'all') === 'all' &&
      pathCount.state === 'value' &&
      pathCount.count === 1
    );

  // One block: the name's line, the chips and the failure line, selected as one, a click
  // anywhere on it selecting the row
  return (
    <div
      data-node-control
      className={cc([
        styles.item,
        result.state === 'off' && styles.row_off,
        selected && styles.rowSelected,
        dragging && styles.rowDragged,
      ])}
      data-bm-check-row={row.id}
      data-bm-check-state={result.state}
      data-bm-old={isOld || undefined}
      data-bm-check-selected={selected || undefined}
      // Any press in the block selects its row, its chips' too (they keep the press to themselves)
      onMouseDownCapture={() => onSelect(row.id)}
      onMouseDown={e => {
        // A row is clicked, not dragged: the node doesn't move under it
        e.stopPropagation();
        highlight();
      }}
      onContextMenu={e => {
        e.preventDefault();
        e.stopPropagation();
        setMenuAt({ x: e.clientX, y: e.clientY });
      }}
    >
      {/* A name is a label on its own line above the chips, never in place of them  */}
      {renaming ? (
        <input
          data-while-editing
          className={styles.nameInput}
          defaultValue={row.name ?? ''}
          placeholder={rowLine(t, row, typing)}
          aria-label={t(`${K}.menu.rename`)}
          autoFocus
          onMouseDown={e => e.stopPropagation()}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setRenaming(false);
          }}
          onBlur={e => {
            const v = e.target.value.trim();
            if (v !== e.target.defaultValue) update({ name: v || undefined });
            setRenaming(false);
          }}
        />
      ) : (
        row.name && (
          <span
            data-node-control
            className={styles.name}
            data-bm-check-name={row.id}
            onDoubleClick={e => {
              e.stopPropagation();
              setRenaming(true);
            }}
          >
            {row.name}
          </span>
        )
      )}
      {onGrip && (
        <span
          data-node-control
          className={styles.grip}
          data-bm-check-grip={row.id}
          onMouseDown={e => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            onGrip(row.id, e);
          }}
        >
          <LuGripVertical aria-hidden />
          {/* Not while dragging: the hint would stay over the rows */}
          {!dragActive && <HoverHint kind="help" hint={() => t(`${K}.dragHint`)} />}
        </span>
      )}
      <div className={styles.row} data-bm-check-chips={row.id}>
        <span
          className={cc([styles.state, styles[`state_${result.state}`], old])}
          data-bm-check-icon
        >
          <Icon aria-hidden />
          <HoverHint kind="state" hint={() => t(`${K}.states.${result.state}`)} />
        </span>
        <WhatChip
          check={check}
          row={row}
          typing={typing}
          letters={letters}
          openRequest={open?.chip === 'what' ? open.seq : undefined}
          onRename={() => setRenaming(true)}
        />
        {showQuant ? <QuantChip row={row} update={update} /> : <span />}
        <IsChip
          row={row}
          typing={typing}
          update={update}
          openRequest={open?.chip === 'is' ? open.seq : undefined}
        />
        {needsAgainst(row.test) ? (
          <AgainstChip
            check={check}
            row={row}
            subject={subject}
            typing={typing}
            letters={letters}
            update={update}
          />
        ) : (
          <span />
        )}
        <button
          type="button"
          className={styles.more}
          aria-label={t(`${K}.menu.open`)}
          data-bm-check-more={row.id}
          onMouseDown={e => e.stopPropagation()}
          onClick={e => setMenuAt({ x: e.clientX, y: e.clientY, trigger: e.currentTarget })}
        >
          <LuEllipsis aria-hidden />
        </button>
        {menuAt && (
          <ContextMenu
            open
            anchorEl={virtualAnchor(menuAt)}
            triggerEl={menuAt.trigger}
            placement="bottom-start"
            onClose={() => setMenuAt(null)}
          >
            <ContextMenu.Item
              label={t(`${K}.menu.rename`)}
              onAction={() => {
                setMenuAt(null);
                setRenaming(true);
              }}
            />
            <ContextMenu.Item
              label={t(`${K}.menu.duplicate`)}
              disabled={count >= MAX_ROWS}
              onAction={() => {
                setMenuAt(null);
                useSheetStore.getState().duplicateCheckRow(check, row.id);
              }}
            />
            <ContextMenu.Divider />
            <ContextMenu.Item
              label={t(`${K}.menu.moveUp`)}
              disabled={index === 0}
              onAction={() => {
                setMenuAt(null);
                useSheetStore.getState().moveCheckRow(check, row.id, index - 1);
              }}
            />
            <ContextMenu.Item
              label={t(`${K}.menu.moveDown`)}
              disabled={index === count - 1}
              onAction={() => {
                setMenuAt(null);
                useSheetStore.getState().moveCheckRow(check, row.id, index + 1);
              }}
            />
            <ContextMenu.Divider />
            <ContextMenu.Item
              label={t(row.disabled ? `${K}.menu.enable` : `${K}.menu.disable`)}
              onAction={() => {
                setMenuAt(null);
                update({ disabled: row.disabled ? undefined : true });
              }}
            />
            <ContextMenu.Item
              label={t(`${K}.menu.remove`)}
              onAction={() => {
                setMenuAt(null);
                useSheetStore.getState().removeCheckRow(check, row.id);
              }}
            />
          </ContextMenu>
        )}
      </div>
      {/* The line under a failing or not-checked row: an item of the block's grid of its own, so
        its track takes its height (inside the chips' subgrid, Chrome sized the row by its first
        line) */}
      {line && (
        <span
          className={cc([styles.line, styles[`line_${result.state}`], old])}
          data-bm-check-line={row.id}
          {...hintProps({ state: line })}
        >
          {line}
        </span>
      )}
    </div>
  );
}

/** A row (exported for its tests) */
export const CheckRowView = memo(CheckRowComponent);
