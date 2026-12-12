import { useEffect, useRef, useState, type MouseEvent, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import {
  LuChevronDown,
  LuChevronRight,
  LuCircleAlert,
  LuEllipsis,
  LuGripVertical,
  LuInfo,
  LuListPlus,
  LuPlus,
  LuX,
} from 'react-icons/lu';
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
import { WireDropCell, WireSource } from '@features/node-canvas/components/wire-cell';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { nodeTitle, outputLabel } from '../nodes/node-look';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import { ExactNumberField } from '@ui/controls/number-field/exact-number-field';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { InlineField } from '@ui/controls/inline-field/inline-field';
import { historyTyping } from '@/bitsmixer/stores/history';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import type { TreeEdit } from '@/bitsmixer/stores/tree-edits';
import { ChoiceChip } from '../check/choice-chip';
import { useTreeByteHint } from './use-tree-byte-hint';
import styles from './tree-node.module.scss';

export const TREE_WORDS = 'tools.bitsmixer.nodes.treeBuilder';
export const TREE_ROW_ATTRIBUTE = 'data-bm-tree-row';
export const TREE_INDENT = 14;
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
  const [menu, setMenu] = useState<HTMLElement | { x: number; y: number } | null>(null);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [valueDraft, setValueDraft] = useState<string | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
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
  const checkSlots = (cell: 'name' | 'value', value: string) => {
    const issue = treeCellProblem(value, cell, objectName, !!row.wiredName, !!row.wiredValue);
    return issue ? t(K + '.' + issue.key, issue) : null;
  };
  const unwire = (cell: 'name' | 'value') => edit({ action: 'unwireTreeCell', row: row.id, cell });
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
          <ChoiceChip
            label={
              <>
                {t(K + '.kinds.' + row.kind)}{' '}
                <LuChevronDown className={styles.chevron} aria-hidden />
              </>
            }
            choices={TREE_KINDS.filter(kind => parent || treeContainer(kind)).map(kind => ({
              value: kind,
              label: t(K + '.kinds.' + kind),
            }))}
            current={row.kind}
            hint={t(K + '.kind')}
            data="tree-kind"
            tone="kind"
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
            <EdgeChip
              role="switch"
              aria-checked={row.value === true}
              aria-label={t(K + '.value')}
              active={row.value === true}
              disabled={readOnly}
              className={styles.boolean}
              onClick={() =>
                edit({ action: 'setTreeValue', row: row.id, fields: { value: !row.value } })
              }
            >
              {t(row.value ? K + '.true' : K + '.false')}
            </EdgeChip>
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
                hint={() => t(childCount === 1 ? `${K}.perItemHint` : `${K}.perItemNeedsChild`)}
              />
            </EdgeChip>
          )}
        </WireDropCell>
        {!readOnly && (
          <div className={styles.rowActions} data-open={!!menu || undefined}>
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
                  buttonRef={menuButton}
                  data-bm-tree-row-menu
                  aria-expanded={menu !== null}
                  onClick={e => setMenu(e.currentTarget)}
                >
                  <LuEllipsis />
                </RowButton>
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
              {valueType === 'record' && <HoverHint hint={() => t(K + '.markup')} />}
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
          <ContextMenu.Surface>
            <div
              className={styles.rowMenu}
              // Its keys; the menu takes the rest (Tab moves through the buttons and closes the
              // menu from the last one)
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  setMenu(null);
                  menuButton.current?.focus();
                } else if (event.key === 'Enter' && event.target instanceof HTMLButtonElement) {
                  event.preventDefault();
                  event.target.click();
                } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  // The arrows move through the buttons that can be used, wrapping
                  const buttons = [
                    ...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'),
                  ];
                  const at = buttons.indexOf(event.target as HTMLButtonElement);
                  const step = event.key === 'ArrowDown' ? 1 : -1;
                  const to = at < 0 ? (step > 0 ? 0 : buttons.length - 1) : at + step;
                  event.preventDefault();
                  buttons[(to + buttons.length) % buttons.length]?.focus();
                }
              }}
            >
              {[
                {
                  label: t(K + '.duplicate'),
                  action: () => edit({ action: 'duplicateTreeRow', row: row.id }),
                  unavailable: !!duplicateProblem,
                  disabled: false,
                  hint: duplicateProblem,
                },
                { label: t(K + '.up'), action: () => move(-1), disabled: index === 0 },
                {
                  label: t(K + '.down'),
                  action: () => move(1),
                  disabled: index + 1 >= siblingCount,
                },
                { label: t(K + '.remove'), action: remove },
              ].map(({ label, action, disabled, hint, unavailable }, index) => (
                <button
                  type="button"
                  key={label}
                  autoFocus={index === 0}
                  disabled={disabled}
                  title={hint}
                  aria-disabled={unavailable || undefined}
                  onClick={() => {
                    setMenu(null);
                    action();
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </ContextMenu.Surface>
        </ContextMenu>
      )}
    </div>
  );
}

interface TreeSourceLabel {
  title: string;
  portLabel?: string;
}

function treeSourceLabel(
  state: ReturnType<typeof useSheetStore.getState>,
  node: string,
  port: string
): TreeSourceLabel | null {
  const edge = state.edges.find(wire => wire.to.node === node && wire.to.port === port);
  const source = state.nodes.find(candidate => candidate.id === edge?.from.node);
  if (!source || !edge) return null;
  const title = nodeTitle(source);
  const label = outputLabel(source, edge.from.port);
  return { title, ...(label !== title && { portLabel: label }) };
}

function ByteHint({ text }: { text: string }) {
  return (
    <span className={styles.byteHint} data-bm-tree-byte-hint aria-label={text} tabIndex={0}>
      <LuInfo aria-hidden />
      <HoverHint hint={() => text} />
    </span>
  );
}

interface WiredCellProps {
  word: 'key' | 'value';
  value?: string;
  source: TreeSourceLabel;
  label: string;
  disabled: boolean;
  multiline?: boolean;
  editRequest?: number;
  check: (text: string) => string | null;
  onDraft: (problem: string | null) => void;
  onChange: (text: string) => void;
  onUnwire: () => void;
  unwireLabel: string;
}

function WiredCell({
  word,
  value,
  source,
  label,
  disabled,
  multiline,
  editRequest,
  check,
  onDraft,
  onChange,
  onUnwire,
  unwireLabel,
}: WiredCellProps) {
  const { t } = useTranslation();
  const token = '$' + '{' + word + '}';
  const text = value ?? token;
  const match = [...text.matchAll(/\$\$\{|\$\{[^}]*\}/g)].find(part => part[0] === token);
  const prefix = match ? text.slice(0, match.index) : text;
  const suffix = match ? text.slice(match.index + token.length) : '';
  const [prefixProblem, setPrefixProblem] = useState<string | null>(null);
  const [suffixProblem, setSuffixProblem] = useState<string | null>(null);
  useEffect(() => onDraft(prefixProblem ?? suffixProblem), [onDraft, prefixProblem, suffixProblem]);
  useEffect(() => () => onDraft(null), [onDraft]);
  return (
    <div className={styles.wiredCell} data-word={word}>
      <div className={styles.prefix} data-empty={!prefix || undefined}>
        <InlineField
          value={prefix}
          compact
          label={t(K + '.beforeSource', { label })}
          disabled={disabled}
          multiline={multiline}
          fixedHeight
          editRequest={editRequest}
          onTyping={historyTyping}
          check={part =>
            part.endsWith('$') ? t(K + '.escapedSource') : check(part + token + suffix)
          }
          onDraft={setPrefixProblem}
          onChange={part => onChange(part + token + suffix)}
        />
      </div>
      <WireSource
        label={source.title}
        portLabel={source.portLabel}
        unwireLabel={unwireLabel}
        onUnwire={disabled ? undefined : onUnwire}
      />
      <div className={styles.suffix} data-empty={!suffix || undefined}>
        <InlineField
          value={suffix}
          compact
          label={t(K + '.afterSource', { label })}
          disabled={disabled}
          multiline={multiline}
          fixedHeight
          onTyping={historyTyping}
          check={part => check(prefix + token + part)}
          onDraft={setSuffixProblem}
          onChange={part => onChange(prefix + token + part)}
        />
      </div>
    </div>
  );
}

function RowButton({
  label,
  reason,
  buttonRef,
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  reason?: string;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <EdgeChip
      ref={buttonRef}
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
