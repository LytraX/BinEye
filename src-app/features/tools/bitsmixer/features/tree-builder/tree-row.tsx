import { useState, type MouseEvent, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import {
  LuChevronDown,
  LuChevronRight,
  LuCircleAlert,
  LuEllipsis,
  LuGripVertical,
  LuListPlus,
  LuPlug,
  LuPlus,
  LuX,
} from 'react-icons/lu';
import {
  JSON_NUMBER,
  TREE_BYTES,
  TREE_KINDS,
  TREE_MISSING,
  TREE_NAME_MISSING,
  TREE_SLOTS_MAX,
  treeContainer,
  treeNameMissing,
  treeRowPorts,
  treeTextSlots,
  type TreePort,
  type TreeRowPosition,
} from '@shared/tools/bitsmixer/projection/tree-rows';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import { ExactNumberField } from '@ui/controls/number-field/exact-number-field';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { InlineField } from '@ui/controls/inline-field/inline-field';
import { historyTyping } from '@/bitsmixer/stores/history';
import type { TreeEdit } from '@/bitsmixer/stores/tree-edits';
import { ChoiceChip } from '../check/choice-chip';
import styles from './tree-node.module.scss';

export const TREE_WORDS = 'tools.bitsmixer.nodes.treeBuilder';
export const TREE_ROW_ATTRIBUTE = 'data-bm-tree-row';
export const TREE_INDENT = 14;
const K = TREE_WORDS;

interface TreeRowProps {
  position: TreeRowPosition;
  anchor?: Ref<HTMLDivElement>;
  folded: boolean;
  selected: boolean;
  dragging: boolean;
  readOnly: boolean;
  childCount: number;
  siblingCount: number;
  gathered: number;
  slotCount: number;
  inputKindUnavailable: boolean;
  types: ReadonlyMap<string, string>;
  problem?: string;
  addChildProblem?: string;
  addSiblingProblem?: string;
  duplicateProblem?: string;
  editRequest?: number;
  edit: (change: TreeEdit) => void;
  select: (focus?: boolean) => void;
  toggleFold: () => void;
  onGrip: (event: MouseEvent) => void;
}

export function TreeRowView({
  position,
  anchor,
  folded,
  selected,
  dragging,
  readOnly,
  childCount,
  siblingCount,
  gathered,
  slotCount,
  inputKindUnavailable,
  types,
  problem,
  addChildProblem,
  addSiblingProblem,
  duplicateProblem,
  editRequest,
  edit,
  select,
  toggleFold,
  onGrip,
}: TreeRowProps) {
  const { t } = useTranslation();
  const { row, parent, index, depth } = position;
  const [menu, setMenu] = useState<HTMLElement | { x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const objectName = parent?.kind === 'object';
  const typedName = objectName && !row.wiredName;
  const canEditValue = row.kind === 'text' || row.kind === 'number';
  const ports = treeRowPorts(row, parent);
  const valuePorts = ports.filter(port => port.role !== 'name');
  const bytes = valuePorts.some(port => {
    const type = types.get(port.id);
    return type === 'bytes' || (row.kind === 'input' && !!type && itemOf(type) === 'bytes');
  });
  const markup =
    row.kind === 'input' &&
    valuePorts.some(port => {
      const type = types.get(port.id);
      return type === 'record';
    });
  const container = treeContainer(row.kind);
  const error = draft ?? problem;
  const addChild = () => edit({ action: 'addTreeRow', parent: row.id });
  const move = (offset: number) => {
    if (parent)
      edit({ action: 'moveTreeRow', row: row.id, parent: parent.id, index: index + offset });
  };
  const remove = () => edit({ action: 'removeTreeRow', row: row.id });
  const portLabel = (port: TreePort) =>
    port.role === 'slot' ? t(`${K}.slot`, { name: port.label }) : t(`${K}.inputValue`);
  const checkSlots = (value: string) => {
    const parsed = treeTextSlots(value);
    if ('error' in parsed) return t(`${K}.${parsed.error}`, { position: parsed.position });
    return slotCount - valuePorts.length + parsed.names.length > TREE_SLOTS_MAX
      ? t(`${K}.limits.slots`)
      : null;
  };
  const checkNameMode = !row.wiredName && slotCount >= TREE_SLOTS_MAX;
  return (
    <div
      className={styles.row}
      data-node-canvas-layout-row
      data-bm-tree-row={row.id}
      data-bm-tree-depth={depth}
      data-bm-tree-selected={selected || undefined}
      data-bm-tree-dragging={dragging || undefined}
      data-bm-tree-error={!!error || undefined}
      onMouseDownCapture={() => select()}
      onMouseDown={e => {
        e.stopPropagation();
        if (!(e.target as HTMLElement).closest('button, textarea, input, [tabindex]')) select(true);
      }}
      onContextMenu={e => {
        if ((e.target as HTMLElement).closest('textarea, input')) return;
        if (readOnly || !parent) return;
        e.preventDefault();
        e.stopPropagation();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <div
        ref={anchor}
        className={styles.line}
        style={{ marginInlineStart: (depth - 1) * TREE_INDENT }}
        data-node-canvas-port-row
      >
        <div className={styles.outlineTools}>
          {parent && !readOnly ? (
            <RowButton
              label={t(`${K}.grip`)}
              className={styles.grip}
              tabIndex={-1}
              onMouseDown={e => {
                e.preventDefault();
                onGrip(e);
              }}
            >
              <LuGripVertical />
            </RowButton>
          ) : (
            <span className={styles.spacer} />
          )}
          {container && childCount > 0 ? (
            <RowButton
              label={t(folded ? `${K}.unfold` : `${K}.fold`)}
              aria-expanded={!folded}
              onClick={toggleFold}
            >
              {folded ? <LuChevronRight /> : <LuChevronDown />}
            </RowButton>
          ) : (
            <span className={styles.spacer} />
          )}
        </div>
        <div className={styles.name}>
          {!parent || !objectName ? (
            <span className={styles.index}>
              {parent ? (parent.perItem ? '[*]' : `[${index}]`) : t(`${K}.root`)}
            </span>
          ) : (
            <>
              {typedName && (
                <InlineField
                  value={row.name ?? ''}
                  label={t(`${K}.name`)}
                  disabled={readOnly}
                  onTyping={historyTyping}
                  editRequest={editRequest}
                  onChange={name => edit({ action: 'setTreeName', row: row.id, fields: { name } })}
                />
              )}
              {!typedName && <span className={styles.index}>{t(`${K}.fromWire`)}</span>}
              {!readOnly && (
                <RowButton
                  label={t(`${K}.nameFromWire`)}
                  reason={checkNameMode ? t(`${K}.limits.slots`) : undefined}
                  aria-pressed={!!row.wiredName}
                  data-bm-tree-name-mode
                  onClick={() =>
                    edit({
                      action: 'setTreeName',
                      row: row.id,
                      fields: {
                        wiredName: !row.wiredName,
                        nameMissing: row.wiredName
                          ? treeNameMissing(row)
                          : (row.nameMissing ?? 'fail'),
                      },
                    })
                  }
                >
                  <LuPlug aria-hidden />
                </RowButton>
              )}
            </>
          )}
        </div>
        <ChoiceChip
          label={
            <>
              {t(`${K}.kinds.${row.kind}`)} <LuChevronDown className={styles.chevron} aria-hidden />
            </>
          }
          choices={TREE_KINDS.filter(
            kind => (parent || treeContainer(kind)) && (kind !== 'input' || !inputKindUnavailable)
          ).map(kind => ({ value: kind, label: t(`${K}.kinds.${kind}`) }))}
          current={row.kind}
          hint={t(inputKindUnavailable ? `${K}.limits.slots` : `${K}.kind`)}
          data="tree-kind"
          tone="test"
          disabled={readOnly}
          openRequest={!typedName && !canEditValue ? editRequest : undefined}
          onPick={kind => edit({ action: 'setTreeKind', row: row.id, kind })}
        />
        <div className={styles.value} data-bm-tree-value>
          {row.kind === 'text' && (
            <InlineField
              value={String(row.value ?? '')}
              label={t(`${K}.value`)}
              disabled={readOnly}
              multiline
              onTyping={historyTyping}
              check={checkSlots}
              onDraft={setDraft}
              editRequest={!typedName ? editRequest : undefined}
              onChange={value => edit({ action: 'setTreeValue', row: row.id, fields: { value } })}
            />
          )}
          {row.kind === 'number' && (
            <ExactNumberField
              text={String(row.value ?? '')}
              label={t(`${K}.value`)}
              placeholder="0"
              disabled={readOnly}
              onTyping={historyTyping}
              onDraft={setDraft}
              check={text => (JSON_NUMBER.test(text) ? null : t(`${K}.numberProblem`))}
              editRequest={!typedName ? editRequest : undefined}
              onConfirm={value => edit({ action: 'setTreeValue', row: row.id, fields: { value } })}
            />
          )}
          {row.kind === 'bool' && (
            <EdgeChip
              role="switch"
              aria-checked={row.value === true}
              aria-label={t(`${K}.value`)}
              active={row.value === true}
              disabled={readOnly}
              className={styles.boolean}
              onClick={() =>
                edit({ action: 'setTreeValue', row: row.id, fields: { value: !row.value } })
              }
            >
              {t(row.value ? `${K}.true` : `${K}.false`)}
            </EdgeChip>
          )}
          {row.kind === 'input' && (
            <span className={styles.inputValue}>
              {valuePorts.map(port => types.get(port.id) ?? portLabel(port)).join(', ')}
              {markup && <HoverHint hint={() => t(`${K}.markup`)} />}
            </span>
          )}
          {row.kind === 'array' && (
            <EdgeChip
              active={row.perItem}
              aria-pressed={!!row.perItem}
              unavailable={readOnly || childCount !== 1}
              className={styles.perItem}
              onClick={() =>
                edit({ action: 'setTreeRule', row: row.id, fields: { perItem: !row.perItem } })
              }
            >
              {t(`${K}.perItem`)}
              <HoverHint
                hint={() => t(childCount === 1 ? `${K}.perItemHint` : `${K}.perItemNeedsChild`)}
              />
            </EdgeChip>
          )}
          {gathered > 0 && (
            <span className={styles.gathered} data-bm-tree-gathered={gathered}>
              +{gathered}
              <HoverHint hint={() => t(`${K}.gathered`, { count: gathered })} />
            </span>
          )}
        </div>
        <div className={styles.rules}>
          {bytes && (
            <ChoiceChip
              label={t(`${K}.bytes.${row.bytes ?? 'base64'}`)}
              choices={TREE_BYTES.map(value => ({ value, label: t(`${K}.bytes.${value}`) }))}
              current={row.bytes ?? 'base64'}
              data="tree-bytes"
              tone="quiet"
              disabled={readOnly}
              hint={t(`${K}.bytes.hint`)}
              onPick={value =>
                edit({ action: 'setTreeRule', row: row.id, fields: { bytes: value } })
              }
            />
          )}
          {objectName && row.wiredName && (
            <ChoiceChip
              label={t(`${K}.nameMissing.${treeNameMissing(row)}`)}
              choices={TREE_NAME_MISSING.map(value => ({
                value,
                label: t(`${K}.missing.${value}`),
              }))}
              current={treeNameMissing(row)}
              data="tree-name-missing"
              tone="quiet"
              disabled={readOnly}
              hint={t(`${K}.nameMissing.hint`)}
              onPick={value =>
                edit({ action: 'setTreeRule', row: row.id, fields: { nameMissing: value } })
              }
            />
          )}
          {valuePorts.length > 0 && (
            <ChoiceChip
              label={t(`${K}.missing.${row.missing ?? 'fail'}`)}
              choices={TREE_MISSING.map(value => ({ value, label: t(`${K}.missing.${value}`) }))}
              current={row.missing ?? 'fail'}
              data="tree-missing"
              tone="quiet"
              disabled={readOnly}
              hint={t(`${K}.missing.hint`)}
              onPick={value =>
                edit({
                  action: 'setTreeRule',
                  row: row.id,
                  fields: {
                    missing: value,
                    ...(row.wiredName ? { nameMissing: treeNameMissing(row) } : {}),
                  },
                })
              }
            />
          )}
        </div>
        {!readOnly && (
          <div className={styles.rowActions}>
            {container && (
              <RowButton
                label={t(`${K}.addChild`)}
                reason={addChildProblem}
                onClick={addChild}
                data-bm-tree-add="child"
              >
                <LuPlus />
              </RowButton>
            )}
            {parent && (
              <>
                <RowButton
                  label={t(`${K}.addSibling`)}
                  reason={addSiblingProblem}
                  onClick={() => edit({ action: 'addTreeRow', parent: parent.id, after: row.id })}
                  data-bm-tree-add="sibling"
                >
                  <LuListPlus />
                </RowButton>
                <RowButton label={t(`${K}.remove`)} onClick={remove}>
                  <LuX />
                </RowButton>
                <RowButton
                  label={t(`${K}.rowMenu`)}
                  aria-expanded={menu !== null}
                  onClick={e => setMenu(e.currentTarget)}
                >
                  <LuEllipsis />
                </RowButton>
              </>
            )}
          </div>
        )}
      </div>
      {error && (
        <div className={styles.problem}>
          <LuCircleAlert aria-hidden />
          {error}
        </div>
      )}
      {parent && menu && (
        <ContextMenu
          anchorEl={menu instanceof HTMLElement ? menu : virtualAnchor(menu)}
          open
          onClose={() => setMenu(null)}
        >
          <ContextMenu.Item
            label={t(`${K}.duplicate`)}
            disabled={!!duplicateProblem}
            hint={duplicateProblem}
            onAction={() => edit({ action: 'duplicateTreeRow', row: row.id })}
          />
          <ContextMenu.Item label={t(`${K}.up`)} disabled={index === 0} onAction={() => move(-1)} />
          <ContextMenu.Item
            label={t(`${K}.down`)}
            disabled={index + 1 >= siblingCount}
            onAction={() => move(1)}
          />
          <ContextMenu.Item label={t(`${K}.remove`)} onAction={remove} />
        </ContextMenu>
      )}
    </div>
  );
}

function RowButton({
  label,
  reason,
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; reason?: string }) {
  return (
    <EdgeChip
      aria-label={label}
      unavailable={!!reason}
      className={`${styles.button} ${className ?? ''}`}
      {...props}
    >
      {children}
      <HoverHint hint={() => reason ?? label} />
    </EdgeChip>
  );
}
