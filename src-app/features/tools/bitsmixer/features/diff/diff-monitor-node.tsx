/**
 * The Diff monitor (UI.md, "The Diff monitor"): two values, A and B, compared by line or by byte.
 * Its diff runs in the engine behind it (projection/diff.ts: `<id>~diff`, each side's Auto and line
 * index), read here (diff-read.ts) and drawn as rows (diff-model.ts, diff-view.tsx).
 *
 * - **The bar:** the change count, previous and next change, the mode (Lines or Bytes, chosen for
 *   it until it's picked), the options (Lines: ignore white space, case; compare line endings) in a ⋯
 *   menu, Copy and Save (the unified diff, or the differing ranges as text).
 * - **The sides:** A's and B's rows, each with its input's port on the left (and its twin on the
 *   top edge), and the outputs on the right: `same` beside A, `changes` beside B.
 * - **Auto:** a side of bytes is read as text when an encoding reads it (the Text view's Auto); both
 *   text: Lines, else Bytes.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuArrowDown, LuArrowUp, LuEllipsis } from 'react-icons/lu';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { ContextMenu } from '@ui/menu';
import { CutHint, HoverHint } from '@ui/controls/hint-tooltip';
import { encodingOrDefault } from '@shared/tools/bitsmixer/encodings/encodings';
import { recordJsonId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import {
  DIFF_A,
  DIFF_B,
  DIFF_CHANGES,
  DIFF_SAME,
  type DiffMode,
  type DiffMonitorNode as DiffMonitorModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import {
  DIFF_BUDGET,
  DIFF_SIDES,
  diffNodeId,
  diffPlan,
  diffSideEnd,
  diffValueKind,
  type DiffSide,
  type DiffValueKind,
} from '@shared/tools/bitsmixer/projection/diff';
import { errorText } from '@/bitsmixer/engine/ops';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { missingInput, outputTypeOf } from '@/bitsmixer/stores/ports';
import { DIFF_MONITOR_MIN_SIZE } from '@/bitsmixer/stores/node-sizes';
import { formatSize } from '@/bitsmixer/utils/format';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { monitorHeader } from '@/bitsmixer/features/nodes/monitor-header';
import { portGlyph } from '@/bitsmixer/features/nodes/node-ports';
import { useCornerResize } from '@/bitsmixer/features/nodes/use-corner-resize';
import { CornerHandle, type MonitorViewProps } from '@/bitsmixer/features/nodes/monitor-view';
import { MonitorCopyButton, useMonitorCopy } from '@/bitsmixer/features/nodes/monitor-copy-button';
import { MonitorSizeChip } from '@/bitsmixer/features/nodes/monitor-size-chip';
import { MonitorSaveButton } from '@/bitsmixer/features/save/monitor-save-button';
import { useMonitorTexts, type MonitorText } from '@/bitsmixer/features/save/save-monitor';
import { suggestedName } from '@/bitsmixer/features/save/save-value';
import { hexCharWidth, fitHexLayout } from '@/bitsmixer/features/hex/hex-render';
import { COPY_MAX } from '@/bitsmixer/features/tree/copy';
import { RowValueError } from '@/bitsmixer/features/tree/row-value';
import { ChoiceChip } from '@/bitsmixer/features/check/choice-chip';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { NodeActionButton } from '@/bitsmixer/features/nodes/node-action-button';
import {
  alignPairs,
  byteRows,
  charMarks,
  pairsByLikeness,
  placePairs,
  type HunkPairs,
  endingCells,
  endingMarks,
  endingsOnly,
  lengthDifference,
  lineCells,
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
  clientReads,
  readAnswer,
  sideReaders,
  VIEW_LINE,
  type DiffAnswer,
  type SideLines,
} from './diff-read';
import { joinText, rangesText, unifiedText, type DiffTextWords } from './diff-text';
import {
  DiffView,
  diffRowsFor,
  SCROLLBAR_WIDTH,
  type DiffWords,
  type DrawnLine,
} from './diff-view';
import styles from './diff.module.scss';

const K = 'tools.bitsmixer.nodes.diff';
/** The bar over the sides, in CSS px */
const BAR_HEIGHT = 30;
/** The sides' rows, their padding and rule included */
const SIDES_HEIGHT = 2 * 22 + 7;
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
}

/** A side's wire, as the projection reads it (projection/graph.ts's Diff loop) */
function useSide(monitor: string, side: DiffSide): SideFacts {
  const key = useSheetStore(s => {
    const e = s.edges.find(x => x.to.node === monitor && x.to.port === side);
    if (!e) return '';
    const type = outputTypeOf(s, e.from) ?? '';
    const end = engineEndOf(s, e.from);
    const from = s.nodes.find(n => n.id === e.from.node);
    return JSON.stringify([type, end ? [end.node, end.port] : null, nodeTitle(from)]);
  });
  return useMemo(() => {
    if (!key)
      return { wired: false, title: '', type: undefined, kind: 'other', end: null, source: null };
    const [type, end, title] = JSON.parse(key) as [string, [string, string] | null, string];
    const kind = diffValueKind(type || undefined);
    const at = end
      ? kind === 'record'
        ? `${recordJsonId(end[0], end[1])}.out`
        : `${end[0]}.${end[1]}`
      : null;
    return { wired: true, title, type: type || undefined, kind, end: at, source: end?.[0] ?? null };
  }, [key]);
}

/** An engine error that's no answer yet: asked again (the sync hasn't given it the op yet) */
function again(e: unknown): boolean {
  return (
    e instanceof BmError &&
    (e.code === 'stale' ||
      e.code === 'cancelled' ||
      e.code === 'engine-gone' ||
      e.key === 'engine.errors.graphUnknownNode' ||
      e.key === 'engine.errors.inputMissing')
  );
}

/** A line's cells as drawn and compared: its bytes read as UTF-8, its ending left out */
function cellsOf(raw: Uint8Array) {
  const { body } = splitEnding(raw);
  return lineCells(encodingOrDefault('utf-8').decode(body).segments, body);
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

const RETRIES = 40;
const RETRY_MS = 100;

/** The Diff monitor's bar, sides and rows: its node's, and the sidebar's (monitor-view.tsx) */
export function DiffMonitorView({
  node,
  size: corner,
  barRef: nodeBar,
  corner: cornerHandle,
  anchors,
}: MonitorViewProps<DiffMonitorModel> & {
  anchors?: Map<string, React.RefObject<HTMLElement | null>>;
}) {
  const { t, i18n } = useTranslation();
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
  const mode = plan.mode;
  const endA = diffSideEnd(node.id, 'a', plan);
  const endB = diffSideEnd(node.id, 'b', plan);

  // ---- the diff's answer
  const diffId = diffNodeId(node.id);
  const epoch = useEngineStore(s => s.keys[diffId]);
  // A side wired from a source with no value (no file chosen, an input missing upstream)
  const lacking = useSheetStore(s => missingInput(s, node.id));
  const upstreamA = useEngineStore(s => (a.source ? s.results[a.source]?.error : undefined));
  const upstreamB = useEngineStore(s => (b.source ? s.results[b.source]?.error : undefined));
  const [client, setClient] = useState<BmClient | null>(null);
  useEffect(() => {
    let gone = false;
    void runtime.ensureClient().then(c => {
      if (!gone) setClient(c);
    });
    return () => {
      gone = true;
    };
  }, []);
  const [answer, setAnswer] = useState<{
    key: string;
    answer?: DiffAnswer;
    error?: unknown;
  } | null>(null);
  const answerKey = `${mode}|${epoch}|${endA}|${endB}`;
  // Cancelled (this node, or a side's source): its reads stop, and Run reads again
  const cancelledHere = useEngineStore(s => s.cancelled[node.id] === true);
  const cancelled = useEngineStore(
    s =>
      s.cancelled[node.id] === true ||
      (!!a.source && s.cancelled[a.source] === true) ||
      (!!b.source && s.cancelled[b.source] === true)
  );
  useEffect(() => {
    if (!client || !mode || epoch === undefined || cancelled) return;
    let gone = false;
    const stop = new AbortController();
    void (async () => {
      let last: unknown = null;
      for (let tries = 0; tries < RETRIES && !gone; tries++) {
        try {
          const got = await readAnswer(clientReads(client, stop.signal), node.id, mode);
          if (!gone) setAnswer({ key: answerKey, answer: got });
          return;
        } catch (e) {
          if (again(e)) {
            last = e;
            await new Promise(r => setTimeout(r, RETRY_MS));
            continue;
          }
          if (!gone) setAnswer({ key: answerKey, error: e });
          return;
        }
      }
      // Still no answer after every retry: the last failure is shown, never a wait without end
      if (!gone) setAnswer({ key: answerKey, error: last });
    })();
    return () => {
      gone = true;
      stop.abort();
    };
  }, [client, mode, epoch, node.id, answerKey, cancelled]);
  const current = answer?.key === answerKey ? answer : null;
  const result = current?.answer && current.answer.mode === mode ? current.answer : null;

  const readers = useMemo(
    () =>
      client && result ? sideReaders(clientReads(client), node.id, { a: endA, b: endB }) : null,
    [client, result, node.id, endA, endB]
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

  // Lines and rows read for the view, kept while the value is the same
  const [version, setVersion] = useState(0);
  // A read's bytes, its failure (shown in its row), or null while it's read
  const cache = useRef(new Map<string, Read | null>());
  const drawnCache = useRef(new Map<string, DrawnLine>());
  useEffect(() => {
    cache.current = new Map();
    drawnCache.current = new Map();
    setVersion(v => v + 1);
  }, [readers, layout.rowBytes]);
  const fetch = useCallback(
    (key: string, read: (r: SideLines) => Promise<Bytes>, side: DiffSide): Read | undefined => {
      const map = cache.current;
      if (map.has(key)) return map.get(key) ?? undefined;
      map.set(key, null);
      const r = readers?.[side];
      if (r) {
        read(r).then(
          got => {
            if (cache.current !== map) return;
            map.set(key, got);
            setVersion(v => v + 1);
          },
          (e: unknown) => {
            if (cache.current !== map) return;
            map.set(key, { error: failureText(e) });
            setVersion(v => v + 1);
          }
        );
      }
      return undefined;
    },
    [readers]
  );
  const rawLine = useCallback(
    (side: DiffSide, n: number) => fetch(`${side}:${n}`, r => r.line(n, VIEW_LINE), side),
    [fetch]
  );
  const compareEndings = node.compareLineEndings;
  const drawLine = useCallback(
    (side: DiffSide, n: number, pair: number | null): DrawnLine | string | undefined => {
      const key = `${side}:${n}:${pair ?? ''}`;
      const kept = drawnCache.current.get(key);
      if (kept) return kept;
      const mine = rawLine(side, n);
      if (!mine) return undefined;
      if ('error' in mine) return mine.error;
      const read = pair !== null ? rawLine(side === 'a' ? 'b' : 'a', pair) : null;
      if (pair !== null && !read) return undefined;
      // The pair's line failed: this one is drawn without marks
      const other = read && !('error' in read) ? read : null;
      let cells = cellsOf(mine.bytes);
      let marks: [number, number][] = [];
      if (other) {
        const others = cellsOf(other.bytes);
        // Endings compared, a pair that differs only there: they're drawn, and marked
        if (compareEndings && endingsOnly(mine.bytes, other.bytes)) {
          const ending = splitEnding(mine.bytes).ending;
          cells = [...cells, ...endingCells(cells, ending)];
          marks = endingMarks(cells, ending, splitEnding(other.bytes).ending);
        } else {
          marks = charMarks(
            cells.map(c => c.key),
            others.map(c => c.key)
          ).a;
        }
      }
      const drawn = { cells, marks, cut: mine.cut };
      drawnCache.current.set(key, drawn);
      return drawn;
    },
    [rawLine, compareEndings]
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
  const pairsCache = useRef(new Map<number, HunkPairs>());
  useEffect(() => {
    pairsCache.current = new Map();
  }, [readers]);
  const pairsOf = useCallback(
    (hunk: number): HunkPairs | null => {
      if (result?.mode !== 'lines') return null;
      const kept = pairsCache.current.get(hunk);
      if (kept) return kept;
      const h = result.hunks[hunk];
      if (!h) return null;
      if (!pairsByLikeness(h)) {
        const p = placePairs(h);
        pairsCache.current.set(hunk, p);
        return p;
      }
      const keysOf = (side: DiffSide, first: number, n: number) => {
        const out: string[][] = [];
        for (let k = 0; k < n; k++) {
          const raw = rawLine(side, first + k);
          if (!raw) return null;
          if ('error' in raw) return 'failed';
          out.push(cellsOf(raw.bytes).map(c => c.key));
        }
        return out;
      };
      const linesA = keysOf('a', h.a, h.an);
      const linesB = keysOf('b', h.b, h.bn);
      // A line that can't be read: the hunk's lines are paired by place
      if (linesA === 'failed' || linesB === 'failed') {
        const p = placePairs(h);
        pairsCache.current.set(hunk, p);
        return p;
      }
      if (!linesA || !linesB) return null;
      const p = alignPairs(linesA, linesB);
      pairsCache.current.set(hunk, p);
      return p;
    },
    [result, rawLine]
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
      unchanged: n => t(`${K}.unchanged`, { count: n }),
      identical: n => t(`${K}.identical`, { count: n }),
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
      stopped: (x, y) => t(`${K}.stoppedText`, { a: number(x), b: number(y) }),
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

  // ---- Copy and Save: the unified diff, or the ranges
  const names = { a: a.title || sideName('a'), b: b.title || sideName('b') };
  const pieces = useMemo(() => {
    if (!result || !readers) return null;
    return () =>
      result.mode === 'lines'
        ? unifiedText(result.hunks, result.summary, readers, names, textWords)
        : rangesText(result.ranges, result.summary, result.cut, readers, names, textWords);
    // names: the titles, as words
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, readers, names.a, names.b, textWords]);
  const copy = useMonitorCopy({
    read: pieces ? () => joinText(pieces(), COPY_MAX, () => new RowValueError('tooLarge')) : null,
  });
  const saveName = suggestedName(
    null,
    `${names.a} - ${names.b}`,
    mode === 'bytes' ? '.txt' : '.diff'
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
  else if (upstreamA || upstreamB)
    empty = t('tools.bitsmixer.strip.upstream', { node: upstreamA ? a.title : b.title });
  else if (cancelled && !result) empty = t('tools.bitsmixer.strip.cancelled');
  else if (current?.error) empty = failureText(current.error);
  else if (!result) empty = t(`${K}.running`);

  const onMenuToggle = () => setMenuOpen(o => !o);

  return (
    <div
      className={nodeStyles.monitorBody}
      style={{ height: corner.height }}
      data-bm-diff-monitor={node.id}
      data-bm-diff-mode={mode ?? ''}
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
        <span className={nodeStyles.monitorTools} data-bm-monitor-tools>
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
              label={mode ? t(`${K}.modes.${mode}`) : t(`${K}.modes.lines`)}
              choices={MODES.map(m => ({ value: m, label: t(`${K}.modes.${m}`) }))}
              current={mode}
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
            disabled={mode === 'bytes'}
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
          <MonitorSaveButton node={node.id} />
        </span>
      </div>
      <div className={styles.sides}>
        {DIFF_SIDES.map(s => {
          const f = sides[s];
          const output = s === 'a' ? DIFF_SAME : DIFF_CHANGES;
          const value =
            s === 'a'
              ? same === null
                ? '…'
                : String(same)
              : changes === null
                ? '…'
                : String(changes);
          let facts = '';
          if (result?.mode === 'lines') {
            const n = s === 'a' ? result.summary.linesA : result.summary.linesB;
            facts = t('tools.bitsmixer.nodes.text.lines', { count: n });
          } else if (result?.mode === 'bytes') {
            facts = formatSize(s === 'a' ? result.summary.sizeA : result.summary.sizeB);
          }
          return (
            <div
              key={s}
              ref={anchors?.get(s) as React.Ref<HTMLDivElement> | undefined}
              className={styles.side}
              data-node-canvas-port-row
              data-bm-diff-side={s}
            >
              <span className={styles.letter}>{sideName(s)}</span>
              {f.wired ? (
                <span className={styles.sideTitle}>
                  {f.title}
                  <CutHint />
                </span>
              ) : (
                <span className={`${styles.sideFacts} ${styles.sideEmpty}`}>
                  {t(`${K}.inputs.${s}Hint` as TranslationKey)}
                  <CutHint />
                </span>
              )}
              <span className={styles.sideFacts}>
                {facts}
                {endingOf(s) && (
                  <span className={styles.ending} data-bm-diff-ending={s}>
                    <MonitorSizeChip>{endingOf(s)}</MonitorSizeChip>
                  </span>
                )}
              </span>
              <span className={styles.outputName}>
                {t(`${K}.outputs.${output}` as TranslationKey)}
                <HoverHint hint={() => t(`${K}.outputs.${output}Hint` as TranslationKey)} />
              </span>
              <span className={styles.outputValue} data-bm-diff-output={output}>
                {value}
              </span>
            </div>
          );
        })}
      </div>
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
    return new Map<string, React.RefObject<HTMLElement | null>>([
      [DIFF_A, a],
      [DIFF_B, b],
      [DIFF_SAME, a],
      [DIFF_CHANGES, b],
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
      menu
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
