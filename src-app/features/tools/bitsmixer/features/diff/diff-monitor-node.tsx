/**
 * The Diff monitor (UI.md, "The Diff monitor"): two values, A and B, compared by line or by byte.
 * Its diffs run in the engine behind it (projection/diff.ts: `<id>~diff` and `<id>~bytes`, each
 * side's Detect encoding and line index, `<id>~pick` for the outputs), read here (diff-read.ts) and
 * drawn as rows (diff-model.ts, diff-view.tsx).
 *
 * - **The bar:** the change count, previous and next change, the mode (Lines or Bytes, chosen for
 *   it until it's picked), the options (Lines: ignore white space, case; compare line endings) in a ⋯
 *   menu, Copy and Save (the engine's patch, diff-patch.ts, or the differing ranges as text).
 * - **The sides:** A's and B's rows, each with its input's port on the left (and its twin on the
 *   top edge), and the outputs on the right: `same` beside A, `changes` beside B, `patch` under them.
 * - **Auto:** a side of bytes is read as text when its Detect encoding finds one; both text: Lines,
 *   else Bytes. Both diffs are in the graph, the one not chosen gated off: the chip shows the one
 *   the detections chose, and a side's lines are read and drawn in its detected encoding.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuArrowDown, LuArrowUp, LuEllipsis } from 'react-icons/lu';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import type { TranslationKey } from '@i18n';
import { hintProps } from '@ui/controls/hint-tooltip';
import { ContextMenu } from '@ui/menu';
import { CutHint, HoverHint } from '@ui/controls/hint-tooltip';
import { givenName } from '@shared/tools/bitsmixer/projection/node-names';
import { recordJsonId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import {
  DIFF_A,
  DIFF_B,
  DIFF_CHANGES,
  DIFF_PATCH,
  DIFF_SAME,
  type DiffMode,
  type DiffMonitorNode as DiffMonitorModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import {
  DIFF_BUDGET,
  DIFF_SIDES,
  diffBytesId,
  diffDetectId,
  diffNodeId,
  diffPlan,
  diffValueKind,
  type DiffSide,
  type DiffValueKind,
} from '@shared/tools/bitsmixer/projection/diff';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useViewClient } from '@/bitsmixer/features/secrets/view-shows';
import { useIsLate, useIsOld } from '@/bitsmixer/features/nodes/use-is-late';
import { useOutputState, useStop } from '@/bitsmixer/features/nodes/use-wired-source';
import { missingSecretText, useErrorNodeTitle } from '@/bitsmixer/features/nodes/error-node-title';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { missingInput } from '@/bitsmixer/stores/ports';
import { outputTypeOf, wiredPort } from '@shared/tools/bitsmixer/edit/wires';
import { DIFF_MONITOR_MIN_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import { formatSize } from '@shared/utils/format-size';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { monitorHeader } from '@/bitsmixer/features/nodes/monitor-header';
import { portGlyph } from '@/bitsmixer/features/nodes/port-glyph';
import { useCornerResize } from '@/bitsmixer/features/nodes/use-corner-resize';
import { engineProblemWords } from '@/bitsmixer/features/sheets/bitsmixer-sheet/engine-notice';
import { CornerHandle, type MonitorViewProps } from '@/bitsmixer/features/nodes/monitor-view';
import { MonitorCopyButton, useMonitorCopy } from '@/bitsmixer/features/nodes/monitor-copy-button';
import { MonitorSizeChip } from '@/bitsmixer/features/nodes/monitor-size-chip';
import { MonitorSaveButton } from '@/bitsmixer/features/save/monitor-save-button';
import { coverable, CoverAgain } from '@/bitsmixer/features/secrets/view-cover';
import { useMonitorTexts, type MonitorText } from '@/bitsmixer/features/save/save-monitor';
import { SaveValueChanged } from '@/bitsmixer/features/save/save-value';
import { suggestedName } from '@shared/tools/bitsmixer/save-name';
import { hexCharWidth, fitHexLayout } from '@/bitsmixer/features/hex/hex-render';
import { COPY_MAX } from '@/bitsmixer/features/tree/copy';
import { RowValueError } from '@/bitsmixer/features/tree/row-value';
import { ChoiceChip } from '@/bitsmixer/features/check/choice-chip';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { NodeActionButton } from '@/bitsmixer/features/nodes/node-action-button';
import { useEncodingReady } from '@/bitsmixer/features/encoding-picker/use-encoding-ready';
import {
  alignPairs,
  byteRows,
  pairsByLikeness,
  placePairs,
  type HunkPairs,
  lengthDifference,
  lineCells,
  lineDrawing,
  lineRows,
  nextChange,
  previousChange,
  splitEnding,
  topFor,
  type ByteRow,
  type LineRow,
  type Rows,
} from './diff-model';
import {
  bomLength,
  sideReading,
  UTF8_READING,
  type SideReading,
} from '@shared/tools/bitsmixer/diff/diff-sides';
import {
  clientReads,
  readAnswer,
  readDetection,
  sideReaders,
  VIEW_LINE,
  type DiffAnswer,
  type SideLines,
  type SideText,
} from '@shared/tools/bitsmixer/diff/diff-read';
import { joinPieces, type DiffTextWords } from '@shared/tools/bitsmixer/diff/diff-text';
import { patchPieces, rangesPieces } from './diff-patch';
import {
  DiffView,
  diffRowsFor,
  SCROLLBAR_WIDTH,
  type DiffWords,
  type DrawnLine,
} from './diff-view';
import styles from './diff.module.scss';

const K = 'tools.bitsmixer.nodes.diff';

export function diffFoldWords(
  t: ReturnType<typeof useTranslation>['t'],
  format: (count: number) => string
): Pick<DiffWords, 'unchanged' | 'identical'> {
  return {
    unchanged: count => t(`${K}.unchanged`, { count, formatted: format(count) }),
    identical: count => t(`${K}.identical`, { count, formatted: format(count) }),
  };
}
/** The bar over the sides, in CSS px */
const BAR_HEIGHT = 30;
/** The sides' rows, their padding and rule included */
const SIDES_HEIGHT = 3 * 22 + 7;
const utf8 = new TextDecoder();
const MODES: readonly DiffMode[] = ['lines', 'bytes'];
const OPTIONS = ['ignoreWhitespace', 'ignoreCase', 'compareLineEndings'] as const;

interface SideFacts {
  wired: boolean;
  title: string;
  type: string | undefined;
  kind: DiffValueKind;
  /** The engine's end of its value (a record's JSON), or null */
  end: string | null;
  /** The engine's node its value comes from, for its errors */
  source: string | null;
  /** Its output's port there, when it isn't the node's first */
  port: string | undefined;
}

/** A side's wire, as the projection reads it (projection/graph.ts's Diff loop) */
function useSide(monitor: string, side: DiffSide): SideFacts {
  const key = useSheetStore(s => {
    const e = s.edges.find(x => x.to.node === monitor && x.to.port === side);
    if (!e) return '';
    const type = outputTypeOf(s, e.from) ?? '';
    const end = engineEndOf(s, e.from);
    const from = s.nodes.find(n => n.id === e.from.node);
    const port = wiredPort(s, e.to);
    return JSON.stringify([type, end ? [end.node, end.port] : null, nodeTitle(from), port]);
  });
  return useMemo(() => {
    if (!key)
      return {
        wired: false,
        title: '',
        type: undefined,
        kind: 'other',
        end: null,
        source: null,
        port: undefined,
      };
    const [type, end, title, port] = JSON.parse(key) as [
      string,
      [string, string] | null,
      string,
      string | null,
    ];
    const kind = diffValueKind(type || undefined);
    const at = end
      ? kind === 'record'
        ? `${recordJsonId(end[0], end[1])}.out`
        : `${end[0]}.${end[1]}`
      : null;
    return {
      wired: true,
      title,
      type: type || undefined,
      kind,
      end: at,
      source: end?.[0] ?? null,
      port: port ?? undefined,
    };
  }, [key]);
}

/**
 * An engine error that's no answer yet: asked again (the sync hasn't given it the op yet, an edit
 * made the read stale, the engine restarted and replays the graph). A side with no value
 * (`inputMissing`) is an answer: the view says so and reads nothing
 */
function again(e: unknown): boolean {
  return (
    e instanceof BmError &&
    (e.code === 'stale' ||
      e.code === 'cancelled' ||
      e.code === 'engine-gone' ||
      e.key === 'engine.errors.graphUnknownNode')
  );
}

/** A line's cells as drawn and compared, read in its side's encoding, and its ending */
function cellsOf(raw: Uint8Array, side: SideReading, first: boolean) {
  const { body, ending } = splitEnding(raw, side.unit);
  const text = body.subarray(first ? bomLength(body, side) : 0);
  return { cells: lineCells(side.enc.decode(text).segments, text), ending };
}

/** A line's or a row's bytes as read */
interface Bytes {
  bytes: Uint8Array;
  cut: boolean;
}
type Read = Bytes | { error: string };

/** A failure's words: the engine's error, or the error's message */
function failureText(e: unknown): string {
  if (e instanceof BmError && e.key) return errorText({ key: e.key, values: e.values ?? {} });
  return e instanceof Error ? e.message : String(e);
}

/**
 * The side a missing input names (`inputMissing`: the port, or the node wired into it), so the
 * view says that side has no value; null when it names neither
 */
export function missingSideOf(
  e: unknown,
  sources: Readonly<Record<DiffSide, string | null>>
): DiffSide | null {
  if (!(e instanceof BmError) || e.key !== 'engine.errors.inputMissing') return null;
  const name = String(e.values?.name ?? '');
  for (const s of DIFF_SIDES) {
    const source = sources[s];
    if (name === s || (source && (name === source || e.node === source))) return s;
  }
  return null;
}

const RETRIES = 40;
const RETRY_MS = 100;

/**
 * Whether one of these ops is still at work: its status says it runs (with its output so far, or
 * not) or waits. No status, or idle, is no run: its reads end after `RETRIES` tries
 */
export function atWork(ids: readonly string[]): boolean {
  const s = useEngineStore.getState();
  return ids.some(id => {
    const state = s.status[id]?.state;
    return state === 'running' || state === 'waiting' || state === 'partial';
  });
}

/**
 * `read`'s answer: an engine error that's no answer yet is asked again, without end while the op
 * is at work (a slow engine), else up to `RETRIES` times; any other error is the answer's
 */
export async function untilAnswer<T>(
  read: () => Promise<T>,
  ids: readonly string[],
  gone: () => boolean
): Promise<T> {
  let tries = 0;
  for (;;) {
    try {
      return await read();
    } catch (e) {
      if (!again(e) || gone()) throw e;
      if (!atWork(ids) && ++tries >= RETRIES) throw e;
      await new Promise(r => setTimeout(r, RETRY_MS));
    }
  }
}

/** The Diff monitor's bar, sides and rows: its node's, and the sidebar's (monitor-view.tsx) */
function OutputName({ output }: { output: string }) {
  const { t } = useTranslation();
  return (
    <span className={styles.outputName}>
      {t(`${K}.outputs.${output}` as TranslationKey)}
      <HoverHint kind="help" hint={() => t(`${K}.outputs.${output}Hint` as TranslationKey)} />
    </span>
  );
}

/** The sides and the patch, each with its port: the first two rows have an output each too */
function DiffRows({
  sides,
  anchors,
  facts,
  cells,
}: {
  sides: Record<DiffSide, SideFacts>;
  anchors?: Map<string, React.RefObject<HTMLElement | null>>;
  /** What is known of a side beside its name */
  facts?: (side: DiffSide) => React.ReactNode;
  /** Each output's name and value */
  cells: Record<string, React.ReactNode>;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.sides}>
      {DIFF_SIDES.map(s => (
        <div
          key={s}
          ref={anchors?.get(s) as React.Ref<HTMLDivElement> | undefined}
          className={styles.side}
          data-node-canvas-port-row
          data-bm-diff-side={s}
        >
          <span className={styles.letter}>{t(`${K}.inputs.${s}` as TranslationKey)}</span>
          {sides[s].wired ? (
            <span className={styles.sideTitle}>
              {sides[s].title}
              <CutHint />
            </span>
          ) : (
            <span className={`${styles.sideFacts} ${styles.sideEmpty}`}>
              {t(`${K}.inputs.${s}Hint` as TranslationKey)}
              <CutHint />
            </span>
          )}
          <span className={styles.sideFacts}>{facts?.(s)}</span>
          {cells[s === 'a' ? DIFF_SAME : DIFF_CHANGES]}
        </div>
      ))}
      <div
        ref={anchors?.get(DIFF_PATCH) as React.Ref<HTMLDivElement> | undefined}
        className={`${styles.side} ${styles.patch}`}
        data-node-canvas-port-row
      >
        {cells[DIFF_PATCH]}
      </div>
    </div>
  );
}

/** The rows of a Diff whose value is covered: its ports stay where they are */
function CoveredRows({
  node,
  anchors,
}: {
  node: string;
  anchors?: Map<string, React.RefObject<HTMLElement | null>>;
}) {
  const { t } = useTranslation();
  const a = useSide(node, 'a');
  const b = useSide(node, 'b');
  const covered = (output: string) => (
    <>
      <OutputName output={output} />
      <span className={`${styles.outputWords} ${nodeStyles.stripQuiet}`}>
        {t('tools.bitsmixer.covered.word')}
      </span>
    </>
  );
  return (
    <DiffRows
      sides={{ a, b }}
      anchors={anchors}
      cells={Object.fromEntries([DIFF_SAME, DIFF_CHANGES, DIFF_PATCH].map(o => [o, covered(o)]))}
    />
  );
}

interface DiffViewProps extends MonitorViewProps<DiffMonitorModel> {
  anchors?: Map<string, React.RefObject<HTMLElement | null>>;
}

export const DiffMonitorView = coverable(DiffMonitorViewImpl, {
  head: ({ node, anchors }: DiffViewProps) => <CoveredRows node={node.id} anchors={anchors} />,
});

function DiffMonitorViewImpl({
  node,
  size: corner,
  barRef: nodeBar,
  corner: cornerHandle,
  anchors,
}: DiffViewProps) {
  const { t, i18n } = useTranslation();
  const ensureClient = useViewClient();
  const ownBar = useRef<HTMLDivElement>(null);
  const barRef = nodeBar ?? ownBar;
  const moreRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const number = useCallback((n: number) => n.toLocaleString(i18n.language), [i18n.language]);

  // ---- the sides and the mode, as the projection has them
  const a = useSide(node.id, 'a');
  const b = useSide(node.id, 'b');
  const sides = useMemo(() => ({ a, b }), [a, b]);
  const plan = useMemo(
    () => diffPlan(node, s => ({ kind: sides[s].kind, end: sides[s].end })),
    [node, sides]
  );
  const endA = plan.sides.a?.end ?? null;
  const endB = plan.sides.b?.end ?? null;
  // The sides of bytes a Detect encoding reads (their encoding; in Auto, whether they're text). With
  // no diff to run the engine has no such op
  const detects = plan.run ? DIFF_SIDES.filter(x => plan.sides[x]?.detect).join(',') : '';

  // A side wired from a source with no value (no file chosen, an input missing upstream)
  const lacking = useSheetStore(s => missingInput(s, node.id));
  // The engine's own problem (it stopped, two restarts in a row): a read it ended shows it
  const problem = useEngineStore(s => s.problem);
  const upstreamA = useOutputState(a.source, a.port)?.error;
  const upstreamB = useOutputState(b.source, b.port)?.error;
  const [client, setClient] = useState<BmClient | null>(null);
  useEffect(() => {
    let gone = false;
    void ensureClient().then(c => {
      if (!gone) setClient(c);
    });
    return () => {
      gone = true;
    };
  }, [ensureClient]);
  // Cancelled: its reads stop. On its own ring, Run reads again; a source's cancel is the source's
  // to run (its strip), the body only says so
  const sourceCancelled = useEngineStore(
    s =>
      (!!a.source && s.cancelled[a.source] === true) ||
      (!!b.source && s.cancelled[b.source] === true)
  );
  const cancelledHere = useEngineStore(s => s.cancelled[node.id] === true) && !sourceCancelled;
  const cancelled = cancelledHere || sourceCancelled;

  // ---- the detections: each side's encoding, and in Auto which diff runs
  const detectKey = useEngineStore(s =>
    detects
      .split(',')
      .filter(Boolean)
      .map(x => s.keys[diffDetectId(node.id, x as DiffSide)] ?? '')
      .join('|')
  );
  const detectionKey = `${detects}|${detectKey}|${endA}|${endB}`;
  // The detections' states: a read that ended with no answer (the engine didn't have the op yet)
  // is read again once an op's state changes
  const detectStates = useEngineStore(s =>
    detects
      .split(',')
      .filter(Boolean)
      .map(x => s.status[diffDetectId(node.id, x as DiffSide)]?.state ?? '')
      .join('|')
  );
  const [detected, setDetected] = useState<{
    key: string;
    sides?: Partial<Record<DiffSide, SideText>>;
    error?: unknown;
  } | null>(null);
  useEffect(() => {
    if (!client || !detects || cancelled) return;
    let gone = false;
    const stop = new AbortController();
    const list = detects.split(',') as DiffSide[];
    const ids = list.map(x => diffDetectId(node.id, x));
    const read = clientReads(client, stop.signal);
    void untilAnswer(
      async () => {
        const out: Partial<Record<DiffSide, SideText>> = {};
        for (const x of list) out[x] = await readDetection(read, node.id, x);
        return out;
      },
      ids,
      () => gone
    ).then(
      got => !gone && setDetected({ key: detectionKey, sides: got }),
      (e: unknown) => !gone && setDetected({ key: detectionKey, error: e })
    );
    return () => {
      gone = true;
      stop.abort();
    };
  }, [client, detects, detectionKey, detectStates, node.id, cancelled]);
  const detection = useMemo<Partial<Record<DiffSide, SideText>> | null>(
    () =>
      !detects ? {} : detected?.key === detectionKey && detected.sides ? detected.sides : null,
    [detects, detected, detectionKey]
  );
  // The diff that answers: the node's mode, or in Auto Lines when every detection found text
  let mode: DiffMode | null = null;
  if (plan.run === 'lines' || plan.run === 'bytes') mode = plan.run;
  else if (plan.run === 'auto' && detection)
    mode = DIFF_SIDES.every(x => !plan.sides[x]?.detect || detection[x]?.found) ? 'lines' : 'bytes';
  // Each side's reading: a text's UTF-8, or the encoding its detection names
  const liveReadings = useMemo(() => {
    if (!detection) return null;
    const of = (x: DiffSide): SideReading =>
      sideReading(plan.sides[x]?.detect ? detection[x] : undefined);
    return { a: of('a'), b: of('b') };
  }, [detection, plan]);
  // ---- the diff's answer
  const answerId = mode === 'bytes' ? diffBytesId(node.id) : diffNodeId(node.id);
  const epoch = useEngineStore(s => (mode ? s.keys[answerId] : undefined));
  // The engine stops at one of its own ops, whose reads wait
  const stopA = useStop(detects.includes('a') ? diffDetectId(node.id, 'a') : null, undefined, true);
  const stopB = useStop(detects.includes('b') ? diffDetectId(node.id, 'b') : null, undefined, true);
  const stopHere = useStop(mode ? answerId : null, undefined, true);
  const stop = stopA ?? stopB ?? stopHere;
  const failure = upstreamA ?? upstreamB ?? stop;
  const failedNode = useErrorNodeTitle(failure) || (upstreamA ? a : b).title;
  const failedText =
    missingSecretText(failure) ?? t('tools.bitsmixer.strip.upstream', { node: failedNode });
  // In Auto the diff not chosen is gated off: its value (no ranges, no hunks) is never an answer.
  // Its key is kept, so once a mode is picked that diff is read only under a key of its own: the
  // sheet changes at once, the keys only when the engine has the new graph
  const unchosenId = mode === 'bytes' ? diffNodeId(node.id) : diffBytesId(node.id);
  const unchosenKey = useEngineStore(s =>
    plan.run === 'auto' && mode && detects ? s.keys[unchosenId] : undefined
  );
  const [gatedKey, setGatedKey] = useState<{ id: string; key: string } | null>(null);
  if (unchosenKey !== undefined && (gatedKey?.id !== unchosenId || gatedKey.key !== unchosenKey))
    setGatedKey({ id: unchosenId, key: unchosenKey });
  const gatedRead = gatedKey?.id === answerId && gatedKey.key === epoch;
  const [answer, setAnswer] = useState<{
    key: string;
    answer?: DiffAnswer;
    error?: unknown;
  } | null>(null);
  const answerKey = `${mode}|${epoch}|${endA}|${endB}`;
  // The diff's state, for the same reason: its answer is read again once it changes
  const answerState = useEngineStore(s => (mode ? (s.status[answerId]?.state ?? '') : ''));
  useEffect(() => {
    if (!client || !mode || epoch === undefined || gatedRead || cancelled) return;
    let gone = false;
    const stop = new AbortController();
    void untilAnswer(
      () => readAnswer(clientReads(client, stop.signal), node.id, mode),
      [answerId],
      () => gone
    ).then(
      got => !gone && setAnswer({ key: answerKey, answer: got }),
      (e: unknown) => !gone && setAnswer({ key: answerKey, error: e })
    );
    return () => {
      gone = true;
      stop.abort();
    };
  }, [client, mode, epoch, node.id, answerId, answerKey, answerState, gatedRead, cancelled]);
  const current = answer?.key === answerKey ? answer : null;
  const liveResult = current?.answer && current.answer.mode === mode ? current.answer : null;

  // ---- what's drawn: the answer and the readings it's read with. While the next one is under way
  // (an edit, the detections read again) the last stays for a moment, with its mode, so the rows never
  // blink; anything that ends the wait (a failure, a side unwired or with no value, a cancel) drops it
  const detectionFailed = !!detects && detected?.key === detectionKey && !!detected.error;
  const blocked =
    DIFF_SIDES.some(x => !sides[x].wired || sides[x].kind === 'other') ||
    lacking === DIFF_A ||
    lacking === DIFF_B ||
    !!upstreamA ||
    !!upstreamB ||
    cancelled ||
    !!current?.error ||
    detectionFailed ||
    !!stop;
  const fresh =
    liveResult && liveReadings && epoch !== undefined
      ? { result: liveResult, readings: liveReadings, run: plan.run, key: epoch }
      : null;
  const [held, setHeld] = useState<typeof fresh>(null);
  if (fresh && (held?.result !== fresh.result || held.readings !== fresh.readings)) setHeld(fresh);
  else if (!fresh && blocked && held) setHeld(null);
  // A mode picked (the chip) shows at once: the last answer stays only under the same choice
  const isLate = useIsLate(!!fresh || !held);
  const shown = fresh ?? (blocked || isLate || held?.run !== plan.run ? null : held);
  const isOld = useIsOld(!!fresh || !held) && !!shown;
  const result = shown?.result ?? null;
  const resultKey = shown?.key;
  const readings = shown?.readings ?? liveReadings;
  // The mode drawn: the answer's, else the one chosen; unknown while Auto's detections are read
  const shownMode: DiffMode | null = result?.mode ?? mode;
  // The chip: the shown answer's mode, else the node's own; "…" only while Auto detects, never
  // beside a cancel or a failure
  const chipMode: DiffMode | null =
    shownMode ?? (node.mode === 'lines' || node.mode === 'bytes' ? node.mode : null);
  // A CJK encoding's codec is a chunk of its own: nothing is drawn in it until it's here
  const readyA = useEncodingReady(readings?.a.enc ?? UTF8_READING.enc);
  const readyB = useEncodingReady(readings?.b.enc ?? UTF8_READING.enc);

  const readers = useMemo(
    () =>
      client && result && readings && readyA && readyB
        ? sideReaders(
            clientReads(client),
            node.id,
            { a: endA, b: endB },
            { a: readings.a.unit, b: readings.b.unit }
          )
        : null,
    [client, result, readings, readyA, readyB, node.id, endA, endB]
  );

  // Each side's line ending (its first line's): the bar shows them when they differ
  const [endings, setEndings] = useState<{
    readers: unknown;
    a: string | null;
    b: string | null;
  } | null>(null);
  useEffect(() => {
    if (!readers || result?.mode !== 'lines') return;
    let gone = false;
    void Promise.all([readers.a.firstEnding(), readers.b.firstEnding()]).then(
      ([x, y]) => {
        if (!gone) setEndings({ readers, a: x, b: y });
      },
      () => undefined
    );
    return () => {
      gone = true;
    };
  }, [readers, result?.mode]);
  const endingOf = (s: DiffSide): string | null => {
    if (!endings || endings.readers !== readers || result?.mode !== 'lines') return null;
    const x = endings.a;
    const y = endings.b;
    if (!x || !y || x === y) return null;
    return (s === 'a' ? x : y) === '\r\n' ? 'CRLF' : 'LF';
  };

  // ---- the rows
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(new Set());
  const [top, setTop] = useState(0);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    setUnfolded(new Set());
    setTop(0);
    setLeft(0);
  }, [answerKey]);
  const cw = hexCharWidth();
  const viewWidth = corner.width - 2;
  const viewHeight = corner.height - BAR_HEIGHT - SIDES_HEIGHT;
  const sizes = result?.mode === 'bytes' ? result.summary : null;
  const digits = sizes ? Math.max(8, Math.max(sizes.sizeA, sizes.sizeB, 1).toString(16).length) : 8;
  const layout = useMemo(
    () => fitHexLayout(viewWidth - SCROLLBAR_WIDTH - 2 * cw, digits, cw, 4),
    [viewWidth, digits, cw]
  );
  const rows = useMemo<Rows<LineRow> | Rows<ByteRow> | null>(() => {
    if (!result) return null;
    return result.mode === 'lines'
      ? lineRows(result.hunks, result.summary, unfolded)
      : byteRows(result.ranges, result.summary, layout.rowBytes, unfolded, result.cut);
  }, [result, unfolded, layout.rowBytes]);

  // Lines and rows read for the view, their drawings and each hunk's pairs: kept for the answer
  // and the readers they were made with, never shown beside another's
  const [version, setVersion] = useState(0);
  const compareEndings = node.compareLineEndings;
  const caches = useMemo(
    () => ({
      // A read's bytes, its failure (shown in its row), or null while it's read
      reads: new Map<string, Read | null>(),
      drawn: new Map<string, DrawnLine>(),
      pairs: new Map<number, HunkPairs>(),
      of: { result, readers, rowBytes: layout.rowBytes, compareEndings },
    }),
    [result, readers, layout.rowBytes, compareEndings]
  );
  const fetch = useCallback(
    (key: string, read: (r: SideLines) => Promise<Bytes>, side: DiffSide): Read | undefined => {
      const map = caches.reads;
      if (map.has(key)) return map.get(key) ?? undefined;
      map.set(key, null);
      const r = readers?.[side];
      if (r) {
        read(r).then(
          got => {
            map.set(key, got);
            setVersion(v => v + 1);
          },
          (e: unknown) => {
            map.set(key, { error: failureText(e) });
            setVersion(v => v + 1);
          }
        );
      }
      return undefined;
    },
    [readers, caches]
  );
  const rawLine = useCallback(
    (side: DiffSide, n: number) => fetch(`${side}:${n}`, r => r.line(n, VIEW_LINE), side),
    [fetch]
  );
  const lineKeys = useCallback(
    (side: DiffSide, n: number, bytes: Uint8Array) =>
      cellsOf(bytes, readings?.[side] ?? UTF8_READING, n === 0),
    [readings]
  );
  const drawLine = useCallback(
    (side: DiffSide, n: number, pair: number | null): DrawnLine | string | undefined => {
      const key = `${side}:${n}:${pair ?? ''}`;
      const kept = caches.drawn.get(key);
      if (kept) return kept;
      const mine = rawLine(side, n);
      if (!mine) return undefined;
      if ('error' in mine) return mine.error;
      const otherSide = side === 'a' ? 'b' : 'a';
      const read = pair !== null ? rawLine(otherSide, pair) : null;
      if (pair !== null && !read) return undefined;
      // The pair's line failed: this one is drawn without marks
      const other = read && !('error' in read) && pair !== null ? read : null;
      const own = lineKeys(side, n, mine.bytes);
      const theirs = other && pair !== null ? lineKeys(otherSide, pair, other.bytes) : null;
      // Endings compared: every row draws its ending, marked where its pair's differs
      const { cells, marks } = lineDrawing(
        own.cells,
        own.ending,
        theirs ? { keys: theirs.cells.map(c => c.key), ending: theirs.ending } : null,
        compareEndings,
        mine.cut || !!other?.cut
      );
      const drawn = { cells, marks, cut: mine.cut };
      caches.drawn.set(key, drawn);
      return drawn;
    },
    [rawLine, lineKeys, compareEndings, caches]
  );
  const byteRow = useCallback(
    (side: DiffSide, row: number): Uint8Array | string | undefined => {
      if (!sizes) return undefined;
      const size = side === 'a' ? sizes.sizeA : sizes.sizeB;
      const start = row * layout.rowBytes;
      const end = Math.min(size, start + layout.rowBytes);
      if (end <= start) return new Uint8Array(0);
      const got = fetch(
        `${side}@${row}`,
        r => r.bytes(start, end).then(bytes => ({ bytes, cut: false })),
        side
      );
      return got && 'error' in got ? got.error : got?.bytes;
    },
    [fetch, sizes, layout.rowBytes]
  );
  // Each hunk's pairs: by likeness once its lines are read, or by place for a large one
  const pairsOf = useCallback(
    (hunk: number): HunkPairs | null => {
      if (result?.mode !== 'lines' || caches.of.result !== result) return null;
      const kept = caches.pairs.get(hunk);
      if (kept) return kept;
      const h = result.hunks[hunk];
      if (!h) return null;
      if (!pairsByLikeness(h)) {
        const p = placePairs(h);
        caches.pairs.set(hunk, p);
        return p;
      }
      // Every line's read is started before any is waited for
      const keysOf = (side: DiffSide, first: number, n: number) => {
        const out: string[][] = [];
        let waiting = false;
        let failed = false;
        for (let k = 0; k < n; k++) {
          const raw = rawLine(side, first + k);
          if (!raw) waiting = true;
          else if ('error' in raw) failed = true;
          else if (!waiting && !failed)
            out.push(lineKeys(side, first + k, raw.bytes).cells.map(c => c.key));
        }
        return failed ? 'failed' : waiting ? null : out;
      };
      const linesA = keysOf('a', h.a, h.an);
      const linesB = keysOf('b', h.b, h.bn);
      // A line that can't be read: the hunk's lines are paired by place
      if (linesA === 'failed' || linesB === 'failed') {
        const p = placePairs(h);
        caches.pairs.set(hunk, p);
        return p;
      }
      if (!linesA || !linesB) return null;
      const p = alignPairs(linesA, linesB);
      caches.pairs.set(hunk, p);
      return p;
    },
    [result, rawLine, lineKeys, caches]
  );
  const linesProps = useMemo(
    () =>
      result?.mode === 'lines' && rows
        ? {
            rowAt: (i: number): LineRow | undefined => {
              const row = (rows as Rows<LineRow>).rows.at(i);
              if (!row || (row.kind !== 'del' && row.kind !== 'add')) return row;
              const p = pairsOf(row.hunk);
              const h = result.hunks[row.hunk];
              if (!p || !h) return row;
              const j = row.kind === 'del' ? p.del[row.k] : p.add[row.k];
              if (j < 0) return row;
              return { ...row, pair: row.kind === 'del' ? h.b + j : h.a + j };
            },
            digits: String(Math.max(1, result.summary.linesA, result.summary.linesB)).length,
            line: drawLine,
          }
        : undefined,
    [result, rows, drawLine, pairsOf]
  );
  const bytesProps = useMemo(
    () =>
      result?.mode === 'bytes' && rows
        ? { rowAt: (i: number) => (rows as Rows<ByteRow>).rows.at(i), layout, row: byteRow }
        : undefined,
    [result, rows, layout, byteRow]
  );
  const onUnfold = useCallback(
    (i: number) => {
      const row = rows?.rows.at(i);
      if (!row || row.kind !== 'fold') return;
      setUnfolded(u =>
        new Set(u).add(
          'a' in row && result?.mode === 'lines' ? row.a : (row as { row: number }).row
        )
      );
    },
    [rows, result]
  );

  // ---- the words
  const sideName = (s: DiffSide) => t(`${K}.inputs.${s}` as TranslationKey);
  const words = useMemo<DiffWords>(() => {
    const longer = sizes ? lengthDifference(sizes) : null;
    return {
      ...diffFoldWords(t, number),
      stopped: (x, y) =>
        t(`${K}.stopped`, { budget: number(DIFF_BUDGET), a: number(x), b: number(y) }),
      longer: longer
        ? t(`${K}.longer`, {
            side: t(`${K}.inputs.${longer.side}` as TranslationKey),
            count: longer.by,
          })
        : '',
      cut:
        result?.mode === 'bytes'
          ? t(`${K}.cut`, {
              shown: number(result.ranges.length),
              all: number(result.summary.ranges),
            })
          : '',
    };
  }, [t, number, sizes, result]);
  const textWords = useMemo<DiffTextWords>(
    () => ({
      cut: (shown, all) => t(`${K}.cut`, { shown: number(shown), all: number(all) }),
      longer: (side, by) =>
        t(`${K}.longer`, { side: t(`${K}.inputs.${side}` as TranslationKey), count: by }),
      more: n => t(`${K}.more`, { count: n }),
    }),
    [t, number]
  );

  // ---- the change count, same and changes
  let changes: number | null = null;
  let same: boolean | null = null;
  let stopped = false;
  if (result?.mode === 'lines') {
    changes = result.summary.hunks;
    stopped = result.summary.stopped;
    same = changes === 0 && !stopped;
  } else if (result?.mode === 'bytes') {
    const s = result.summary;
    changes = s.ranges + (s.sizeA !== s.sizeB ? 1 : 0);
    same = changes === 0;
  }
  const countText =
    changes === null
      ? ''
      : same
        ? t(`${K}.same`)
        : stopped
          ? t(`${K}.changesStopped`, { budget: number(DIFF_BUDGET) })
          : t(`${K}.changes`, { count: changes });

  // ---- the patch's row: why there is none, or that it's empty. The patch itself is made only for
  // what's wired to it, so no counts: it can hold more lines than the view's (a last line's break)
  let patch = '';
  if (result?.mode === 'bytes') patch = t(`${K}.outputs.patchBytes`);
  else if (stopped) patch = t(`${K}.outputs.patchStopped`);
  else if (result && !result.hunks.length) patch = t(`${K}.outputs.patchEmpty`);

  // ---- Copy and Save: the patch, or the ranges
  const names = { a: a.title || sideName('a'), b: b.title || sideName('b') };
  const pieces = useMemo(() => {
    if (!result) return null;
    if (result.mode === 'lines') {
      // No change, or a diff its budget stopped: there is no patch
      if (!result.hunks.length || result.summary.stopped) return null;
      return () => patchPieces(node.id, names, ensureClient);
    }
    if (!readers || resultKey === undefined) return null;
    return () =>
      rangesPieces(
        node.id,
        resultKey,
        { a: endA, b: endB },
        result,
        names,
        textWords,
        ensureClient
      );
    // names: the titles, as words
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id, result, resultKey, readers, endA, endB, names.a, names.b, textWords]);
  const copy = useMonitorCopy({
    read: pieces
      ? async () => {
          try {
            const max = () => new RowValueError('tooLarge');
            return utf8.decode(await joinPieces(pieces(), COPY_MAX, max));
          } catch (e) {
            throw e instanceof SaveValueChanged ? new RowValueError('changed') : e;
          }
        }
      : null,
  });
  const saveName = suggestedName(
    givenName(node),
    `${names.a} - ${names.b}`,
    shownMode === 'bytes' ? '.txt' : '.diff'
  );
  const text = useMemo<MonitorText>(() => ({ name: saveName, pieces }), [saveName, pieces]);
  // This view's text, held while it's open (the node's and the sidebar's are both views)
  const view = useRef({});
  useEffect(() => {
    useMonitorTexts.getState().hold(node.id, view.current, text);
  }, [node.id, text]);
  useEffect(() => {
    const id = node.id;
    const me = view.current;
    return () => useMonitorTexts.getState().release(id, me);
  }, [node.id]);

  // ---- previous and next
  const count = rows?.rows.count ?? 0;
  const maxTop = Math.max(0, count - diffRowsFor(viewHeight));
  const goNext = rows ? nextChange(rows.changes, top, maxTop) : null;
  const goPrevious = rows ? previousChange(rows.changes, top) : null;

  // ---- a read's failure in words: a side with no value says so (no failure), an engine that
  // went its own problem, any other the error's words
  const failureOf = (e: unknown): { text: string; error: boolean } => {
    if (e instanceof BmError && e.key === 'engine.errors.inputMissing') {
      const side = missingSideOf(e, { a: a.source, b: b.source });
      return {
        text: side ? t(`${K}.noValue`, { side: sideName(side) }) : failureText(e),
        error: false,
      };
    }
    if (e instanceof BmError && e.code === 'engine-gone')
      return { text: problem ? engineProblemWords(t, problem) : failureText(e), error: true };
    return { text: failureText(e), error: true };
  };

  // ---- what the view shows instead of rows
  let empty: string | null = null;
  const missing = DIFF_SIDES.filter(s => !sides[s].wired);
  const other = DIFF_SIDES.find(s => sides[s].wired && sides[s].kind === 'other');
  if (missing.length === 2) empty = t(`${K}.noInput`);
  else if (missing.length === 1) empty = t(`${K}.oneInput`, { side: sideName(missing[0]) });
  else if (other)
    empty = t(`${K}.notCompared`, {
      side: sideName(other),
      type: t(`tools.bitsmixer.types.${sides[other].type}` as TranslationKey, {
        defaultValue: sides[other].type ?? '',
      }),
    });
  else if (lacking === DIFF_A || lacking === DIFF_B)
    empty = t(`${K}.noValue`, { side: sideName(lacking) });
  else if (upstreamA || upstreamB) empty = failedText;
  else if (cancelled && !result) empty = t('tools.bitsmixer.strip.cancelled');
  else if (current?.error) empty = failureOf(current.error).text;
  else if (detected?.key === detectionKey && detected.error) empty = failureOf(detected.error).text;
  else if (!result) empty = stop ? failedText : t(`${K}.running`);

  // ---- the outputs' values beside a failure: as a node's strip shows its own failure (the error,
  // in its colour), one upstream (no value: …), or a cancel
  let failed: { text: string; error: boolean } | null = null;
  if (!result) {
    if (upstreamA || upstreamB || stop)
      failed = {
        text: failedText,
        error: false,
      };
    else if (cancelled) failed = { text: t('tools.bitsmixer.strip.cancelled'), error: false };
    else if (current?.error) failed = failureOf(current.error);
    else if (detected?.key === detectionKey && detected.error) failed = failureOf(detected.error);
  }

  /** An output's name and its value, or the words in its place (`words`: why it has none) */
  const outputCells = (output: string, value: string, words = false) => (
    <>
      <OutputName output={output} />
      {failed || words ? (
        <span
          className={`${styles.outputWords} ${
            failed?.error ? nodeStyles.stripError : nodeStyles.stripQuiet
          }`}
          {...hintProps({ state: failed?.text ?? value })}
          data-bm-diff-output={output}
          data-bm-diff-output-failed={failed?.error ? 'error' : 'quiet'}
        >
          {failed?.text ?? value}
        </span>
      ) : (
        <span className={styles.outputValue} data-bm-diff-output={output}>
          {value}
        </span>
      )}
    </>
  );

  const onMenuToggle = () => setMenuOpen(o => !o);

  return (
    <div
      className={cc([nodeStyles.monitorBody, isOld && nodeStyles.oldView])}
      style={{ height: corner.height }}
      data-bm-diff-monitor={node.id}
      data-bm-diff-mode={shownMode ?? ''}
    >
      <div ref={barRef} className={nodeStyles.monitorBar} style={{ height: BAR_HEIGHT }}>
        <MonitorSizeChip>
          <span
            data-bm-diff-count={changes ?? ''}
            data-bm-diff-same={same === null ? '' : String(same)}
          >
            {countText}
          </span>
        </MonitorSizeChip>
        <span className={nodeStyles.monitorTools} data-monitor-tools>
          <button
            type="button"
            className={nodeStyles.monitorIcon}
            disabled={goPrevious === null}
            aria-label={t(`${K}.previous`)}
            data-bm-diff-previous
            onMouseDown={e => e.stopPropagation()}
            onClick={() => goPrevious !== null && setTop(topFor(goPrevious))}
          >
            <LuArrowUp />
          </button>
          <button
            type="button"
            className={nodeStyles.monitorIcon}
            disabled={goNext === null}
            aria-label={t(`${K}.next`)}
            data-bm-diff-next
            onMouseDown={e => e.stopPropagation()}
            onClick={() => goNext !== null && setTop(Math.min(topFor(goNext), maxTop))}
          >
            <LuArrowDown />
          </button>
          <span className={styles.mode} onMouseDown={e => e.stopPropagation()}>
            <ChoiceChip<DiffMode>
              label={
                chipMode
                  ? t(`${K}.modes.${chipMode}`)
                  : plan.run === 'auto' && !failed
                    ? '…'
                    : t(`${K}.modes.lines`)
              }
              choices={MODES.map(m => ({ value: m, label: t(`${K}.modes.${m}`) }))}
              current={chipMode}
              tone="quiet"
              hint={t(`${K}.modeHint`)}
              data="diff-mode"
              disabled={!plan.sides.a || !plan.sides.b}
              onPick={m => useSheetStore.getState().setDiffView(node.id, { mode: m })}
            />
          </span>
          <button
            ref={moreRef}
            type="button"
            className={styles.more}
            aria-label={t(`${K}.options`)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            disabled={shownMode === 'bytes'}
            data-bm-diff-options
            onMouseDown={e => e.stopPropagation()}
            onClick={onMenuToggle}
          >
            <LuEllipsis aria-hidden />
          </button>
          {menuOpen && moreRef.current && (
            <ContextMenu
              open
              anchorEl={moreRef.current}
              triggerEl={moreRef.current}
              placement="bottom-end"
              onClose={() => setMenuOpen(false)}
            >
              {OPTIONS.map(o => (
                <ContextMenu.Item
                  key={o}
                  label={t(`${K}.${o}`)}
                  checked={node[o]}
                  onAction={() => {
                    setMenuOpen(false);
                    useSheetStore.getState().setDiffView(node.id, { [o]: !node[o] });
                  }}
                />
              ))}
            </ContextMenu>
          )}
          <MonitorCopyButton kind="diff" copy={copy} disabled={!pieces} />
          <CoverAgain />
          <MonitorSaveButton node={node.id} />
        </span>
      </div>
      <DiffRows
        sides={sides}
        anchors={anchors}
        facts={s => (
          <>
            {result?.mode === 'lines'
              ? t('tools.bitsmixer.nodes.text.lines', {
                  count: s === 'a' ? result.summary.linesA : result.summary.linesB,
                })
              : result?.mode === 'bytes' &&
                formatSize(s === 'a' ? result.summary.sizeA : result.summary.sizeB)}
            {endingOf(s) && (
              <span className={styles.ending} data-bm-diff-ending={s}>
                <MonitorSizeChip>{endingOf(s)}</MonitorSizeChip>
              </span>
            )}
          </>
        )}
        cells={{
          [DIFF_SAME]: outputCells(DIFF_SAME, same === null ? '…' : String(same)),
          [DIFF_CHANGES]: outputCells(DIFF_CHANGES, changes === null ? '…' : String(changes)),
          [DIFF_PATCH]: outputCells(DIFF_PATCH, patch, patch !== ''),
        }}
      />
      {empty !== null || !rows ? (
        <div className={nodeStyles.monitorEmpty} style={{ height: viewHeight }} data-bm-diff-empty>
          {empty ?? t(`${K}.running`)}
          {cancelledHere && !result && (
            // Cancelled on its own ring: Run is here (a source's is on its strip)
            <NodeActionButton className={styles.emptyRun} onClick={() => runtime.run(node.id)}>
              {t('tools.bitsmixer.strip.run')}
            </NodeActionButton>
          )}
        </div>
      ) : (
        <DiffView
          width={viewWidth}
          height={viewHeight}
          charWidth={cw}
          count={count}
          top={top}
          onTop={setTop}
          left={left}
          onLeft={setLeft}
          words={words}
          onUnfold={onUnfold}
          version={version}
          lines={linesProps}
          bytes={bytesProps}
        />
      )}
      {cornerHandle}
      {copy.prepared}
    </div>
  );
}

function DiffMonitorComponent(props: BmNodeProps<DiffMonitorModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const corner = useCornerResize(
    node.id,
    { width: node.width, height: node.height },
    DIFF_MONITOR_MIN_SIZE
  );
  const anchors = useMemo(() => {
    const a = React.createRef<HTMLElement>();
    const b = React.createRef<HTMLElement>();
    const patch = React.createRef<HTMLElement>();
    return new Map<string, React.RefObject<HTMLElement | null>>([
      [DIFF_A, a],
      [DIFF_B, b],
      [DIFF_SAME, a],
      [DIFF_CHANGES, b],
      [DIFF_PATCH, patch],
    ]);
  }, []);
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      ...([DIFF_A, DIFF_B] as const).map(id => ({
        id,
        type: 'receiver' as const,
        x: 0,
        y: id === DIFF_A ? 0.1 : 0.15,
        dataType: 'any',
        glyph: 'circle' as const,
        description: { key: `${K}.inputs.${id}Hint` as TranslationKey },
        positionMode: 'anchor' as const,
        anchorId: id,
        anchorVerticalAlign: 'center' as const,
      })),
      {
        id: DIFF_SAME,
        type: 'transmitter',
        x: 1,
        y: 0.1,
        dataType: 'bool',
        ...portGlyph('bool'),
        description: { key: `${K}.outputs.sameHint` as TranslationKey },
        positionMode: 'anchor',
        anchorId: DIFF_SAME,
        anchorVerticalAlign: 'center',
      },
      {
        id: DIFF_CHANGES,
        type: 'transmitter',
        x: 1,
        y: 0.15,
        dataType: 'number',
        ...portGlyph('number'),
        description: { key: `${K}.outputs.changesHint` as TranslationKey },
        positionMode: 'anchor',
        anchorId: DIFF_CHANGES,
        anchorVerticalAlign: 'center',
      },
      {
        id: DIFF_PATCH,
        type: 'transmitter',
        x: 1,
        y: 0.2,
        dataType: 'text',
        ...portGlyph('text'),
        description: { key: `${K}.outputs.patchHint` as TranslationKey },
        positionMode: 'anchor',
        anchorId: DIFF_PATCH,
        anchorVerticalAlign: 'center',
      },
    ],
    []
  );
  return (
    <BmNodeFrame
      {...props}
      {...monitorHeader(node, t(`${K}.viewOnly`))}
      width={corner.width}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchors}
    >
      <DiffMonitorView
        node={node}
        place="node"
        size={corner}
        anchors={anchors}
        corner={<CornerHandle title={t(`${K}.resize`)} onMouseDown={corner.onResizeDown} />}
      />
    </BmNodeFrame>
  );
}

export const DiffMonitorNode = memo(DiffMonitorComponent);
