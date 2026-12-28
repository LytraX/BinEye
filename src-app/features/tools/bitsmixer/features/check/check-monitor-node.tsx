/**
 * The Check monitor (UI.md, "The Check monitor"): checks on the values wired into it, each row
 * green or red, and two outputs. Here the node with its ports, and the view: the bar, the rows'
 * list and its keys.
 *
 * - **Inputs:** letters `a`, `b`, ... in the order they're wired, one empty port at the end
 *   (`check-inputs.tsx`).
 * - **Rows:** `[what] [is] [against]` (`check-row.tsx`). One grid: the columns line up in every row.
 * - **Results:** the header's count, the status icon's *checks failed*.
 * - **Editing:** + Add a check, a row dragged by its grip (the drop place a line, Escape cancels), Up
 *   and Down between rows, Enter opens the row's *is*.
 * - **The engine:** nothing is evaluated here. Each row is hidden ops (projection/check.ts) whose
 *   values are read for the words; the outputs are the summary's.
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { MonitorSaveButton } from '@/bitsmixer/features/save/monitor-save-button';
import { LuPlus } from 'react-icons/lu';
import { useRowDrag } from '@features/node-canvas/geometry/use-row-drag';
import { useRequestedRow } from '@/bitsmixer/stores/row-selection';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import type { TranslationKey } from '@i18n';
import { checkGraphsOf } from '@/bitsmixer/engine/graph-glue';
import { sourcesWithValue, useSourceStore } from '@/bitsmixer/stores/source-store';
import { numbersKey, useLinkedValues } from '@/bitsmixer/stores/linked-values';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useMarksGoWith } from '@/bitsmixer/stores/highlight';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import { useCheckResults, type FailingRow } from '@/bitsmixer/stores/check-results';
import {
  CHECK_FAILURES,
  CHECK_PASSED,
  MAX_ROWS,
  nextLetter,
  summaryId,
} from '@shared/tools/bitsmixer/projection/check';
import { CHECK_MONITOR_MIN_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import { type CheckMonitorNode as CheckMonitorModel } from '@shared/tools/bitsmixer/projection/sheet';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { NodeActionButton } from '@/bitsmixer/features/nodes/node-action-button';
import { monitorHeader } from '@/bitsmixer/features/nodes/monitor-header';
import { portGlyph } from '../nodes/port-glyph';
import { useCornerResize } from '@/bitsmixer/features/nodes/use-corner-resize';
import { CornerHandle, type MonitorViewProps } from '@/bitsmixer/features/nodes/monitor-view';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { rowLine, type Typing } from '@shared/tools/bitsmixer/check/check-words';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { useIsAged } from '@/bitsmixer/features/nodes/use-wired-source';
import styles from './check.module.scss';
import { ownerWindowOf } from '@ui/owner-window';
import { InputsSection } from './check-inputs';
import { OutputsSection } from './check-outputs';
import { CheckRowView } from './check-row';
import { isRowRunning } from './use-row-result';
import { ofRow, type RowInfo } from '@shared/tools/bitsmixer/check/row-result';
import { newRow } from './operands';
import { useSelected } from '@utils/store/shown-value';

const K = 'tools.bitsmixer.nodes.check';
const BAR_HEIGHT = 28;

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
  useMarksGoWith(node.id);
  const nodes = useSheetStore(s => s.nodes);
  const edges = useSheetStore(s => s.edges);
  const withValue = useSelected(useSourceStore, sourcesWithValue);
  const numbers = useLinkedValues(state => numbersKey(nodes, state));
  const graph = useMemo(
    () => checkGraphsOf({ nodes, edges }).get(node.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- withValue, numbers: checkGraphsOf reads the values itself
    [nodes, edges, node.id, withValue, numbers]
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
        if (ends && s.cancelled[ends.final]) return 'n';
        const res = ends && s.results[ends.final];
        if (!res || isRowRunning(s, ends.final)) return 'r';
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

  const isAged = useIsAged(summaryId(node.id));
  const enabled = counts.total;
  const full = node.rows.length >= MAX_ROWS;
  return (
    <div
      ref={bodyRef}
      className={cc([nodeStyles.monitorBody, styles.body])}
      style={{ height: corner.height }}
      data-bm-check-monitor={node.id}
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <InputsSection check={node.id} letters={letters} anchors={anchors} kept={node.inputs} />
      <div className={cc([nodeStyles.monitorBar, styles.bar])} style={{ height: BAR_HEIGHT }}>
        <span className={cc([styles.summary, isAged && nodeStyles.old])} data-bm-check-summary>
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
        <span className={nodeStyles.monitorTools} data-monitor-tools>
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

const NO_INFO: RowInfo = {};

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
