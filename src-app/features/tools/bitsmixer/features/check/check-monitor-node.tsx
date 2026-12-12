/**
 * The Check monitor ( docs/local/plans/bitsmixer-check-monitor.md; UI.md, "The Check
 * monitor"): checks on the values wired into it, each row green or red, and two outputs.
 *
 * - **Inputs:** letters `a`, `b`, ... in the order they're wired, one empty port at the end. Each
 *   row of the Inputs section shows the letter, its source's title and its value's start; a letter
 *   stays while a row uses it, its port faded when its wire is gone.
 * - **Rows:** `[what] [is] [against]`, each a picker (`ChoiceChip`, the pin type chip's look):
 *   *what* an input or a property of it (a path in a tree in Query's own field), *is* the tests
 *   its type has, *against* a value typed (a number by the reader, text, bytes as hex or text, a
 *   bool) or another input. A list's items take all, any, none or exactly n. One grid: the columns
 *   line up in every row.
 * - **Results:** each row's icon (Lucide's check, cross, minus, dashed circle), a failing row's line
 *   under it in our words, the header's count, the status icon's *checks failed*. A click on a
 *   failing row marks the value that decided it in the Hex, Text and Tree views showing it.
 * - **Editing:** + Add a check, a row's menu (Name, Duplicate, Move up and down, Turn off, Remove),
 *   a row dragged by its grip (its left edge, on hover; the drop place a line, Escape cancels), a
 *   double-click names a row, Up and Down between rows, Enter opens the row's *is*.
 * - **The engine:** nothing is evaluated here. Each row is hidden ops (projection/check.ts) whose
 *   values are read for the words; the outputs are the summary's.
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { MonitorSaveButton } from '@/bitsmixer/features/save/monitor-save-button';
import {
  LuCircleCheck,
  LuCircleDashed,
  LuCircleMinus,
  LuCircleX,
  LuEllipsis,
  LuGripVertical,
  LuPlus,
} from 'react-icons/lu';
import Checkbox from '@mui/joy/Checkbox';
import Select from '@mui/joy/Select';
import Option from '@mui/joy/Option';
import selectStyles from '@ui/controls/borderless-select/borderless-select.module.scss';
import { ContextMenu } from '@ui/menu';
import { useRowDrag } from '@features/node-canvas/geometry/use-row-drag';
import { useRequestedRow } from '@/bitsmixer/stores/row-selection';
import { themeColor } from '@shared/theme/theme';
import { CutHint, HoverHint } from '@ui/controls/hint-tooltip';
import { Segmented } from '@ui/controls/segmented/segmented';
import { TextField } from '@ui/controls/text-field/text-field';
import { BytesField } from '@ui/controls/bytes-field/bytes-field';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { isList, itemOf } from '@shared/tools/bitsmixer/list-types';
import { errorText } from '@/bitsmixer/engine/ops';
import { checkGraphsOf, engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { outputTypeOf } from '@/bitsmixer/stores/ports';
import { useWiredSource } from '@/bitsmixer/features/nodes/use-wired-source';
import { useHighlight, recordSources } from '@/bitsmixer/stores/highlight';
import { useCheckResults, type FailingRow } from '@/bitsmixer/stores/check-results';
import {
  CHECK_FAILURES,
  CHECK_PASSED,
  againstType,
  asUtf8,
  caseFold,
  comparable,
  MAX_ROWS,
  nextLetter,
  needsAgainst,
  propType,
  propsOf,
  quantified,
  rowNodeId,
  sameOperand,
  summaryId,
  takesInput,
  testsOf,
  typedBytesHex,
  type CheckItemType,
  type CheckOperand,
  type CheckProp,
  type CheckQuant,
  type CheckReader,
  type CheckRow,
  type CheckTest,
  type NotChecked,
  type RowEnds,
} from '@shared/tools/bitsmixer/projection/check';
import { CHECK_MONITOR_MIN_SIZE } from '../../stores/node-sizes';
import { type CheckMonitorNode as CheckMonitorModel } from '@shared/tools/bitsmixer/projection/sheet';
import { listSources } from '@/bitsmixer/features/lists/list-sources';
import { QueryField } from '@/bitsmixer/features/query/query-field';
import { RegexField } from '@/bitsmixer/features/nodes/regex-field';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { NodeActionButton } from '@/bitsmixer/features/nodes/node-action-button';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { monitorHeader } from '@/bitsmixer/features/nodes/monitor-header';
import { portGlyph } from '../nodes/node-ports';
import { useCornerResize } from '@/bitsmixer/features/nodes/use-corner-resize';
import { CornerHandle, type MonitorViewProps } from '@/bitsmixer/features/nodes/monitor-view';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { ChoiceChip, type Choice } from './choice-chip';
import {
  failureWords,
  operandWords,
  rowLine,
  rowTypes,
  typedWords,
  valueWords,
  type Typing,
} from './check-words';
import { asTr, type Tr } from '@/bitsmixer/utils/tr';
import { typeWords } from '@/bitsmixer/features/nodes/type-words';
import { useRowFacts } from './use-row-facts';
import { useQueryCount } from '@/bitsmixer/features/query/use-query-count';
import styles from './check.module.scss';
import { ownerWindowOf, useOwnerDocument } from '@ui/owner-window';

const K = 'tools.bitsmixer.nodes.check';
/** The rows' icons in the theme's colours */
const THEME = {
  '--bm-check-passed': themeColor('tools.bitsmixer.check.passed'),
  '--bm-check-failed': themeColor('tools.bitsmixer.check.failed'),
  '--bm-check-grey': themeColor('tools.bitsmixer.check.notChecked'),
};
const BAR_HEIGHT = 28;
const INPUT_ROW_HEIGHT = 24;
const OUTPUT_ROW_HEIGHT = 24;

/** A row's result, as its icon and line show it */
type RowState = 'passed' | 'failed' | 'notChecked' | 'running' | 'off';

interface RowResult {
  state: RowState;
  /** The line under a failing or not-checked row (the facts' words come later for a failed one) */
  line: string | null;
  /** The row failed on its own error (a refused pattern, a typed value that isn't a number) */
  error: boolean;
}

// ---- the rows' types -----------------------------------------------------------------------------

/** The tests a row's *what* offers, and a test to fall back on when its current one isn't there */
function testsFor(op: CheckOperand, typing: Typing): CheckTest[] {
  const inType = typing.type(op.input);
  if (inType === undefined) return [];
  const t = propType(inType, op);
  return t === null ? [] : testsOf(t, op);
}

/** A new row on the first input: its value, its first test */
export function newRow(inputs: readonly string[], typing: Typing): Omit<CheckRow, 'id'> {
  const input = inputs.find(l => typing.type(l) !== undefined) ?? inputs[0] ?? 'a';
  const type = typing.type(input);
  const prop: CheckProp = type === 'record' ? 'path' : type && isList(type) ? 'items' : 'value';
  const what: CheckOperand = {
    input,
    prop,
    ...(prop === 'path' ? { path: '', itemType: 'text' } : {}),
  };
  const tests = testsFor(what, typing);
  return { what, test: tests[0] ?? 'eq', against: { kind: 'typed', text: '' } };
}

// ---- the row's result ----------------------------------------------------------------------------

/** Whether an engine node is one of this row's hidden ops */
function ofRow(check: string, row: string, node: string | undefined): boolean {
  return !!node && node.startsWith(`${check}~row~${row}~`);
}

/**
 * A row's place in the hidden graph: its ops' ends, or why it isn't checked. Kept as the same
 * object while it doesn't change, so a row's memo holds across the sheet's other changes
 */
interface RowInfo {
  ends?: RowEnds;
  why?: NotChecked;
}

function useRowResult(t: Tr, check: string, row: CheckRow, info: RowInfo): RowResult {
  const ends = info.ends;
  const final = useEngineStore(s => (ends ? s.results[ends.final] : undefined));
  const running = useEngineStore(s => (ends ? s.status[ends.final]?.state === 'running' : false));
  if (row.disabled) return { state: 'off', line: null, error: false };
  const why = info.why;
  if (why) {
    const key =
      why.key === 'types' && (why.values.type === 'number' || why.values.otherType === 'number')
        ? 'typesNumber'
        : why.key;
    return {
      state: 'notChecked',
      line: t(`${K}.why.${key}`, whyValues(t, why.values)),
      error: false,
    };
  }
  if (!ends || !final || running) return { state: 'running', line: null, error: false };
  if (final.error) {
    const own = ofRow(check, row.id, final.error.node);
    if (!own) {
      return {
        state: 'notChecked',
        line: t(`${K}.why.sourceFailed`, {
          input: row.what.input,
          message: errorText(final.error),
        }),
        error: false,
      };
    }
    return { state: 'failed', line: errorText(final.error), error: true };
  }
  return final.head[0] === 1
    ? { state: 'passed', line: null, error: false }
    : { state: 'failed', line: null, error: false };
}

function whyValues(t: Tr, v: Record<string, string>): Record<string, string> {
  const out = { ...v };
  if (v.test) out.test = t(`${K}.tests.${v.test}`);
  if (v.prop) out.prop = t(`${K}.props.${v.prop}`, { n: '' }).trim();
  for (const k of ['type', 'otherType']) {
    if (v[k]) out[k] = typeWords(t, v[k]);
  }
  return out;
}

// ---- the node ------------------------------------------------------------------------------------

/**
 * The letters' ports: circles, the shape of a port that takes any type (UI.md "Ports");
 * the frame draws them full when wired, faded when free or kept for their rows after their wire
 * was removed, as every port
 */
export function letterPorts(letters: readonly string[]): ConnectionPointDefinition[] {
  return letters.map(l => ({
    id: l,
    type: 'receiver' as const,
    x: 0,
    y: 0.1,
    dataType: 'any',
    glyph: 'circle' as const,
    description: { key: `${K}.inputs.port` as TranslationKey },
    positionMode: 'anchor' as const,
    anchorId: l,
    anchorVerticalAlign: 'center' as const,
  }));
}

/** The letters a Check monitor shows: its inputs, and the next one a wire can add */
function useLetters(inputs: readonly string[]): string[] {
  const next = nextLetter(inputs);
  return useMemo(() => [...inputs, ...(next ? [next] : [])], [inputs, next]);
}

/** The Check monitor's inputs, bar, rows and outputs: its node's, and the sidebar's */
export function CheckMonitorView({
  node,
  size: corner,
  corner: cornerHandle,
  anchors: nodeAnchors,
}: MonitorViewProps<CheckMonitorModel> & {
  /** The node's ports are anchored to its Inputs and Outputs rows */
  anchors?: Map<string, React.RefObject<HTMLElement | null>>;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const nodes = useSheetStore(s => s.nodes);
  const edges = useSheetStore(s => s.edges);
  const graph = useMemo(
    () => checkGraphsOf({ nodes, edges }).get(node.id),
    [nodes, edges, node.id]
  );
  // Each letter's type, as a key: the rows get the same typing while the types don't change
  const typesKey = JSON.stringify(
    Object.fromEntries(
      node.inputs.map(l => {
        const e = edges.find(x => x.to.node === node.id && x.to.port === l);
        return [l, e ? outputTypeOf({ nodes, edges }, e.from) : null];
      })
    )
  );
  const typing = useMemo<Typing>(() => {
    const types = JSON.parse(typesKey) as Record<string, string | null>;
    return { type: letter => types[letter] ?? undefined };
  }, [typesKey]);
  // Each row's place in the hidden graph, the same object while it doesn't change
  const infoCache = useRef(new Map<string, { json: string; info: RowInfo }>());
  const infos = useMemo(() => {
    const m = new Map<string, RowInfo>();
    for (const r of node.rows) {
      const info: RowInfo = {
        ...(graph?.rows.get(r.id) ? { ends: graph.rows.get(r.id) } : {}),
        ...(graph?.notChecked.get(r.id) ? { why: graph.notChecked.get(r.id) } : {}),
      };
      const json = JSON.stringify(info);
      const was = infoCache.current.get(r.id);
      if (was && was.json === json) m.set(r.id, was.info);
      else {
        infoCache.current.set(r.id, { json, info });
        m.set(r.id, info);
      }
    }
    return m;
  }, [graph, node.rows]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<{ row: string; chip: 'what' | 'is'; seq: number } | null>(
    null
  );
  const drag = useRowDrag(
    listRef,
    'data-bm-check-row',
    (row, boxes, point) => {
      const from = node.rows.findIndex(r => r.id === row);
      if (from < 0 || !boxes.length) return null;
      const { gap, to } = dropPlace(
        boxes.map(box => box.rect),
        from,
        point.y
      );
      if (from === to) return null;
      return { target: to, edge: boxes[gap]?.rect.top ?? boxes[boxes.length - 1].rect.bottom };
    },
    (row, to) => useSheetStore.getState().moveCheckRow(node.id, row, to)
  );
  const letters = useLetters(node.inputs);
  const noAnchors = useMemo(() => new Map<string, React.RefObject<HTMLElement | null>>(), []);
  const anchors = nodeAnchors ?? noAnchors;

  // ---- results, for the header and the status icon: each row's state as one letter (passed,
  // failed, not checked, running, off), so the node renders only when one of them changes
  const states = useEngineStore(s =>
    node.rows
      .map(r => {
        if (r.disabled) return 'o';
        const info = infos.get(r.id);
        if (!info || info.why) return 'n';
        const ends = info.ends;
        const res = ends ? s.results[ends.final] : undefined;
        if (!ends || !res || s.status[ends.final]?.state === 'running') return 'r';
        if (res.error && !ofRow(node.id, r.id, res.error.node)) return 'n';
        return !res.error && res.head[0] === 1 ? 'p' : 'f';
      })
      .join('')
  );
  const counts = useMemo(() => {
    const n = (c: string) => [...states].filter(x => x === c).length;
    return {
      passed: n('p'),
      total: states.length - n('o'),
      notChecked: n('n'),
      off: n('o'),
      running: n('r'),
    };
  }, [states]);

  // The rows that didn't pass, for the status icon's popover
  useEffect(() => {
    const failing: FailingRow[] = [];
    node.rows.forEach((r, i) => {
      const c = states[i];
      if (c !== 'f' && c !== 'n') return;
      const words = rowLine(t, r, typing);
      failing.push({
        id: r.id,
        label: r.name || words,
        ...(r.name ? { expression: words } : {}),
        notChecked: c === 'n',
      });
    });
    useCheckResults.getState().setFailing(node.id, failing);
  }, [node.rows, node.id, states, t, typing]);
  // A view goes while its Check stays: the sidebar's tab closes, or the page shows something else
  // with the tab still in the sidebar's window. What it found goes with the Check
  useEffect(
    () => () => {
      if (!useSheetStore.getState().nodes.some(n => n.id === node.id))
        useCheckResults.getState().setFailing(node.id, []);
    },
    [node.id]
  );

  // A row asked from the status popover: selected, on screen
  useRequestedRow(node.id, listRef, 'data-bm-check-row', setSelected);

  // ---- editing
  const store = useSheetStore.getState;
  const addRow = () => {
    const id = store().addCheckRow(node.id, newRow(node.inputs, typing));
    if (id) {
      setSelected(id);
      setOpenRow({ row: id, chip: 'is', seq: Date.now() });
      ownerWindowOf(listRef.current).requestAnimationFrame(() => {
        const el = listRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, [role="listbox"]')) return;
    const at = node.rows.findIndex(r => r.id === selected);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      if (!node.rows.length) return;
      const i =
        at < 0
          ? 0
          : Math.max(0, Math.min(node.rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
      setSelected(node.rows[i].id);
      listRef.current
        ?.querySelector(`[data-bm-check-row="${node.rows[i].id}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && selected) {
      e.preventDefault();
      e.stopPropagation();
      setOpenRow({ row: selected, chip: 'is', seq: Date.now() });
    }
  };

  const enabled = counts.total;
  const full = node.rows.length >= MAX_ROWS;
  return (
    <div
      ref={bodyRef}
      className={cc([nodeStyles.monitorBody, styles.body])}
      style={{ height: corner.height, ...THEME } as React.CSSProperties}
      data-bm-check-monitor={node.id}
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <InputsSection check={node.id} letters={letters} anchors={anchors} kept={node.inputs} />
      <div className={cc([nodeStyles.monitorBar, styles.bar])} style={{ height: BAR_HEIGHT }}>
        <span className={styles.summary} data-bm-check-summary>
          {enabled === 0
            ? t(`${K}.summary.none`)
            : t(`${K}.summary.counted`, { passed: counts.passed, total: enabled })}
          {counts.notChecked > 0 && (
            <span className={styles.summaryQuiet}>
              {' · '}
              {t(`${K}.summary.notChecked`, { count: counts.notChecked })}
            </span>
          )}
          {counts.off > 0 && (
            <span className={styles.summaryQuiet}>
              {' · '}
              {t(`${K}.summary.off`, { count: counts.off })}
            </span>
          )}
          {counts.running > 0 && (
            <span className={styles.summaryQuiet}> · {t(`${K}.summary.running`)}</span>
          )}
        </span>
        <span className={nodeStyles.monitorTools} data-bm-monitor-tools>
          <MonitorSaveButton node={node.id} />
        </span>
      </div>
      <div
        ref={listRef}
        className={cc([styles.rows, drag.state && styles.rowsDragging])}
        data-bm-check-rows={node.id}
        tabIndex={-1}
      >
        {node.rows.map((r, i) => (
          <CheckRowView
            key={r.id}
            check={node.id}
            row={r}
            index={i}
            count={node.rows.length}
            info={infos.get(r.id) ?? NO_INFO}
            typing={typing}
            letters={node.inputs}
            selected={selected === r.id}
            onSelect={setSelected}
            open={openRow?.row === r.id ? openRow : null}
            dragging={drag.state?.row === r.id}
            dragActive={!!drag.state}
            onGrip={drag.start}
          />
        ))}
        {drag.state && drag.state.lineY !== null && (
          <div
            className={styles.dropLine}
            style={{ top: drag.state.lineY }}
            data-bm-check-drop={drag.state.target}
          />
        )}
        <NodeActionButton
          className={styles.add}
          data-bm-check-add={node.id}
          disabledReason={full ? t(`${K}.full`, { max: MAX_ROWS }) : undefined}
          hint={t(`${K}.addHint`)}
          onClick={addRow}
        >
          <LuPlus aria-hidden /> {t(`${K}.add`)}
        </NodeActionButton>
      </div>
      <OutputsSection check={node.id} anchors={anchors} />
      {cornerHandle}
    </div>
  );
}

function CheckMonitorComponent(props: BmNodeProps<CheckMonitorModel>) {
  const { node } = props;
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const letters = useLetters(node.inputs);

  // ---- ports: the letters on the left, anchored to the Inputs rows; the outputs on the right
  const anchorRefs = useRef(new Map<string, React.RefObject<HTMLElement | null>>());
  const refOf = (id: string) => {
    let r = anchorRefs.current.get(id);
    if (!r) {
      r = React.createRef<HTMLElement>();
      anchorRefs.current.set(id, r);
    }
    return r;
  };
  const letterKey = letters.join(',');
  const anchors = useMemo(() => {
    const m = new Map<string, React.RefObject<HTMLElement | null>>();
    for (const l of letters) m.set(l, refOf(l));
    m.set(CHECK_PASSED, refOf(CHECK_PASSED));
    m.set(CHECK_FAILURES, refOf(CHECK_FAILURES));
    return m;
    // letterKey: the letters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [letterKey]);
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      ...letterPorts(letters),
      {
        id: CHECK_PASSED,
        type: 'transmitter',
        x: 1,
        y: 0.9,
        dataType: 'bool',
        ...portGlyph('bool'),
        description: { key: `${K}.outputs.passedHint` as TranslationKey },
        positionMode: 'anchor',
        anchorId: CHECK_PASSED,
        anchorVerticalAlign: 'center',
      },
      {
        id: CHECK_FAILURES,
        type: 'transmitter',
        x: 1,
        y: 0.95,
        dataType: 'number',
        ...portGlyph('number'),
        description: { key: `${K}.outputs.failuresHint` as TranslationKey },
        positionMode: 'anchor',
        anchorId: CHECK_FAILURES,
        anchorVerticalAlign: 'center',
      },
    ],
    // letterKey: the letters
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [letterKey]
  );

  // The corner handle: the rows are laid out at the drag's size
  const corner = useCornerResize(
    node.id,
    { width: node.width, height: node.height },
    CHECK_MONITOR_MIN_SIZE
  );
  return (
    <BmNodeFrame
      {...props}
      {...monitorHeader(node, t(`${K}.viewOnly`))}
      width={corner.width}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchors}
      menu
    >
      <CheckMonitorView
        node={node}
        place="node"
        size={corner}
        anchors={anchors}
        corner={<CornerHandle title={t(`${K}.resize`)} onMouseDown={corner.onResizeDown} />}
      />
    </BmNodeFrame>
  );
}

export const CheckMonitorNode = memo(CheckMonitorComponent);

// ---- the Inputs section --------------------------------------------------------------------------

function InputsSection({
  check,
  letters,
  anchors,
  kept,
}: {
  check: string;
  letters: readonly string[];
  anchors: Map<string, React.RefObject<HTMLElement | null>>;
  kept: readonly string[];
}) {
  return (
    <div className={styles.inputs} data-bm-check-inputs={check}>
      {letters.map(l => (
        <InputRow
          key={l}
          check={check}
          letter={l}
          empty={!kept.includes(l)}
          anchorRef={anchors.get(l) ?? { current: null }}
        />
      ))}
    </div>
  );
}

function InputRow({
  check,
  letter,
  empty,
  anchorRef,
}: {
  check: string;
  letter: string;
  empty: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  // The wired output's own value: another output than the source's first (ML-KEM
  // encapsulate's secret, AES encrypt's Tag) by its own window, as an op's input row reads it
  const { source: src, result, value } = useWiredSource(check, letter);
  const from = useSheetStore(s => {
    const e = s.edges.find(x => x.to.node === check && x.to.port === letter);
    return e ? s.nodes.find(n => n.id === e.from.node) : undefined;
  });
  let preview = '';
  if (src && value) {
    preview =
      isList(src.type) || src.type === 'record'
        ? ''
        : valueWords({ type: src.type, head: value.head, size: value.size });
  } else if (src && result?.error) preview = t(`${K}.inputs.noValue`);
  return (
    <div
      ref={anchorRef as React.Ref<HTMLDivElement>}
      data-node-canvas-port-row
      className={cc([
        styles.inputRow,
        empty && styles.inputEmpty,
        !src && !empty && styles.inputKept,
      ])}
      style={{ height: INPUT_ROW_HEIGHT }}
      data-bm-check-input={letter}
    >
      <span className={styles.letter}>{empty ? '+' : letter}</span>
      {empty ? (
        <span className={styles.inputHint}>
          {t(`${K}.inputs.add`, { input: letter })}
          <CutHint />
        </span>
      ) : src ? (
        <>
          <span className={styles.inputSource}>
            {nodeTitle(from)}
            <CutHint />
          </span>
          <span className={styles.inputType}>{typeWords(t, src.type)}</span>
          <span className={styles.inputValue} data-bm-check-input-value={letter}>
            {preview}
            <CutHint />
          </span>
        </>
      ) : (
        <span className={styles.inputHint}>
          {t(`${K}.why.notWired`, { input: letter })}
          <CutHint note={t(`${K}.inputs.kept`, { input: letter })} />
        </span>
      )}
    </div>
  );
}

// ---- the outputs ---------------------------------------------------------------------------------

function OutputsSection({
  check,
  anchors,
}: {
  check: string;
  anchors: Map<string, React.RefObject<HTMLElement | null>>;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const sum = useEngineStore(s => s.results[summaryId(check)]);
  const failures = useFailuresCount(check);
  const passed = sum && !sum.error ? (sum.head[0] === 1 ? 'true' : 'false') : '…';
  return (
    <div className={styles.outputs} data-bm-check-outputs={check}>
      <div
        ref={anchors.get(CHECK_PASSED) as React.Ref<HTMLDivElement>}
        className={styles.outputRow}
        data-node-canvas-port-row
        style={{ height: OUTPUT_ROW_HEIGHT }}
      >
        <span className={styles.outputLabel}>
          {t(`${K}.outputs.passed`)}
          <HoverHint hint={() => t(`${K}.outputs.passedHint`)} />
        </span>
        <span className={styles.outputValue} data-bm-check-passed={passed}>
          {passed}
        </span>
      </div>
      <div
        ref={anchors.get(CHECK_FAILURES) as React.Ref<HTMLDivElement>}
        className={styles.outputRow}
        data-node-canvas-port-row
        style={{ height: OUTPUT_ROW_HEIGHT }}
      >
        <span className={styles.outputLabel}>
          {t(`${K}.outputs.failures`)}
          <HoverHint hint={() => t(`${K}.outputs.failuresHint`)} />
        </span>
        <span className={styles.outputValue} data-bm-check-failures={failures ?? '…'}>
          {failures ?? '…'}
        </span>
      </div>
    </div>
  );
}

/**
 * The summary's failures (its second output), read by its own window when its key or its value
 * changes. A count is shown only beside the summary it was read for: while the next is read, `…`,
 * never the last one next to a newer "passed". A refresh with the same key and value (a new object
 * for the same result) keeps the count
 */
export function useFailuresCount(check: string): string | null {
  const id = summaryId(check);
  const key = useEngineStore(s => s.keys[id]);
  // The summary's result, kept as the same object while a refresh brings an equal one
  const fresh = useEngineStore(s => s.results[id]);
  const [value, setValue] = useState(fresh);
  if (fresh !== value && !sameResult(fresh, value)) setValue(fresh);
  const [n, setN] = useState<{
    key: unknown;
    value: StripResult | undefined;
    text: string | null;
  } | null>(null);
  useEffect(() => {
    let gone = false;
    void import('@/bitsmixer/engine/runtime').then(({ runtime }) =>
      runtime.ensureClient().then(async client => {
        try {
          const w = await client.request(id, CHECK_FAILURES, 0, 16, { priority: 2 }).result;
          const text = valueWords({ type: 'number', head: w.bytes, size: w.size });
          if (!gone) setN({ key, value, text });
        } catch {
          if (!gone) setN({ key, value, text: null });
        }
      })
    );
    return () => {
      gone = true;
    };
  }, [id, key, value]);
  return n && n.key === key && n.value === value ? n.text : null;
}

/** Whether two strip results say the same: their state, size, error and first bytes */
export function sameResult(x: StripResult | undefined, y: StripResult | undefined): boolean {
  if (!x || !y) return x === y;
  if (x.state !== y.state || x.size !== y.size || x.error?.key !== y.error?.key) return false;
  if (x.head.length !== y.head.length) return false;
  for (let i = 0; i < x.head.length; i++) if (x.head[i] !== y.head[i]) return false;
  return true;
}

// ---- a row ---------------------------------------------------------------------------------------

/** A row's generated words: `a $.version matches ^\d+$` */

const STATE_ICON = {
  passed: LuCircleCheck,
  failed: LuCircleX,
  notChecked: LuCircleMinus,
  running: LuCircleDashed,
  off: LuCircleMinus,
} as const;

const NO_INFO: RowInfo = {};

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
  const { leftType, subject } = rowTypes(row, typing);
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
      className={cc([
        styles.item,
        result.state === 'off' && styles.row_off,
        selected && styles.rowSelected,
        dragging && styles.rowDragged,
      ])}
      data-bm-check-row={row.id}
      data-bm-check-state={result.state}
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
            update({ name: v || undefined });
            setRenaming(false);
          }}
        />
      ) : (
        row.name && (
          <span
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
          {!dragActive && <HoverHint hint={() => t(`${K}.dragHint`)} />}
        </span>
      )}
      <div className={styles.row} data-bm-check-chips={row.id}>
        <span className={cc([styles.state, styles[`state_${result.state}`]])} data-bm-check-icon>
          <Icon aria-hidden />
          <HoverHint hint={() => t(`${K}.states.${result.state}`)} />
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
            leftType={leftType}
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
            anchorEl={virtualAt(menuAt) as unknown as HTMLElement}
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
          className={cc([styles.line, styles[`line_${result.state}`]])}
          data-bm-check-line={row.id}
          title={line}
        >
          {line}
        </span>
      )}
    </div>
  );
}

/** A row (exported for its tests) */
export const CheckRowView = memo(CheckRowComponent);

// ---- dragging a row ------------------------------------------------------------------------------

/**
 * Where a row dragged from `from` goes for a pointer at `y`, given the rows' boxes: the gap before
 * the first row whose middle is below the pointer (`gap`, the rows' length after the last), and the
 * index the row takes after the move (`to`; equal to `from` where it stays). Exported for its test
 */
export function dropPlace(
  boxes: readonly { top: number; height: number }[],
  from: number,
  y: number
): { gap: number; to: number } {
  let gap = boxes.length;
  for (let i = 0; i < boxes.length; i++) {
    if (y < boxes[i].top + boxes[i].height / 2) {
      gap = i;
      break;
    }
  }
  return { gap, to: gap > from ? gap - 1 : gap };
}

function virtualAt(at: { x: number; y: number }) {
  return {
    getBoundingClientRect: () =>
      ({
        x: at.x,
        y: at.y,
        left: at.x,
        top: at.y,
        right: at.x,
        bottom: at.y,
        width: 0,
        height: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  };
}

/**
 * A click on a failing row marks what decided it (design section 5), as a Tree view's row does: the
 * bytes where two values differ, a list's item in its source, a path's match in its record
 */
function useRowHighlight(
  check: string,
  row: CheckRow,
  ends: RowEnds | undefined,
  facts: ReturnType<typeof useRowFacts>,
  failed: boolean
): () => void {
  return () => {
    if (!failed || !ends || !facts) return;
    const sheet = useSheetStore.getState();
    const e = sheet.edges.find(x => x.to.node === check && x.to.port === row.what.input);
    if (!e) return;
    const src = engineEndOf(sheet, e.from)?.node;
    if (!src) return;
    if (facts.same !== undefined && row.what.prop === 'value') {
      useHighlight
        .getState()
        .setRange({ values: [src], offset: facts.same, length: 1, tree: check });
      return;
    }
    // starts with and ends with: the compared range at the value's start or end
    if (facts.edgeRange && row.what.prop === 'value') {
      useHighlight.getState().setRange({ values: [src], ...facts.edgeRange, tree: check });
      return;
    }
    if (facts.item && row.what.prop === 'items') {
      void import('@/bitsmixer/engine/runtime').then(({ runtime }) =>
        runtime.ensureClient().then(async client => {
          const { readListInfo, readListItem } = await import(
            '@/bitsmixer/features/lists/use-list'
          );
          const info = await readListInfo(client, src, e.from.port);
          if (!info || !facts.item) return;
          const it = await readListItem(client, src, e.from.port, info, facts.item.index, 1);
          if (!it) return;
          useHighlight.getState().setRange({
            values: info.source ? listSources(sheet, src) : [src],
            offset: it.offset,
            length: it.length,
            tree: check,
          });
        })
      );
      return;
    }
    if (facts.item && row.what.prop === 'path' && ends.query) {
      const q = ends.query;
      void import('@/bitsmixer/engine/runtime').then(({ runtime }) =>
        runtime.ensureClient().then(async client => {
          const { readMatchRange } = await import('./match-range');
          const r = await readMatchRange(client, q, facts.item?.index ?? 0);
          if (!r) return;
          useHighlight.getState().setRange({
            values: recordSources(sheet, src),
            offset: r.offset,
            length: r.length,
            tree: check,
          });
          // A Tree view showing the record selects the match's row, as a byte clicked in a Hex
          // view does
          useHighlight.getState().pickByte(src, r.offset);
        })
      );
    }
  };
}

// ---- the pickers ---------------------------------------------------------------------------------

/** The choices of *what*: every input's properties, grouped by letter */
function operandChoices(
  t: Tr,
  letters: readonly string[],
  typing: Typing,
  only?: string
): Choice<string>[] {
  const out: Choice<string>[] = [];
  for (const l of letters) {
    const type = typing.type(l);
    if (type === undefined) continue;
    let first = true;
    for (const p of propsOf(type)) {
      const op: CheckOperand = { input: l, prop: p };
      const pt = propType(type, op);
      // Compared with (only): an operand of that type, or a path, whose first match is one
      const pathOf = p === 'path' && ['text', 'number', 'bool', 'bytes'].includes(only ?? '');
      if (only !== undefined && pt !== only && !pathOf && !(p === 'items' && itemOf(type) === only))
        continue;
      out.push({
        value: `${l}:${p}`,
        label:
          p === 'value' || p === 'items'
            ? p === 'items'
              ? `${l} ${t(`${K}.props.items`)}`
              : l
            : `${l} ${t(`${K}.props.${p}`, { n: 0 })}`,
        detail: pt ? typeWords(t, only !== undefined && p === 'path' ? only : pt) : undefined,
        hint: t(`${K}.propHints.${p}`),
        ...(first ? { group: `${l} · ${typeWords(t, type)}` } : {}),
      });
      first = false;
    }
  }
  return out;
}

/**
 * The inputs *against* offers: the operands of the subject's type (and, for = and ≠ on text or
 * bytes, of the other one, compared as UTF-8). Every input is offered, the row's own too (`a length
 * = a size`), but never the row's own operand: an item or a path of it is offered, its index or
 * path set after
 */
export function againstChoices(
  t: Tr,
  row: CheckRow,
  subject: string | undefined,
  letters: readonly string[],
  typing: Typing
): Choice<string>[] {
  if (!takesInput(row.test) || !subject) return [];
  // The row's own operand, by any of its names (a list's first is its item 0)
  const own = (choice: string) => {
    const op = operandOf(choice, NOTHING);
    return !SET_AFTER.includes(op.prop) && sameOperand(op, row.what);
  };
  const all = [
    ...operandChoices(t, letters, typing, subject),
    ...(['text', 'bytes'] as const)
      .filter(o => o !== subject && comparable(row.test, subject, o))
      .flatMap(o =>
        operandChoices(t, letters, typing, o).map(c => ({
          ...c,
          detail: `${c.detail ?? ''} · ${t(`${K}.typed.asUtf8`)}`,
        }))
      ),
  ].filter(
    // A path is offered for either type (its first match): once, as the subject's
    (c, i, list) =>
      !c.value.endsWith(':items') && !own(c.value) && list.findIndex(x => x.value === c.value) === i
  );
  // Each letter's heading on its first choice left, wherever the one carrying it was
  const heading = new Map<string, string>();
  for (const c of operandChoices(t, letters, typing)) {
    if (c.group) heading.set(c.value.split(':')[0], c.group);
  }
  return all.map((c, i) => {
    const l = c.value.split(':')[0];
    const first = i === 0 || all[i - 1].value.split(':')[0] !== l;
    const { group: _, ...rest } = c;
    void _;
    return first && heading.has(l) ? { ...rest, group: heading.get(l) } : rest;
  });
}

function operandOf(choice: string, prev: CheckOperand): CheckOperand {
  const [input, prop] = choice.split(':') as [string, CheckProp];
  return {
    input,
    prop,
    ...(prop === 'item' ? { index: prev.index ?? 0 } : {}),
    ...(prop === 'path' || prop === 'matches'
      ? { path: prev.path ?? '', itemType: prev.itemType ?? 'text' }
      : {}),
  };
}

/** No operand to carry an index or a path from: a choice's item 0, its root path */
const NOTHING: CheckOperand = { input: '', prop: 'value' };
/** The properties whose index or path is set after they're picked */
const SET_AFTER: readonly CheckProp[] = ['item', 'path', 'matches'];

/**
 * The operand an *against* choice gives. Another input carries the previous operand's index or
 * path (the row's, compared at the same place of both), the row's own input never one that would
 * read the row's own value: its item 0 or root path, or item 1 when item 0 is the row's. A path
 * gives its first match, of the subject's type
 */
export function againstOperand(
  choice: string,
  row: CheckRow,
  subject: string | undefined,
  prev?: CheckOperand
): CheckOperand {
  const own = choice.split(':')[0] === row.what.input;
  let op = operandOf(choice, prev ?? (own ? NOTHING : row.what));
  if (own && sameOperand(op, row.what)) op = operandOf(choice, NOTHING);
  if (own && op.prop === 'item' && sameOperand(op, row.what)) op = { ...op, index: 1 };
  if (op.prop === 'path') op.itemType = (subject ?? 'text') as CheckItemType;
  return op;
}

/**
 * The operand *Another input* starts with: the first choice on another input, or else the first
 * on the row's own input that reads another value
 */
export function defaultAgainst(
  choices: readonly Choice<string>[],
  row: CheckRow,
  subject: string | undefined
): CheckOperand | null {
  const ops = choices.filter(c => !c.disabled).map(c => againstOperand(c.value, row, subject));
  return (
    ops.find(o => o.input !== row.what.input) ??
    ops.find(o => !sameOperand(o, row.what)) ??
    ops[0] ??
    null
  );
}

function WhatChip({
  check,
  row,
  typing,
  letters,
  openRequest,
  onRename,
}: {
  check: string;
  row: CheckRow;
  typing: Typing;
  letters: readonly string[];
  openRequest?: number;
  onRename: () => void;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const choices = operandChoices(t, letters, typing);
  const set = (what: CheckOperand) => {
    const tests = testsFor(what, typing);
    const patch: Partial<CheckRow> = { what };
    if (!tests.includes(row.test) && tests.length) patch.test = tests[0];
    useSheetStore.getState().updateCheckRow(check, row.id, patch);
  };
  const qid = rowNodeId(check, row.id, 'q');
  const srcEnd = useSheetStore(s => {
    const e = s.edges.find(x => x.to.node === check && x.to.port === row.what.input);
    return e ? engineEndOf(s, e.from) : null;
  });
  const input = useMemo(
    () => (srcEnd ? { node: srcEnd.node, port: srcEnd.port } : null),
    // the end's node and port
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [srcEnd?.node, srcEnd?.port]
  );
  return (
    <span className={styles.chipWrap} onDoubleClick={e => (e.stopPropagation(), onRename())}>
      <ChoiceChip
        label={operandWords(t, row.what)}
        choices={choices}
        current={`${row.what.input}:${row.what.prop}`}
        onPick={v => set(operandOf(v, row.what))}
        hint={t(`${K}.what`)}
        tone="what"
        data={`what-${row.id}`}
        openRequest={openRequest}
        // A path, a match count or an item: its field is under the choices, so it stays open
        stayOpen={v => /:(path|matches|item)$/.test(v)}
      >
        {(row.what.prop === 'path' || row.what.prop === 'matches') && (
          <div className={styles.editor}>
            <QueryField
              nodeId={qid}
              value={row.what.path ?? ''}
              wiredText={null}
              active={!!input}
              bind={{
                input,
                label: t(`${K}.typed.pathLabel`),
                commit: text => set({ ...row.what, path: text }),
              }}
            />
            {row.what.prop === 'path' && (
              <Segmented<CheckItemType>
                options={(['text', 'number', 'bool', 'bytes'] as const).map(v => ({
                  value: v,
                  label: t(`${K}.itemTypes.${v}`),
                }))}
                value={row.what.itemType ?? 'text'}
                label={t(`${K}.itemTypeHint`)}
                onChange={v => set({ ...row.what, itemType: v })}
              />
            )}
          </div>
        )}
        {row.what.prop === 'item' && (
          <div className={styles.editor}>
            <TextField
              value={String(row.what.index ?? 0)}
              label={t(`${K}.typed.index`)}
              lines={false}
              check={v => (/^-?\d+$/.test(v.trim()) ? null : t(`${K}.typed.index`))}
              onChange={v => set({ ...row.what, index: Number(v.trim()) })}
            />
          </div>
        )}
      </ChoiceChip>
    </span>
  );
}

function IsChip({
  row,
  typing,
  update,
  openRequest,
}: {
  row: CheckRow;
  typing: Typing;
  update: (p: Partial<CheckRow>) => void;
  openRequest?: number;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const tests = testsFor(row.what, typing);
  return (
    <ChoiceChip<CheckTest>
      label={t(`${K}.tests.${row.test}`)}
      choices={tests.map(v => ({
        value: v,
        label: t(`${K}.tests.${v}`),
        hint: t(`${K}.testHints.${v}`),
      }))}
      current={row.test}
      onPick={test => update({ test })}
      hint={t(`${K}.is`)}
      tone="test"
      data={`is-${row.id}`}
      openRequest={openRequest}
    />
  );
}

function QuantChip({ row, update }: { row: CheckRow; update: (p: Partial<CheckRow>) => void }) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const quant = row.quant ?? 'all';
  return (
    <ChoiceChip<CheckQuant>
      label={t(`${K}.quant.${quant}`, { n: row.n ?? 0 })}
      choices={(['all', 'any', 'none', 'exactly'] as const).map(v => ({
        value: v,
        label: t(`${K}.quant.${v}`, { n: 'n' }),
        hint: t(`${K}.quantHints.${v}`),
      }))}
      current={quant}
      onPick={q =>
        update({
          quant: q === 'all' ? undefined : q,
          ...(q === 'exactly' ? { n: row.n ?? 1 } : {}),
        })
      }
      hint={t(`${K}.quantHint`)}
      tone="quiet"
      data={`quant-${row.id}`}
      stayOpen={quant === 'exactly'}
    >
      {quant === 'exactly' && (
        <div className={styles.editor}>
          <TextField
            value={String(row.n ?? 0)}
            label={t(`${K}.typed.count`)}
            lines={false}
            check={v => (/^\d+$/.test(v.trim()) ? null : t(`${K}.why.noCount`))}
            onChange={v => update({ n: Number(v.trim()) })}
          />
        </div>
      )}
    </ChoiceChip>
  );
}

const KINDS = [
  'string',
  'number',
  'bool',
  'null',
  'object',
  'array',
  'element',
  'attribute',
  'text',
  'comment',
];

function AgainstChip({
  check,
  row,
  subject,
  leftType,
  typing,
  letters,
  update,
}: {
  check: string;
  row: CheckRow;
  subject: string | undefined;
  leftType: string | undefined;
  typing: Typing;
  letters: readonly string[];
  update: (p: Partial<CheckRow>) => void;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  void leftType;
  const a = row.against ?? { kind: 'typed' as const, text: '' };
  // The record an against path runs on (its letter's wire, as the engine has it)
  const rightLetter = a.kind === 'input' ? a.operand.input : null;
  const rightEnd = useSheetStore(s => {
    const e = rightLetter
      ? s.edges.find(x => x.to.node === check && x.to.port === rightLetter)
      : undefined;
    const end = e && engineEndOf(s, e.from);
    return end ? `${end.node}.${end.port}` : null;
  });
  const rightInput = useMemo(() => {
    if (!rightEnd) return null;
    const dot = rightEnd.lastIndexOf('.');
    return { node: rightEnd.slice(0, dot), port: rightEnd.slice(dot + 1) };
  }, [rightEnd]);
  const typed = a.kind === 'typed' ? a : { kind: 'typed' as const, text: '' };
  const setTyped = (patch: Partial<typeof typed>) =>
    update({ against: { ...typed, ...patch, kind: 'typed' } });

  // is of type: a kind, picked
  if (row.test === 'ofType') {
    return (
      <ChoiceChip<string>
        label={typed.text || t(`${K}.typed.empty`)}
        choices={KINDS.map(k => ({ value: k, label: t(`${K}.kinds.${k}`) }))}
        current={typed.text || null}
        onPick={k => setTyped({ text: k })}
        hint={t(`${K}.against`)}
        tone={typed.text ? 'value' : 'bad'}
        data={`against-${row.id}`}
      />
    );
  }
  const inputChoices = againstChoices(t, row, subject, letters, typing);
  const utf8 = asUtf8(
    subject,
    againstType(row, l => typing.type(l))
  );
  const shown =
    a.kind === 'input'
      ? `${operandWords(t, a.operand)}${utf8 ? ` ${t(`${K}.typed.asUtf8`)}` : ''}`
      : typedWords(row, subject ?? 'text') || t(`${K}.typed.empty`);
  const empty = a.kind === 'typed' && !typedWords(row, subject ?? 'text');
  const badHex =
    a.kind === 'typed' && subject === 'bytes' && typedBytesHex(a.text, a.form ?? 'hex') === null;
  return (
    <ChoiceChip<string>
      label={
        row.test === 'within' ? (
          <>
            <span className={styles.tolerance}>{row.tolerance?.trim() || '0'}</span> {shown}
          </>
        ) : (
          shown
        )
      }
      choices={inputChoices}
      current={a.kind === 'input' ? `${a.operand.input}:${a.operand.prop}` : null}
      onPick={v => {
        const operand = againstOperand(v, row, subject, a.kind === 'input' ? a.operand : undefined);
        update({ against: { kind: 'input', operand } });
      }}
      hint={t(`${K}.against`)}
      tone={empty || badHex ? 'bad' : 'value'}
      data={`against-${row.id}`}
      stayOpen
    >
      <div className={styles.editor} data-bm-check-editor={row.id}>
        {inputChoices.length === 0 && subject === 'record' && (
          // A tree compares with another tree only: with none wired, the popover says so
          <div className={styles.menuNote} data-bm-check-note={row.id}>
            {t(`${K}.typed.noTree`)}
          </div>
        )}
        {inputChoices.length > 0 && subject !== 'record' && (
          <Segmented<'typed' | 'input'>
            options={[
              { value: 'typed', label: t(`${K}.typed.value`) },
              { value: 'input', label: t(`${K}.typed.input`) },
            ]}
            value={a.kind}
            label={t(`${K}.against`)}
            onChange={v => {
              if (v === 'typed') return update({ against: { kind: 'typed', text: '' } });
              const operand = defaultAgainst(inputChoices, row, subject);
              if (operand) update({ against: { kind: 'input', operand } });
            }}
          />
        )}
        {a.kind === 'input' && a.operand.prop === 'path' && (
          <QueryField
            nodeId={rowNodeId(check, row.id, 'rq')}
            value={a.operand.path ?? ''}
            wiredText={null}
            active={!!rightInput}
            bind={{
              input: rightInput,
              label: t(`${K}.typed.pathLabel`),
              commit: text => update({ against: { ...a, operand: { ...a.operand, path: text } } }),
            }}
          />
        )}
        {a.kind === 'typed' && subject !== 'record' && (
          <TypedEditor
            check={check}
            row={row}
            subject={subject}
            setTyped={setTyped}
            update={update}
          />
        )}
        <CaseToggle row={row} subject={utf8 ? 'bytes' : subject} update={update} />
        {row.test === 'within' && (
          <TextField
            value={row.tolerance ?? '0'}
            label={t(`${K}.typed.tolerance`)}
            lines={false}
            placeholder="0.005"
            onChange={v => update({ tolerance: v })}
          />
        )}
      </div>
    </ChoiceChip>
  );
}

function TypedEditor({
  check,
  row,
  subject,
  setTyped,
  update,
}: {
  check: string;
  row: CheckRow;
  subject: string | undefined;
  setTyped: (p: { text?: string; form?: 'hex' | 'text'; bool?: boolean }) => void;
  update: (p: Partial<CheckRow>) => void;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const a = row.against?.kind === 'typed' ? row.against : { kind: 'typed' as const, text: '' };
  if (row.test === 'matches') {
    return (
      <div data-bm-popover-keep>
        <RegexField
          nodeId={check}
          opId="text.regex.test"
          param="pattern"
          value={a.text}
          label={t(`${K}.tests.matches`)}
          bind={{
            commit: text => setTyped({ text }),
            flags: f =>
              update({
                ignoreCase: f.ignoreCase || undefined,
                multiLine: f.multiLine || undefined,
                dotAll: f.dotAll || undefined,
              }),
            errorNode: rowNodeId(check, row.id, 'T'),
          }}
        />
        <span className={styles.toggles}>
          {(['ignoreCase', 'multiLine', 'dotAll'] as const).map(f => (
            <Checkbox
              key={f}
              size="sm"
              label={t(`tools.bitsmixer.ops.text.regex.test.params.${f}.label`)}
              checked={!!row[f]}
              onChange={e => update({ [f]: e.target.checked || undefined })}
            />
          ))}
        </span>
      </div>
    );
  }
  if (subject === 'bool') {
    return (
      <Segmented<'true' | 'false'>
        options={[
          { value: 'true', label: t(`${K}.typed.true`) },
          { value: 'false', label: t(`${K}.typed.false`) },
        ]}
        value={a.bool === false ? 'false' : 'true'}
        label={t(`${K}.against`)}
        onChange={v => setTyped({ bool: v === 'true', text: v })}
      />
    );
  }
  if (subject === 'bytes') {
    const form = a.form ?? 'hex';
    return (
      <BytesField
        hex={typedBytesHex(a.text, form) ?? ''}
        form={form}
        label={t(`${K}.typed.formHint`)}
        onChange={hex => setTyped({ text: form === 'hex' ? hex : bytesText(hex) })}
        onFormChange={f =>
          setTyped({
            form: f,
            text:
              f === 'hex'
                ? (typedBytesHex(a.text, form) ?? '')
                : bytesText(typedBytesHex(a.text, form) ?? ''),
          })
        }
      />
    );
  }
  const number = subject === 'number';
  return (
    <>
      <TextField
        value={a.text}
        label={number ? t(`${K}.typed.number`) : t(`${K}.typed.text`)}
        // A number is one line; a text may hold line breaks
        lines={!number}
        placeholder={t(`${K}.typed.placeholder`)}
        onChange={text => setTyped({ text })}
      />
      {number && <ReaderChoices row={row} update={update} />}
    </>
  );
}

/**
 * A row's Ignore case: text's by Unicode's simple case folding, on every
 * comparison; bytes' Ignore ASCII case, A–Z and a–z only. Its hover says which, and how to compare
 * bytes as text
 */
function CaseToggle({
  row,
  subject,
  update,
}: {
  row: CheckRow;
  subject: string | undefined;
  update: (p: Partial<CheckRow>) => void;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const fold = caseFold(row.test, subject);
  if (!fold) return null;
  const ascii = fold === 'ascii';
  return (
    <span className={styles.caseToggle} data-bm-check-case={fold}>
      <Checkbox
        size="sm"
        label={t(ascii ? `${K}.typed.ignoreAsciiCase` : `${K}.typed.ignoreCase`)}
        checked={!!row.ignoreCase}
        onChange={e => update({ ignoreCase: e.target.checked || undefined })}
      />
      <HoverHint
        hint={() => t(ascii ? `${K}.typed.ignoreAsciiCaseHint` : `${K}.typed.ignoreCaseHint`)}
      />
    </span>
  );
}

/**
 * The reader's choices for a typed number (and *is number*): Text to number's decimal mark, group
 * separator and *As*
 */
function ReaderChoices({ row, update }: { row: CheckRow; update: (p: Partial<CheckRow>) => void }) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const ownerBody = useOwnerDocument().body;
  const reader = row.reader ?? {};
  const P = 'tools.bitsmixer.ops.bridge.text.to-number.params';
  const set = (patch: Partial<CheckReader>) => {
    const next: CheckReader = { ...reader, ...patch };
    // The defaults aren't stored
    if (next.mark === 'dot') delete next.mark;
    if (next.group === 'none') delete next.group;
    if (next.as === 'automatic') delete next.as;
    update({ reader: Object.keys(next).length ? next : undefined });
  };
  const group = reader.group ?? 'none';
  const mark = reader.mark ?? 'dot';
  return (
    <div className={styles.reader} data-bm-check-reader={row.id}>
      <Segmented<'dot' | 'comma'>
        options={(['dot', 'comma'] as const).map(v => ({
          value: v,
          label: t(`${P}.mark.values.${v}`),
        }))}
        value={mark}
        label={t(`${K}.typed.mark`)}
        onChange={v => set({ mark: v })}
      />
      <label className={styles.readerRow}>
        <span className={styles.readerLabel}>{t(`${K}.typed.group`)}</span>
        <Select<NonNullable<CheckReader['group']>>
          size="sm"
          className={selectStyles.select}
          value={group}
          aria-label={t(`${K}.typed.group`)}
          data-bm-check-group={row.id}
          slotProps={{ listbox: { container: ownerBody } }}
          onChange={(_e, v) => v !== null && set({ group: v })}
        >
          {GROUPS.map(v => (
            <Option key={v} value={v} disabled={v !== 'none' && v === mark}>
              {t(`${P}.group.values.${v}`)}
            </Option>
          ))}
        </Select>
      </label>
      <Segmented<NonNullable<CheckReader['as']>>
        options={(['automatic', 'integer', 'floating'] as const).map(v => ({
          value: v,
          label: t(`${P}.as.values.${v}`),
        }))}
        value={reader.as ?? 'automatic'}
        label={t(`${K}.typed.as`)}
        onChange={v => set({ as: v })}
      />
    </div>
  );
}

const GROUPS = ['none', 'comma', 'dot', 'space', 'apostrophe', 'underscore'] as const;

/** Hex as the text it is in UTF-8 (the bytes field's text form) */
function bytesText(hex: string): string {
  const b = new Uint8Array((hex.match(/../g) ?? []).map(x => parseInt(x, 16)));
  return new TextDecoder().decode(b);
}
