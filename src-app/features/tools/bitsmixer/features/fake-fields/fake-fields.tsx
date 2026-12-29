/**
 * Fake data's fields on its node: a row each, made of the Tree node's parts (tree/row-parts.tsx),
 * and all of them one parameter's text (projection/fake-fields.ts). The engine checks what is
 * typed; the field it refuses says why, at its row.
 */
import { memo, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlus } from 'react-icons/lu';
import {
  editFakeFields,
  FAKE_FIELDS_MAX,
  FAKE_KINDS,
  fakeSetting,
  fakeSettingText,
  itemsSetting,
  numberSetting,
  readFakeFields,
  writeFakeFields,
  type FakeField,
  type FakeFieldEdit,
} from '@shared/tools/bitsmixer/projection/fake-fields';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { useRowDrag } from '@features/node-canvas/geometry/use-row-drag';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { InlineField } from '@ui/controls/inline-field/inline-field';
import { TextField } from '@ui/controls/text-field/text-field';
import { flushHistory, historyTyping } from '@/bitsmixer/stores/history';
import { useShownReadOnly } from '@/bitsmixer/stores/open-chain';
import { ChoiceChip } from '../check/choice-chip';
import { useNodeError } from '../nodes/use-node-error';
import {
  RowChoice,
  rowClasses,
  RowDropLine,
  RowGrip,
  RowProblem,
  RowSwitch,
  useRowMenu,
} from '../tree/row-parts';
import styles from './fake-fields.module.scss';

const K = 'tools.bitsmixer.nodes.fakeFields';
const ROW_ATTRIBUTE = 'data-bm-fake-field';
const NAME_PARTS = ['full', 'first', 'last'] as const;
const IP_VERSIONS = ['4', '6'] as const;

interface FakeFieldsProps {
  nodeId: string;
  value: string;
  label: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

export function FakeFields({ nodeId, value, label, disabled, onChange }: FakeFieldsProps) {
  const { t } = useTranslation();
  const readOnly = useShownReadOnly() || disabled;
  const fields = useMemo(() => readFakeFields(value), [value]);
  const current = useRef({ fields, onChange });
  current.current = { fields, onChange };
  const listRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [naming, setNaming] = useState<number | null>(null);
  // Asked once: a row that an undo brings back doesn't take the focus again
  useEffect(() => {
    if (naming !== null) setNaming(null);
  }, [naming]);
  const error = useNodeError(nodeId);
  const refused = Number(error?.values.fieldRef);

  // One for every row: they are drawn again only when their own field changes
  const edit = useMemo(
    () => (change: FakeFieldEdit) => {
      const { fields, onChange } = current.current;
      const next = fields && editFakeFields(fields, change);
      if (!next) return;
      onChange(writeFakeFields(next.fields));
      // What is typed ends its own step; a pick is one
      if (change.action !== 'name' && change.action !== 'set') flushHistory();
      const { selected } = next;
      if (selected === undefined) return;
      setSelected(selected);
      if (change.action !== 'move') setNaming(selected);
    },
    []
  );
  const drag = useRowDrag<number>(
    listRef,
    ROW_ATTRIBUTE,
    (row, boxes, point) => {
      const from = boxes.findIndex(box => box.id === row);
      const hit = boxes.findIndex(box => point.y < box.rect.bottom);
      const over = hit < 0 ? boxes.length - 1 : hit;
      if (from < 0 || over === from) return null;
      const { rect } = boxes[over];
      const after = point.y >= rect.top + rect.height / 2;
      const place = over + (after ? 1 : 0);
      return {
        target: place > from ? place - 1 : place,
        edge: after ? rect.bottom : rect.top,
      };
    },
    (row, index) => edit({ action: 'move', id: Number(row), index })
  );
  const startDrag = useRef(drag.start);
  startDrag.current = drag.start;
  const grip = useMemo(
    () => (id: number, event: MouseEvent) => startDrag.current(String(id), event),
    []
  );

  if (!fields)
    return <TextField value={value} label={label} lines disabled={readOnly} onChange={onChange} />;
  const full = fields.length >= FAKE_FIELDS_MAX;
  return (
    <div className={styles.fields} data-bm-fake-fields={fields.length}>
      <div
        ref={listRef}
        className={styles.list}
        onWheel={e => {
          const { scrollHeight, clientHeight } = e.currentTarget;
          if (!e.ctrlKey && !e.metaKey && scrollHeight > clientHeight) e.stopPropagation();
        }}
        onKeyDownCapture={e => {
          const by = isShortcut(e, 'tree.up') ? -1 : isShortcut(e, 'tree.down') ? 1 : 0;
          const index = fields.findIndex(field => field.id === selected) + by;
          if (!by || readOnly || selected === null || !fields[index]) return;
          if (e.target instanceof Element && e.target.closest('textarea, input')) return;
          e.preventDefault();
          e.stopPropagation();
          edit({ action: 'move', id: selected, index });
        }}
      >
        {fields.map(field => (
          <FieldRow
            key={field.id}
            field={field}
            selected={field.id === selected}
            dragging={drag.state?.row === String(field.id)}
            readOnly={readOnly}
            full={full}
            problem={error && refused === field.id ? errorText(error) : undefined}
            naming={naming === field.id}
            edit={edit}
            select={setSelected}
            grip={grip}
          />
        ))}
        {drag.state?.lineY != null && <RowDropLine top={drag.state.lineY} data-bm-fake-drop />}
      </div>
      {!readOnly && (
        <div className={styles.add}>
          <ChoiceChip
            label={
              <span className={styles.addLabel}>
                <LuPlus aria-hidden /> {t(`${K}.add`)}
              </span>
            }
            choices={FAKE_KINDS.map(kind => ({
              value: kind,
              label: t(`${K}.kinds.${kind}`),
              disabled: full,
              hint: full ? t(`${K}.full`, { max: FAKE_FIELDS_MAX }) : undefined,
            }))}
            current={null}
            data="fake-add"
            tone="kind"
            onPick={kind => edit({ action: 'add', kind })}
          />
        </div>
      )}
    </div>
  );
}

interface FieldRowProps {
  field: FakeField;
  selected: boolean;
  dragging: boolean;
  readOnly: boolean;
  full: boolean;
  problem?: string;
  /** The name is to be typed in now */
  naming: boolean;
  edit: (change: FakeFieldEdit) => void;
  select: (id: number) => void;
  grip: (id: number, event: MouseEvent) => void;
}

const FieldRow = memo(function FieldRow({
  field,
  selected,
  dragging,
  readOnly,
  full,
  problem,
  naming,
  edit,
  select,
  grip,
}: FieldRowProps) {
  const { t } = useTranslation();
  const { id, name, kind } = field;
  const menu = useRowMenu(
    [
      {
        label: t(`${K}.duplicate`),
        action: () => edit({ action: 'duplicate', id }),
        reason: full ? t(`${K}.full`, { max: FAKE_FIELDS_MAX }) : undefined,
      },
      { label: t(`${K}.delete`), action: () => edit({ action: 'remove', id }) },
    ],
    t(`${K}.menu`)
  );
  const set = (key: string, value: string | number | boolean | string[]) =>
    edit({ action: 'set', id, key, value });
  const pick = (key: string, value: string | number | boolean) => {
    set(key, value);
    flushHistory();
  };
  const typed = (key: string, width?: 'short' | 'day', hint?: string) => (
    <Setting
      label={t(`${K}.settings.${key}`)}
      hint={hint}
      width={width}
      value={fakeSettingText(field, key)}
      disabled={readOnly}
      onChange={text => set(key, kind === 'date' ? text.trim() : numberSetting(text))}
    />
  );
  return (
    <div
      data-node-control
      className={rowClasses.row}
      {...{ [ROW_ATTRIBUTE]: id }}
      data-row-selected={selected || undefined}
      data-row-dragging={dragging || undefined}
      data-bm-fake-problem={!!problem || undefined}
      onMouseDownCapture={() => select(id)}
      onFocusCapture={() => select(id)}
      onMouseDown={e => e.stopPropagation()}
      onContextMenu={e => {
        if (readOnly || (e.target as HTMLElement).closest('textarea, input')) return;
        menu.openAt(e);
      }}
    >
      <div className={styles.line}>
        {readOnly ? (
          <span className={rowClasses.spacer} />
        ) : (
          <RowGrip label={t(`${K}.grip`)} onGrip={event => grip(id, event)} />
        )}
        <InlineField
          value={name}
          label={t(`${K}.name`)}
          placeholder={t(`${K}.noName`)}
          disabled={readOnly}
          onTyping={historyTyping}
          editRequest={naming ? id : undefined}
          selectOnRequest
          onChange={text => edit({ action: 'name', id, name: text })}
        />
        <RowChoice
          label={t(`${K}.kinds.${kind}`)}
          choices={FAKE_KINDS.map(value => ({ value, label: t(`${K}.kinds.${value}`) }))}
          current={kind}
          hint={t(`${K}.kind`)}
          data="fake-kind"
          disabled={readOnly}
          onPick={value => edit({ action: 'kind', id, kind: value })}
        />
        <div className={styles.beside}>
          {kind === 'name' && (
            <RowChoice
              label={t(`${K}.parts.${fakeSettingText(field, 'part')}`)}
              choices={NAME_PARTS.map(value => ({ value, label: t(`${K}.parts.${value}`) }))}
              current={NAME_PARTS.find(part => part === fakeSetting(field, 'part')) ?? null}
              data="fake-part"
              disabled={readOnly}
              onPick={value => pick('part', value)}
            />
          )}
          {kind === 'ip' && (
            <RowChoice
              label={t(`${K}.version`, { version: fakeSettingText(field, 'version') })}
              choices={IP_VERSIONS.map(value => ({
                value,
                label: t(`${K}.version`, { version: value }),
              }))}
              current={IP_VERSIONS.find(v => v === fakeSettingText(field, 'version')) ?? null}
              data="fake-version"
              disabled={readOnly}
              onPick={value => pick('version', Number(value))}
            />
          )}
          {kind === 'bool' && typed('percent', 'short')}
          {kind === 'words' && typed('count', 'short')}
        </div>
        {typed('empty', 'short', t(`${K}.emptyHint`))}
        {!readOnly && (
          <div className={rowClasses.actions} data-open={menu.isOpen || undefined}>
            {menu.menuButton({ 'data-bm-fake-menu': true })}
          </div>
        )}
      </div>
      {kind === 'row' && (
        <div className={styles.under}>
          {typed('first')}
          {typed('step')}
        </div>
      )}
      {kind === 'number' && (
        <div className={styles.under}>
          {typed('from')}
          {typed('to')}
          {typed('decimals', 'short')}
        </div>
      )}
      {kind === 'date' && (
        <div className={styles.under}>
          {typed('from', 'day')}
          {typed('to', 'day')}
          <RowSwitch
            on={fakeSetting(field, 'time') === true}
            label={t(`${K}.time`)}
            word={t(`${K}.time`)}
            disabled={readOnly}
            onChange={on => pick('time', on)}
          />
        </div>
      )}
      {kind === 'oneOf' && (
        <div className={styles.under}>
          <Setting
            label={t(`${K}.settings.items`)}
            value={fakeSettingText(field, 'items')}
            placeholder={t(`${K}.itemsPlaceholder`)}
            lines
            disabled={readOnly}
            onChange={text => set('items', itemsSetting(text))}
          />
        </div>
      )}
      {kind === 'pattern' && (
        <div className={styles.under}>
          <Setting
            label={t(`${K}.settings.pattern`)}
            hint={t(`${K}.patternHint`)}
            value={fakeSettingText(field, 'pattern')}
            disabled={readOnly}
            onChange={text => set('pattern', text)}
          />
        </div>
      )}
      {problem && <RowProblem>{problem}</RowProblem>}
      {menu.menu}
    </div>
  );
});

/** A setting that is typed: its word, then its field */
function Setting({
  label,
  hint,
  width,
  value,
  placeholder,
  lines = false,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  width?: 'short' | 'day';
  value: string;
  placeholder?: string;
  /** Several lines: Enter starts the next one */
  lines?: boolean;
  disabled: boolean;
  onChange: (text: string) => void;
}) {
  return (
    <span className={styles.setting} data-width={width} data-lines={lines || undefined}>
      <span className={styles.word}>
        {label}
        {hint && <HoverHint kind="help" hint={() => hint} />}
      </span>
      <InlineField
        value={value}
        label={label}
        placeholder={placeholder}
        multiline={lines}
        enterBreaks={lines}
        disabled={disabled}
        onTyping={historyTyping}
        onChange={onChange}
      />
    </span>
  );
}
