import { useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import { LuChevronDown, LuChevronRight, LuInfo, LuListPlus, LuPlus, LuX } from 'react-icons/lu';
import {
  JSON_NUMBER,
  TREE_BYTES,
  TREE_KINDS,
  TREE_MISSING,
  TREE_NAME_MISSING,
  treeContainer,
  treeNameMissing,
  treeKeyUsesValue,
  treeShowsRules,
  treeCellProblem,
  type TreeRowPosition,
} from '@shared/tools/bitsmixer/projection/tree-rows';
import { foldAnchor } from '@features/node-canvas/geometry/row-anchors';
import { WireDropCell } from '@features/node-canvas/components/wire-cell';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import { ExactNumberField } from '@ui/controls/number-field/exact-number-field';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { InlineField } from '@ui/controls/inline-field/inline-field';
import { historyTyping } from '@/bitsmixer/stores/history';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import type { TreeEdit } from '@/bitsmixer/stores/tree-edits';
import { ChoiceChip } from '../check/choice-chip';
import {
  RowButton,
  RowChoice,
  rowClasses,
  RowGrip,
  RowProblem,
  RowSwitch,
  useRowMenu,
} from '../tree/row-parts';
import { useTreeByteHint } from './use-tree-byte-hint';
import styles from './tree-node.module.scss';
import { TREE_INDENT, TREE_WORDS } from './row-constants';
import { treeSourceLabel } from './source-label';
import { WiredCell } from './wired-cell';

const K = TREE_WORDS;

interface TreeRowProps {
  position: TreeRowPosition;
  anchors: ReadonlyMap<string, React.RefObject<HTMLElement | null>>;
  folded: boolean;
  selected: boolean;
  dragging: boolean;
  readOnly: boolean;
  childCount: number;
  siblingCount: number;
  nodeId: string;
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
  anchors,
  folded,
  selected,
  dragging,
  readOnly,
  childCount,
  siblingCount,
  nodeId,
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
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [valueDraft, setValueDraft] = useState<string | null>(null);
  const objectName = parent?.kind === 'object';
  const showRules = treeShowsRules(position);
  const keyAnchor = anchors.get(row.id + ':name');
  const valueAnchor = anchors.get(row.id + ':value');
  const foldedAnchor = anchors.get(foldAnchor(row.id));
  const canEditValue = row.wiredValue || row.kind === 'text' || row.kind === 'number';
  const valueType = types.get(row.id + ':value');
  const keyType = types.get(row.id + ':name');
  const inChain = useOpenChain(s => s.levels.length > 0);
  const settlingBytes = row.bytesPending && !inChain;
  const plainHint = !row.bytesPending && row.bytes !== 'text';
  const bytes =
    keyType === 'bytes' || valueType === 'bytes' || (!!valueType && itemOf(valueType) === 'bytes');
  const keyHint = useTreeByteHint(
    nodeId,
    row.id + ':name',
    row.wiredName === true && keyType === 'bytes'
  );
  const valueHint = useTreeByteHint(
    nodeId,
    row.id + ':value',
    row.wiredValue === true && valueType === 'bytes'
  );
  const pendingContent = row.bytesPending?.role === 'name' ? keyHint : valueHint;
  const container = treeContainer(row.kind);
  const keySource = useSheetStore(useShallow(s => treeSourceLabel(s, nodeId, row.id + ':name')));
  const valueSource = useSheetStore(useShallow(s => treeSourceLabel(s, nodeId, row.id + ':value')));
  const error = nameDraft ?? valueDraft ?? problem;
  const addChild = () => edit({ action: 'addTreeRow', parent: row.id });
  const move = (offset: number) => {
    if (parent)
      edit({ action: 'moveTreeRow', row: row.id, parent: parent.id, index: index + offset });
  };
  const remove = () => edit({ action: 'removeTreeRow', row: row.id });
  const menu = useRowMenu(
    [
      {
        label: t(K + '.duplicate'),
        action: () => edit({ action: 'duplicateTreeRow', row: row.id }),
        reason: duplicateProblem,
      },
      { label: t(K + '.up'), action: () => move(-1), disabled: index === 0 },
      { label: t(K + '.down'), action: () => move(1), disabled: index + 1 >= siblingCount },
      { label: t(K + '.remove'), action: remove },
    ],
    t(`${K}.rowMenu`)
  );
  const checkSlots = (cell: 'name' | 'value', value: string) => {
    const issue = treeCellProblem(value, cell, objectName, !!row.wiredName, !!row.wiredValue);
    return issue ? t(K + '.' + issue.key, issue) : null;
  };
  const unwire = (cell: 'name' | 'value') => edit({ action: 'unwireTreeCell', row: row.id, cell });
  const itemHint = () => t(childCount === 1 ? `${K}.perItemHint` : `${K}.perItemNeedsChild`);
  return (
    <div
      data-node-control
      className={rowClasses.row}
      data-node-canvas-layout-row
      data-bm-tree-row={row.id}
      data-bm-tree-depth={depth}
      data-bm-tree-selected={selected || undefined}
      data-bm-tree-dragging={dragging || undefined}
      data-row-selected={selected || undefined}
      data-row-dragging={dragging || undefined}
      data-bm-tree-error={!!error || undefined}
      onMouseDownCapture={() => select()}
      onMouseDown={e => {
        e.stopPropagation();
        if (!(e.target as HTMLElement).closest('button, textarea, input, [tabindex]')) select(true);
      }}
      onContextMenu={e => {
        if ((e.target as HTMLElement).closest('textarea, input')) return;
        if (readOnly || !parent) return;
        menu.openAt(e);
      }}
    >
      <div className={styles.line} style={{ marginInlineStart: (depth - 1) * TREE_INDENT }}>
        <div className={styles.outlineTools} data-node-canvas-port-row>
          {foldedAnchor && (
            <span
              className={styles.cellAnchor}
              data-anchor={keyAnchor ? 'value' : 'center'}
              ref={foldedAnchor}
            />
          )}
          {parent && !readOnly ? (
            <RowGrip label={t(`${K}.grip`)} onGrip={onGrip} />
          ) : (
            <span className={rowClasses.spacer} />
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
            <span className={rowClasses.spacer} />
          )}
        </div>
        {objectName && (
          <span className={styles.keyMeasure} aria-hidden>
            <span
              className={styles.keySizer}
              data-tree-key-width
              data-key-source={
                row.wiredName
                  ? '◂ ' +
                    (keySource
                      ? [keySource.title, keySource.portLabel].filter(Boolean).join(' · ')
                      : t(K + '.fromWire'))
                  : undefined
              }
              data-key-text={row.wiredName ? (row.keyText ?? '').replace('${key}', '') : row.name}
            />
          </span>
        )}
        <WireDropCell
          className={styles.name}
          target={objectName ? 'name' : undefined}
          hint={objectName ? t(K + '.dropKey') : undefined}
        >
          {keyAnchor && (
            <span
              className={styles.cellAnchor}
              data-anchor={foldedAnchor || (valueAnchor && !showRules) ? 'key' : 'center'}
              ref={keyAnchor}
            />
          )}
          {!objectName ? (
            <span className={styles.index}>
              {parent ? (parent.perItem ? '[*]' : '[' + index + ']') : t(K + '.root')}
            </span>
          ) : row.wiredName ? (
            <WiredCell
              word="key"
              value={row.keyText}
              label={t(K + '.name')}
              source={keySource ?? { title: t(K + '.fromWire') }}
              disabled={readOnly}
              editRequest={editRequest}
              check={value => checkSlots('name', value)}
              onDraft={setNameDraft}
              onChange={keyText =>
                edit({ action: 'setTreeName', row: row.id, fields: { keyText } })
              }
              onUnwire={() => unwire('name')}
              unwireLabel={t(K + '.unwireKey')}
            />
          ) : (
            <InlineField
              value={row.name ?? ''}
              label={t(K + '.name')}
              disabled={readOnly}
              onTyping={historyTyping}
              editRequest={editRequest}
              check={value => checkSlots('name', value)}
              onDraft={setNameDraft}
              onChange={name => edit({ action: 'setTreeName', row: row.id, fields: { name } })}
            />
          )}
        </WireDropCell>
        {row.wiredValue ? (
          <span className={styles.wiredKind}>{valueType || t(K + '.fromWire')}</span>
        ) : (
          <RowChoice
            label={t(K + '.kinds.' + row.kind)}
            choices={TREE_KINDS.filter(kind => parent || treeContainer(kind)).map(kind => ({
              value: kind,
              label: t(K + '.kinds.' + kind),
            }))}
            current={row.kind}
            hint={t(K + '.kind')}
            data="tree-kind"
            disabled={readOnly}
            openRequest={!objectName && !canEditValue ? editRequest : undefined}
            onPick={kind => edit({ action: 'setTreeKind', row: row.id, kind })}
          />
        )}
        <WireDropCell
          className={styles.value}
          target={parent ? 'value' : undefined}
          hint={parent ? t(K + '.dropValue') : undefined}
        >
          {valueAnchor && !showRules && (
            <span
              className={styles.cellAnchor}
              data-anchor={keyAnchor ? 'value' : 'center'}
              ref={valueAnchor}
            />
          )}
          {row.wiredValue ? (
            <WiredCell
              word="value"
              value={row.valueText}
              label={t(K + '.value')}
              source={valueSource ?? { title: t(K + '.fromWire') }}
              disabled={readOnly}
              multiline
              editRequest={!objectName ? editRequest : undefined}
              check={value => checkSlots('value', value)}
              onDraft={setValueDraft}
              onChange={valueText =>
                edit({ action: 'setTreeValue', row: row.id, fields: { valueText } })
              }
              onUnwire={() => unwire('value')}
              unwireLabel={t(K + '.unwireValue')}
            />
          ) : row.kind === 'text' ? (
            <InlineField
              value={String(row.value ?? '')}
              placeholder={t(K + '.empty')}
              fixedHeight
              label={t(K + '.value')}
              disabled={readOnly}
              multiline
              onTyping={historyTyping}
              check={value => checkSlots('value', value)}
              onDraft={setValueDraft}
              editRequest={!objectName ? editRequest : undefined}
              onChange={value => edit({ action: 'setTreeValue', row: row.id, fields: { value } })}
            />
          ) : row.kind === 'number' ? (
            <ExactNumberField
              text={String(row.value ?? '')}
              label={t(K + '.value')}
              placeholder="0"
              disabled={readOnly}
              onTyping={historyTyping}
              onDraft={setValueDraft}
              check={text => (JSON_NUMBER.test(text) ? null : t(K + '.numberProblem'))}
              editRequest={!objectName ? editRequest : undefined}
              onConfirm={value => edit({ action: 'setTreeValue', row: row.id, fields: { value } })}
            />
          ) : row.kind === 'bool' ? (
            <RowSwitch
              on={row.value === true}
              label={t(K + '.value')}
              word={t(row.value ? K + '.true' : K + '.false')}
              disabled={readOnly}
              onChange={value => edit({ action: 'setTreeValue', row: row.id, fields: { value } })}
            />
          ) : null}
          {!row.wiredValue && row.kind === 'array' && (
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
                kind="both"
                stateHint={() => (childCount !== 1 ? itemHint() : null)}
                hint={itemHint}
              />
            </EdgeChip>
          )}
        </WireDropCell>
        {!readOnly && (
          <div
            className={`${rowClasses.actions} ${styles.rowActions}`}
            data-open={menu.isOpen || undefined}
          >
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
                {menu.menuButton({ 'data-bm-tree-row-menu': true })}
              </>
            )}
          </div>
        )}
        {showRules && (
          <div className={styles.details} data-bm-tree-rules>
            {valueAnchor && (
              <span className={styles.cellAnchor} data-anchor="center" ref={valueAnchor} />
            )}
            <div className={styles.rules}>
              {valueType === 'record' && <HoverHint kind="help" hint={() => t(K + '.markup')} />}
              {settlingBytes ? (
                <span className={styles.byteHint} data-bm-tree-bytes-pending>
                  {t(
                    K +
                      (pendingContent === 'binary'
                        ? '.bytes.detectedBase64'
                        : pendingContent
                          ? '.bytes.detectedText'
                          : '.bytes.detect')
                  )}
                </span>
              ) : (
                (bytes || row.bytesPending) && (
                  <ChoiceChip
                    label={t(`${K}.bytes.${row.bytesPending ? 'detect' : (row.bytes ?? 'base64')}`)}
                    choices={TREE_BYTES.map(value => ({ value, label: t(`${K}.bytes.${value}`) }))}
                    current={row.bytesPending ? null : (row.bytes ?? 'base64')}
                    data="tree-bytes"
                    tone="quiet"
                    disabled={readOnly}
                    hint={t(`${K}.bytes.hint`)}
                    onPick={value =>
                      edit({ action: 'setTreeRule', row: row.id, fields: { bytes: value } })
                    }
                  />
                )
              )}
              {(valueHint === 'json' || (valueHint === 'text' && plainHint)) && (
                <ByteHint
                  text={t(K + (valueHint === 'json' ? '.bytes.jsonHint' : '.bytes.textHint'))}
                />
              )}
              {objectName && (row.wiredName || treeKeyUsesValue(row)) && (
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
              {(keyHint === 'json' || (keyHint === 'text' && plainHint)) && (
                <ByteHint
                  text={t(K + (keyHint === 'json' ? '.bytes.jsonHint' : '.bytes.keyTextHint'))}
                />
              )}
              {row.wiredValue && (
                <ChoiceChip
                  label={t(K + '.valueMissing', {
                    rule: t(K + '.missing.' + (row.missing ?? 'fail')),
                  })}
                  choices={TREE_MISSING.map(value => ({
                    value,
                    label: t(`${K}.missing.${value}`),
                  }))}
                  current={row.missing ?? 'fail'}
                  data="tree-missing"
                  tone="quiet"
                  disabled={readOnly}
                  hint={t(`${K}.missing.hint`)}
                  onPick={value =>
                    edit({ action: 'setTreeRule', row: row.id, fields: { missing: value } })
                  }
                />
              )}
            </div>
          </div>
        )}
      </div>
      {error && <RowProblem>{error}</RowProblem>}
      {parent && menu.menu}
    </div>
  );
}

function ByteHint({ text }: { text: string }) {
  return (
    <span className={styles.byteHint} data-bm-tree-byte-hint aria-label={text} tabIndex={0}>
      <LuInfo aria-hidden />
      <HoverHint kind="state" hint={() => text} />
    </span>
  );
}
