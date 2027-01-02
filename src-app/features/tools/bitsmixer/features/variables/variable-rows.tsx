/**
 * The variables of a group in one of its environments, a row each, on a node and in the sidebar
 * alike. The last row is always empty: what is typed there is a new one. A value typed before its
 * name waits in the row for it.
 */
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type Ref,
} from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import type {
  Variable,
  VariableGroup,
  VariableEnvironment,
} from '@shared/format/bitsmixer/variables';
import { isNameTaken, valueIn } from '@shared/tools/bitsmixer/projection/variables';
import { useRowMove } from '@features/node-canvas/geometry/use-row-move';
import type { InlineFieldHandle } from '@ui/controls/inline-field/inline-field';
import { isElement } from '@ui/owner-window';
import { TableCell } from '@/bitsmixer/features/rows/table-cell';
import rowStyles from '@/bitsmixer/features/rows/rows.module.scss';
import {
  rowClasses,
  RowGrip,
  RowProblem,
  useRowMenu,
  type RowMenuItem,
} from '@/bitsmixer/features/tree/row-parts';
import { flushHistory } from '@/bitsmixer/stores/history';
import {
  addVariable,
  moveVariable,
  renameVariable,
  setValue,
  useVariables,
  variableNameWhy,
} from '@/bitsmixer/stores/variables';
import { documentSecretNames } from '@/bitsmixer/stores/sheets-store';
import { endTyping, typeValue, useTypedElsewhere } from './draft';
import { SecretCell } from './secret-cell';
import { newSecretAt, takeNameAway, takeSecretAt } from './variable-secret';
import { askRemoveVariable, nameRefusedText } from './variables-actions';
import styles from './variables.module.scss';

const K = 'tools.bitsmixer.nodes.variables';
const ROW_ATTRIBUTE = 'data-bm-variable-row';

/** The node whose outputs the rows are, and each output's place */
export interface RowPorts {
  node: string;
  anchors: ReadonlyMap<string, React.RefObject<HTMLElement | null>>;
}

export function VariableRows({
  group,
  environment,
  ports,
  nameRef,
}: {
  group: VariableGroup;
  environment: VariableEnvironment;
  ports?: RowPorts;
  /** The name of the empty row */
  nameRef?: Ref<InlineFieldHandle>;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const { variables } = group;
  const startMove = useRowMove(listRef, ROW_ATTRIBUTE, variables, (row, to) => {
    moveVariable({ group: group.id, variable: variables[Number(row)].id }, to);
    flushHistory();
    setSelected(to);
  });
  const start = useRef(startMove);
  start.current = startMove;
  const grip = useCallback((at: number, event: MouseEvent) => start.current(String(at), event), []);
  return (
    <div
      className={rowStyles.table}
      data-bm-variables={group.id}
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget)) setSelected(null);
      }}
    >
      <div ref={listRef} className={rowStyles.rows}>
        {[...variables, null].map((variable, at) => (
          <Row
            key={at}
            at={at}
            group={group}
            environment={environment}
            variable={variable}
            node={ports?.node}
            portRef={variable ? ports?.anchors.get(variable.id) : undefined}
            selected={selected === at && !!variable}
            select={setSelected}
            grip={grip}
            nameRef={variable ? undefined : nameRef}
          />
        ))}
      </div>
    </div>
  );
}

interface RowProps {
  at: number;
  group: VariableGroup;
  environment: VariableEnvironment;
  /** None: the empty row */
  variable: Variable | null;
  node?: string;
  portRef?: React.RefObject<HTMLElement | null>;
  selected: boolean;
  select: (at: number) => void;
  grip: (at: number, event: MouseEvent) => void;
  nameRef?: Ref<InlineFieldHandle>;
}

const Row = memo(function Row({
  at,
  group,
  environment,
  variable,
  node,
  portRef,
  selected,
  select,
  grip,
  nameRef,
}: RowProps) {
  const { t } = useTranslation();
  const own = useId();
  const row = useRef<HTMLDivElement>(null);
  const valueField = useRef<InlineFieldHandle>(null);
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  /** The secret that was named just now and has no value yet: where it's typed is open */
  const [fresh, setFresh] = useState<string | null>(null);
  const isSecond = useVariables(s => !!variable && isNameTaken(s.read, { group, variable }));
  const place = variable && { group: group.id, variable: variable.id, environment: environment.id };
  const elsewhere = useTypedElsewhere(place, own);

  // A window that closes takes the field away while it is typed in
  useEffect(() => () => endTyping(own), [own]);

  const value = variable && valueIn(environment, variable.id);
  const text = value && 'text' in value ? value.text : null;
  const secret = value && 'secret' in value ? value.secret : null;
  // Open once: not again when an undo and a redo bring the name back
  useEffect(() => {
    if (fresh !== null && fresh === secret) setFresh(null);
  }, [fresh, secret]);
  const isNewer = !!value && 'problem' in value && value.problem === 'newer';
  let placeholder = t(`${K}.value`);
  if (isNewer) placeholder = t(`${K}.newerValue`);
  else if (value && 'problem' in value) placeholder = t(`${K}.damagedValue`);
  else if (text === '') placeholder = t('tools.bitsmixer.strip.empty');
  else if (variable) placeholder = t(`${K}.noValue`);

  const check = (name: string): string | null => {
    if (name === (variable?.name ?? '')) return null;
    const why = variableNameWhy(name, place ?? undefined);
    return why && nameRefusedText(why, name);
  };
  const name = (to: string) => {
    if (place) {
      renameVariable(place, to);
      return;
    }
    const added = addVariable(group.id, to);
    if (!('id' in added)) return;
    if (waiting !== null)
      setValue({ group: group.id, variable: added.id, environment: environment.id }, waiting);
    setWaiting(null);
  };

  const secretItems = (): RowMenuItem[] => {
    if (!variable || isNewer) return [];
    const at = { group, environment, variable };
    const names = [...documentSecretNames()].filter(name => name !== secret).sort();
    return [
      {
        label: t(`${K}.useSecret`),
        items: [
          ...names.map(name => ({ label: name, action: () => void takeSecretAt(at, name) })),
          { label: t(`${K}.newSecret`), action: () => void newSecretAt(at, setFresh) },
        ],
      },
      ...(secret === null ? [] : [{ label: t(`${K}.usePlain`), action: () => takeNameAway(at) }]),
    ];
  };
  const menu = useRowMenu(
    [
      ...secretItems(),
      {
        label: t(`${K}.remove`),
        action: () => variable && void askRemoveVariable(group, variable.id, row.current),
      },
    ],
    t(`${K}.menu`)
  );
  let problem = nameProblem;
  if (!problem && waiting) problem = t(`${K}.needsName`);
  if (!problem && isSecond) problem = t(`${K}.duplicate`);

  return (
    <div
      ref={row}
      className={cc([variable ? rowClasses.row : rowStyles.newRow, rowStyles.row])}
      {...(variable ? { [ROW_ATTRIBUTE]: at } : { 'data-bm-variable-new': true })}
      data-row-selected={selected || undefined}
      data-node-control
      onMouseDownCapture={() => select(at)}
      onFocusCapture={() => select(at)}
      onContextMenu={e => {
        if (!variable || !isElement(e.target) || e.target.closest('textarea')) return;
        menu.openAt(e);
      }}
    >
      <div
        ref={portRef as Ref<HTMLDivElement>}
        className={cc([rowStyles.cells, styles.cells])}
        {...(node && variable
          ? {
              'data-node-canvas-port-row': true,
              'data-bm-result-node': node,
              'data-bm-result-port': variable.id,
            }
          : {})}
      >
        {variable ? <RowGrip label={t(`${K}.grip`)} onGrip={event => grip(at, event)} /> : <span />}
        <TableCell
          value={variable?.name ?? ''}
          label={t(variable ? `${K}.name` : `${K}.newVariable`)}
          fieldRef={nameRef}
          check={check}
          onDraft={setNameProblem}
          sendsTyping={false}
          onKey={event => {
            if (event.key !== 'Enter' || event.shiftKey || !event.currentTarget.value) return false;
            event.preventDefault();
            valueField.current?.area?.focus({ preventScroll: true });
            return true;
          }}
          onChange={name}
        />
        {secret !== null ? (
          <SecretCell key={secret} name={secret} startsOpen={fresh === secret} />
        ) : (
          <TableCell
            value={elsewhere ?? text ?? waiting ?? ''}
            label={t(`${K}.value`)}
            placeholder={placeholder}
            isValue
            multiline
            locked={isNewer}
            fieldRef={valueField}
            sendsTyping={!!variable}
            onText={typed => place && typeValue({ ...place, text: typed, by: own })}
            onLeave={() => endTyping(own)}
            onChange={typed => {
              if (!place) {
                setWaiting(typed || null);
                return;
              }
              setValue(place, typed);
              // Sent: an undo of it shows, though the field keeps the focus
              endTyping(own);
            }}
          />
        )}
        {variable ? (
          <div className={rowClasses.actions} data-open={menu.isOpen || undefined}>
            {menu.menuButton({ 'data-bm-variable-menu': true })}
          </div>
        ) : (
          <span />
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
