/**
 * The text monitor (bitsmixer-nodes.md 2.5; UI.md, "The text monitor"): the value wired into it as
 * text, with line numbers, wrapped, scrolled through the whole value with the engine's 64 KB
 * windows (the hex monitor's reads, `use-hex-windows.ts`: the stale layer, pins, priorities). It
 * never receives the whole value:
 * - **the decoding is the monitor's**, a selector on its bar (the encoding control): a `text`
 *   value is UTF-8; a `bytes` value is decoded here, in the page, with the encodings' table. A
 *   change of it changes what's shown, never the value. A new view is on Auto: the
 *   engine's Detect encoding names the encoding (`use-auto-encoding.ts`), the bar says which;
 * - **line numbers** come from the engine's line index (`use-line-index.ts`), a count of newlines
 *   per block; until a block's count before it is known, its lines show byte offsets;
 * - **the bar:** the size and the lines, the encoding, Go to line, Start, End and Copy; the corner
 *   handle resizes the node, as the hex monitor's does.
 */
import cc from 'classcat';
import { isList, itemOf } from '@shared/tools/bitsmixer/list-types';
import { ListStepper } from '@/bitsmixer/features/lists/list-stepper';
import { useListFacts } from '@/bitsmixer/features/lists/use-list';
import { viewItemId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { pageStateKey } from '@/bitsmixer/stores/open-chain';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MonitorSaveButton } from '@/bitsmixer/features/save/monitor-save-button';
import { coverable, CoverAgain } from '@/bitsmixer/features/secrets/view-cover';
import { LuArrowDownToLine, LuArrowUpToLine, LuLocateFixed } from 'react-icons/lu';
import {
  encodingOrDefault,
  replacedText,
  type TextEncoding,
} from '@shared/tools/bitsmixer/encodings/encodings';
import { hintProps } from '@ui/controls/hint-tooltip';
import { useEditPopper } from '@ui/edit-popper';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { CutHint, HoverHint } from '@ui/controls/hint-tooltip';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import type { TranslationKey } from '@i18n';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { recordJsonId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useRangeIn } from '@/bitsmixer/stores/highlight';
import { EncodingPicker } from '@/bitsmixer/features/encoding-picker/encoding-picker';
import { HEX_FONT } from '@/bitsmixer/features/hex/hex-render';
import { parseOffset, ROWS_PER_WINDOW } from '@/bitsmixer/features/hex/hex-windows';
import { useHexWindows } from '@/bitsmixer/features/hex/use-hex-windows';
import { BLOCK } from '@shared/tools/bitsmixer/line-index';
import { layoutBlock, rowAt, type BlockLayout } from '@/bitsmixer/features/text/text-layout';
import { moveAnchor, type Anchor } from '@/bitsmixer/features/text/text-rows';
import {
  gutterChars,
  textCols,
  TextView,
  type Selection,
} from '@/bitsmixer/features/text/text-view';
import { useLineIndex } from '@/bitsmixer/features/text/use-line-index';
import { useSteadyText } from '@/bitsmixer/utils/use-steady-text';
import { useOutputState, useStop } from './use-wired-source';
import { useFailedText, useInputErrorText } from './error-node-title';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { firstOutputPort, portOf } from '@shared/tools/bitsmixer/edit/wires';
import {
  MONITOR_IN,
  TEXT_AUTO,
  type TextMonitorNode as TextMonitorModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { TEXT_MONITOR_MIN_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import {
  autoEncodingId,
  useAutoEncoding,
  type AutoEncoding,
} from '@/bitsmixer/features/text/use-auto-encoding';
import { formatSize } from '@shared/utils/format-size';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { useEncodingReady } from '@/bitsmixer/features/encoding-picker/use-encoding-ready';
import { monitorHeader } from './monitor-header';
import { copyRange, MonitorCopyButton, useMonitorCopy } from './monitor-copy-button';
import { MonitorSizeChip } from './monitor-size-chip';
import { QUERY_OP } from '@shared/tools/bitsmixer/record/record-facts';
import { useRecordFacts } from './record-facts';
import { addFromRecord, RecordChip, RecordInView } from './record-in-view';
import { useRecordJson } from './record-json';
import { ScalarCopy, ScalarInView } from './scalar-value';
import { isScalar } from '@shared/tools/bitsmixer/value-text';
import { useCornerResize } from './use-corner-resize';
import {
  CornerHandle,
  useReadingAnchor,
  useMonitorInput,
  type MonitorViewProps,
} from './monitor-view';
import { useIsOld } from './use-is-late';
import styles from './bm-node.module.scss';

/** The bar over the view, in CSS px */
const BAR_HEIGHT = 30;

let measured = 0;
/** The width of a character of the view's monospace font */
function charWidth(): number {
  if (measured) return measured;
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return 7.2;
  ctx.font = HEX_FONT;
  measured = ctx.measureText('0').width || 7.2;
  return measured;
}

/** Where a jump goes once the block it lands in is laid out */
type Pending = { offset: number } | { line: number } | null;

interface Cached {
  layout: BlockLayout;
  keys: unknown[];
}

/** The text monitor's bar and view: its node's, and the sidebar's (monitor-view.tsx) */
function TextMonitorViewImpl({
  node,
  input,
  visible,
  settings,
  size: corner,
  barRef: nodeBar,
  corner: cornerHandle,
  viewKey,
}: MonitorViewProps<TextMonitorModel, Pick<TextMonitorModel, 'encoding'>>) {
  const { t } = useTranslation();
  const ownBar = useRef<HTMLDivElement>(null);
  const barRef = nodeBar ?? ownBar;
  const bodyRef = useRef<HTMLDivElement>(null);
  const {
    edge,
    noInput,
    endNode: engineSource,
    endPort: inputPort,
    sourcePort,
    type,
  } = useMonitorInput(node.id, input);
  // Out of view (a Report slot scrolled away): no reads, and what's detected and counted stays
  const paused = visible === false;
  const source = edge?.from.node ?? null;
  // The type the wire carries (a list's, item by item)
  const sourceType = type ?? 'bytes';
  const isImage = (itemOf(sourceType) ?? sourceType) === 'image';
  const sourceIsText = (itemOf(sourceType) ?? sourceType) === 'text';
  const isListValue = isList(sourceType);
  const sourceCancelled = useEngineStore(s =>
    engineSource ? s.cancelled[engineSource] === true : false
  );
  // A record: no text drawn, what it is in its place
  const sourceKind = useSheetStore(s => {
    const from = edge ? s.nodes.find(n => n.id === edge.from.node) : undefined;
    if (!edge || !from || portOf(from, edge.from.port)?.type !== 'record') return 'value';
    return from.kind === 'op' && from.op === QUERY_OP ? 'query' : 'record';
  });
  const isRecord = sourceKind !== 'value';
  // A record shows its JSON as text: the hidden Format JSON on its engine end
  // (projection/hidden-ids.ts, recordJsonId); where that refuses (an XML or HTML tree), what the record
  // is, in words
  const engineEnd = useSheetStore(s => {
    if (!edge || !isRecord) return null;
    const e =
      input && engineSource && inputPort
        ? { node: engineSource, port: inputPort }
        : engineEndOf(s, edge.from);
    return e ? `${e.node} ${e.port}` : null;
  });
  const [endNode, endPort] = engineEnd ? engineEnd.split(' ') : [null, null];
  const recordJson = useRecordJson(isRecord && !noInput ? endNode : null, endPort, paused);
  const jsonText = isRecord && recordJson.state !== 'refused' && !!endNode && !!endPort;
  const recordMode = isRecord && !jsonText;
  const endFirstPort = useSheetStore(s => {
    const n = endNode ? s.nodes.find(x => x.id === endNode) : undefined;
    return firstOutputPort(n);
  });
  // A number or a bool, or a list's item of one: its value in one line, not the
  // bytes of its internal form
  const scalarBase = itemOf(sourceType) ?? sourceType;
  const scalar = isScalar(scalarBase) ? scalarBase : null;
  // Another output's bytes or list say what it gave by their own reads: only a record's is asked
  const wired = useOutputState(recordMode || !sourcePort ? engineSource : null, sourcePort);
  const stop = useStop(engineSource, sourcePort, true);
  const failedText = useFailedText(wired?.error ?? stop, source);
  const facts = useRecordFacts(
    recordMode && !noInput ? engineSource : null,
    recordMode,
    sourceKind === 'query',
    endPort && endFirstPort && endPort !== endFirstPort ? endPort : undefined,
    paused
  );
  const canvas = useNodeCanvasEngine();
  // Auto: on bytes only; a text (and a record's JSON) is UTF-8, as it always was
  const utf8Only = sourceIsText || jsonText;
  const encoding = settings?.value.encoding ?? node.encoding;
  const autoOn =
    encoding === TEXT_AUTO && !utf8Only && !!source && !noInput && !recordMode && !scalar;
  const auto = useAutoEncoding(node.id, autoOn, undefined, paused);
  const enc: TextEncoding = encodingOrDefault(
    utf8Only ? 'utf-8' : autoOn ? autoEncodingId(auto) : encoding
  );
  // A CJK encoding's codec is a chunk of its own: nothing is laid out until it's here, nor until
  // Auto has its answer
  const encReady = useEncodingReady(enc) && !(autoOn && auto.state === 'pending');

  const viewHeight = corner.height - BAR_HEIGHT;
  // The first row shown: a sidebar tab's is kept while it stays open on the same value
  const valueKey = useValueKey(engineSource, sourcePort);
  const [anchor, setAnchor] = useReadingAnchor<Anchor>(viewKey, valueKey, { block: 0, row: 0 });
  const [pending, setPending] = useState<Pending>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  // Its bytes are other letters in another encoding, or halves of them: a new one drops it. While
  // Auto has no answer yet, or nothing is shown, the encoding here is only the default
  const shownEncoding = noInput || !source || (autoOn && auto.state === 'pending') ? null : enc.id;
  const [selectedIn, setSelectedIn] = useState(shownEncoding);
  if (shownEncoding !== null && shownEncoding !== selectedIn) {
    setSelectedIn(shownEncoding);
    if (selectedIn !== null) setSelection(null);
  }
  const goToRef = useRef<HTMLButtonElement>(null);
  const { openEditPopper, closeEditPopper } = useEditPopper();

  // The blocks under the view and the next one: two windows' worth of the hex monitor's rows
  const view = useMemo(
    () => ({ firstRow: anchor.block * ROWS_PER_WINDOW, rows: 2 * ROWS_PER_WINDOW }),
    [anchor.block]
  );
  const active = source !== null && !noInput && !recordMode && !isImage;
  // A list: one item at a time, from the hidden Item at the glue puts on it, so the
  // view and its line index read just that item
  const listPort = useSheetStore(s => {
    if (!edge || !isListValue) return undefined;
    const end =
      input && engineSource && inputPort
        ? { node: engineSource, port: inputPort }
        : engineEndOf(s, edge.from);
    if (!end) return undefined;
    const n = s.nodes.find(x => x.id === end.node);
    const first = firstOutputPort(n);
    return end.port !== first ? end.port : undefined;
  });
  const listFacts = useListFacts(
    engineSource ?? '',
    listPort,
    isListValue && active && !!engineSource,
    paused
  );
  const listInfo = listFacts.state === 'value' ? listFacts.facts.info : null;
  // Inside an instance, the view's item is the instance's (its path's), not a tab node's
  const stateKey = pageStateKey(node.id);
  const step = usePinDrafts(s => s.steps[stateKey] ?? 0);
  const listView = useMemo(
    () => ({
      info: listInfo,
      index: listInfo ? Math.min(step, Math.max(0, listInfo.count - 1)) : 0,
      setIndex: (i: number) => usePinDrafts.getState().setStep(stateKey, i),
    }),
    [listInfo, step, stateKey]
  );
  const shownSource = isListValue
    ? viewItemId(node.id)
    : jsonText
      ? recordJsonId(endNode, endPort)
      : engineSource;
  // Another output than its node's first: its own port's windows
  const shownPort = jsonText ? 'out' : isListValue ? undefined : sourcePort;
  const windows = useHexWindows(
    active && !(isListValue && listInfo?.count === 0) ? shownSource : null,
    view,
    null,
    // The hidden Format JSON has one output
    jsonText ? undefined : shownPort,
    paused
  );
  const extent = windows.shownExtent;
  const size = windows.shownSize;
  const lastBlock = Math.max(0, Math.ceil(extent / BLOCK) - 1);

  // Another source: from the start, nothing selected (the first one's place is the anchor's)
  const shownSourceOnce = useRef(source);
  useEffect(() => {
    if (shownSourceOnce.current === source) return;
    shownSourceOnce.current = source;
    setAnchor({ block: 0, row: 0 });
    setPending(null);
    setSelection(null);
  }, [source, setAnchor]);

  // Every block is counted, in the background, a chunk at a time: a value of unknown size (a
  // stream) until its counts end
  const wanted = size !== null ? Math.ceil(size / BLOCK) : Number.MAX_SAFE_INTEGER;
  // On Auto, once it has its answer (the glue adds the index then, in the encoding's units)
  const index = useLineIndex(
    node.id,
    active && !scalar && !(autoOn && auto.state === 'pending'),
    wanted,
    size !== null,
    paused
  );

  const cw = charWidth();
  const gutter = gutterChars(index.total, extent);
  const cols = textCols(corner.width - 2, gutter, cw);

  // The blocks' layouts, kept while their windows, their neighbours', the encoding and the
  // columns are the same
  const cache = useRef(new Map<number, Cached>());
  const layoutOf = useCallback(
    (block: number): BlockLayout | null => {
      const bytes = windows.shownWindow(block);
      if (!bytes || !encReady) return null;
      const prevWin = block > 0 ? windows.shownWindow(block - 1) : null;
      const nextWin = (block + 1) * BLOCK < extent ? windows.shownWindow(block + 1) : null;
      const ended = size !== null || bytes.byteLength < BLOCK;
      const keys = [bytes, prevWin, nextWin, enc.id, cols, ended];
      const hit = cache.current.get(block);
      if (hit && hit.keys.every((k, i) => k === keys[i])) return hit.layout;
      const layout = layoutBlock({
        enc,
        block,
        bytes,
        prevTail: block === 0 ? null : (prevWin ?? undefined),
        next: nextWin ?? (ended ? null : undefined),
        cols,
      });
      cache.current.set(block, { layout, keys });
      if (cache.current.size > 16) {
        for (const k of cache.current.keys()) {
          if (Math.abs(k - block) > 4) cache.current.delete(k);
        }
      }
      return layout;
    },
    // windows.version: a window came; the function stands for the layouts
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [windows, windows.version, extent, size, enc, encReady, cols]
  );

  /** The row that an offset is in; null while its block isn't here */
  const rowOf = useCallback(
    (offset: number): Anchor | null => {
      const at = Math.min(lastBlock, Math.floor(offset / BLOCK));
      let l = layoutOf(at);
      // The end of a line, or of a letter, of the block before
      if (l && at && offset < l.start) l = layoutOf(at - 1);
      return l && { block: l.block, row: rowAt(l, offset) };
    },
    [layoutOf, lastBlock]
  );

  // A jump lands once its block is laid out: an offset's row, or a line's
  useEffect(() => {
    if (!pending) return;
    if ('offset' in pending) {
      const row = rowOf(pending.offset);
      if (!row) return;
      setAnchor(row);
      setPending(null);
      return;
    }
    // A line: the block whose count before it reaches it, then its row there
    const want = pending.line - 1;
    let block = -1;
    for (let b = 0; b <= lastBlock; b++) {
      const before = index.before(b);
      if (before === null) break;
      const after = index.before(b + 1);
      if (before <= want && (after === null ? b === lastBlock : after > want)) {
        block = b;
        break;
      }
      if (after !== null && after > want) break;
    }
    if (block < 0) return;
    const l = layoutOf(block);
    if (l?.block !== block) {
      if (anchor.block !== block) setAnchor({ block, row: 0 });
      return;
    }
    const before = index.before(block) ?? 0;
    const row = l.rows.findIndex(r => r.lineStart && before + r.newlinesBefore === want);
    setAnchor({ block, row: Math.max(0, row) });
    setPending(null);
  }, [pending, layoutOf, rowOf, lastBlock, index, anchor.block, setAnchor]);

  const jumpToOffset = useCallback(
    (offset: number) => {
      if (offset === Number.POSITIVE_INFINITY) {
        void windows.end().then(end => {
          const last = end !== null ? Math.max(0, Math.ceil(end / BLOCK) - 1) : lastBlock;
          setPending(null);
          setAnchor({ block: last, row: Infinity });
        });
        return;
      }
      const o = Math.max(0, Math.min(offset, Math.max(0, extent - 1)));
      const row = rowOf(o);
      setAnchor(row ?? { block: Math.floor(o / BLOCK), row: 0 });
      setPending(row ? null : { offset: o });
    },
    [windows, extent, lastBlock, rowOf, setAnchor]
  );

  const onScroll = useCallback(
    (by: number) => setAnchor(a => moveAnchor(a, by, layoutOf, lastBlock)),
    [layoutOf, lastBlock, setAnchor]
  );

  // Go to line: the edit popper, from its icon button; `0x…` is a byte offset
  const openGoTo = () => {
    if (!goToRef.current) return;
    openEditPopper({
      anchorEl: goToRef.current,
      defaultValue: '',
      onConfirm: value => {
        const v = value.trim();
        if (/^0x/i.test(v)) {
          const offset = parseOffset(v);
          if (offset === null)
            return { valid: false, error: t('tools.bitsmixer.nodes.text.goToBad') };
          jumpToOffset(offset);
        } else {
          const line = Number(v.replace(/[\s_,]/g, ''));
          if (!Number.isSafeInteger(line) || line < 1)
            return { valid: false, error: t('tools.bitsmixer.nodes.text.goToBad') };
          setPending({ line });
        }
        closeEditPopper();
        return { valid: true };
      },
      onClose: () => undefined,
    });
  };

  const selected = selection !== null && selection.from !== selection.to;
  const { start, end } = copyRange(
    selected
      ? {
          start: Math.min(selection.from, selection.to),
          end: Math.max(selection.from, selection.to),
        }
      : null,
    extent
  );
  const textCopy = useMonitorCopy({
    source: active && enc.ready ? shownSource : null,
    port: shownPort,
    start,
    length: end - start,
    format: bytes => replacedText(enc.decode(bytes)),
  });

  const selectAll = useCallback(() => setSelection({ from: 0, to: extent }), [extent]);

  // A Tree monitor's selected row or an Image view's pixel on this value: selected here, and jumped to
  const range = useRangeIn(input || type === 'image' ? null : engineSource, inputPort);
  useEffect(() => {
    if (!range) return;
    setSelection({ from: range.offset, to: range.offset + range.length });
    jumpToOffset(range.offset);
    // Only a new range moves the view
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range]);

  const listError = isListValue && listFacts.state === 'error' ? listFacts.error : null;
  // Its own words would be of this view
  const inputError = useInputErrorText(stop ? null : (windows.error ?? listError), engineSource);

  // The bar's size and lines
  let sizeText = '';
  const failed = !!(wired?.error || windows.error || listFacts.state === 'error');
  const isCounted = !failed && !stop;
  if (recordMode || scalar || failed) sizeText = '';
  else if (source && !sourceCancelled && size !== null) sizeText = formatSize(size);
  else if (source && !sourceCancelled && extent > 0) {
    sizeText = t('tools.bitsmixer.nodes.hex.sizeSoFar', { size: formatSize(extent) });
  }
  let linesText = '';
  // A total only once the value's size is known: before, the counts can end where nothing has
  // come yet (a new file opening), and "1 line" would show for a moment
  // Nothing counts while the source is cancelled: the words wait with it
  const counts = active && !sourceCancelled;
  if (counts && index.total !== null && size !== null) {
    linesText = t('tools.bitsmixer.nodes.text.lines', { count: index.total + 1 });
  } else if (counts && index.counting) {
    linesText = t('tools.bitsmixer.nodes.text.counting', {
      done: formatSize(Math.min(extent, index.counted * BLOCK)),
      size: size !== null ? formatSize(size) : '…',
    });
  }
  // Not counted yet: the bar keeps what it showed (the last item's lines, stepping a list) and
  // says "Counting lines…" only after half a second (never flashing on every step)
  const linesPending = counts && !scalar && !(index.total !== null && size !== null);
  const linesShown = useSteadyText(
    isCounted ? linesText : '',
    isCounted && linesPending,
    source,
    valueKey
  );
  const offsetsShown = counts && !scalar && index.before(anchor.block) === null && extent > 0;

  const isOld = useIsOld(!windows.stale);
  let empty: string | null = null;
  if (!source) empty = t('tools.bitsmixer.nodes.text.noInput');
  else if (noInput) empty = t('tools.bitsmixer.strip.noInput');
  else if (sourceCancelled) empty = t('tools.bitsmixer.strip.cancelled');
  else if (isImage) empty = t('tools.bitsmixer.image.notShown');
  else if (inputError) empty = inputError;
  else if (isListValue && listInfo?.count === 0) empty = t('tools.bitsmixer.list.noItems');
  else if (!wired && (recordMode ? !facts : extent === 0 && size === null))
    empty = stop ? failedText : t('tools.bitsmixer.nodes.text.loading');
  else if (wired?.error) empty = failedText;

  return (
    <div
      ref={bodyRef}
      className={cc([styles.monitorBody, isOld && styles.oldView])}
      style={{ height: corner.height }}
      data-bm-text-monitor={node.id}
    >
      <div
        ref={barRef}
        data-node-canvas-port-row
        className={styles.monitorBar}
        style={{ height: BAR_HEIGHT }}
      >
        {recordMode && facts && source && !sourceCancelled && !wired?.error ? (
          <RecordChip facts={facts} className={styles.monitorSize} />
        ) : (
          <MonitorSizeChip>{sizeText}</MonitorSizeChip>
        )}
        {linesShown && (
          <span className={styles.monitorAt} data-bm-text-lines>
            {linesShown}
            <CutHint />
          </span>
        )}
        {offsetsShown && (
          <span
            className={styles.monitorAt}
            {...hintProps({ state: t('tools.bitsmixer.nodes.text.offsetsShown') })}
          >
            0x…
          </span>
        )}
        {isListValue && <ListStepper view={listView} />}
        {/* A record shows no text, so the tools for bytes are hidden */}
        <span className={styles.monitorTools} data-monitor-tools>
          {scalar && <ScalarCopy type={scalar} bytes={windows.shownWindow(0)} />}
          <span className={styles.monitorToolItems} hidden={recordMode || scalar !== null}>
            <span
              className={styles.monitorEncoding}
              {...hintProps({
                state: utf8Only ? t('tools.bitsmixer.nodes.text.textIsUtf8') : undefined,
              })}
              data-bm-text-auto={autoOn ? auto.state : undefined}
            >
              <EncodingPicker
                value={!utf8Only && encoding === TEXT_AUTO ? TEXT_AUTO : enc.id}
                label={t('tools.bitsmixer.nodes.text.encoding')}
                disabled={utf8Only || settings?.readOnly}
                extras={utf8Only ? undefined : autoExtras(t, autoOn ? auto : null)}
                onPick={id =>
                  settings
                    ? settings.set({ encoding: id })
                    : useSheetStore.getState().setMonitorEncoding(node.id, id)
                }
              />
            </span>
            <button
              ref={goToRef}
              type="button"
              className={styles.monitorIcon}
              disabled={!active}
              aria-label={t('tools.bitsmixer.nodes.text.goTo')}
              onMouseDown={e => e.stopPropagation()}
              onClick={openGoTo}
            >
              <LuLocateFixed />
              <HoverHint
                kind="help"
                hint={() =>
                  `${t('tools.bitsmixer.nodes.text.goTo')} ${t('tools.bitsmixer.nodes.text.goToHint')}`
                }
              />
            </button>
            <button
              type="button"
              className={styles.monitorIcon}
              disabled={!active}
              aria-label={t('tools.bitsmixer.nodes.text.start')}
              onMouseDown={e => e.stopPropagation()}
              onClick={() => jumpToOffset(0)}
            >
              <LuArrowUpToLine />
              <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.text.start')} />
            </button>
            <button
              type="button"
              className={styles.monitorIcon}
              disabled={!active || windows.findingEnd}
              aria-label={t('tools.bitsmixer.nodes.text.end')}
              onMouseDown={e => e.stopPropagation()}
              onClick={() => jumpToOffset(Number.POSITIVE_INFINITY)}
            >
              <LuArrowDownToLine className={windows.findingEnd ? styles.busyIcon : undefined} />
              <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.text.end')} />
            </button>
            <MonitorCopyButton
              kind="text"
              copy={textCopy}
              disabled={!active || extent === 0}
              selected={selected}
            />
          </span>
          <CoverAgain />
          <MonitorSaveButton node={node.id} input={input} />
        </span>
      </div>
      {empty !== null ? (
        <div className={styles.monitorEmpty} style={{ height: viewHeight }}>
          {empty}
        </div>
      ) : scalar ? (
        <ScalarInView
          type={scalar}
          bytes={windows.shownWindow(0)}
          width={corner.width - 2}
          height={viewHeight}
          loading={t('tools.bitsmixer.nodes.text.loading')}
        />
      ) : recordMode ? (
        <RecordInView
          facts={facts}
          height={viewHeight}
          loading={t('tools.bitsmixer.nodes.text.loading')}
          onTree={() => addFromRecord(canvas, input?.node ?? node.id, 'tree', input?.port)}
          onFormat={() => addFromRecord(canvas, input?.node ?? node.id, 'format', input?.port)}
        />
      ) : (
        <TextView
          width={corner.width - 2}
          height={viewHeight}
          charWidth={cw}
          gutter={gutter}
          anchor={anchor}
          layoutOf={layoutOf}
          lastBlock={lastBlock}
          extent={extent}
          goingTo={pending && 'offset' in pending ? pending.offset : null}
          index={index}
          selection={selection}
          version={windows.version}
          onAnchor={setAnchor}
          onScroll={onScroll}
          onOffset={jumpToOffset}
          onSelection={setSelection}
          onCopy={textCopy.press}
          onSelectAll={selectAll}
        />
      )}
      {cornerHandle}
      {textCopy.prepared}
    </div>
  );
}
/** Memoised: a Report slot gives stable props, so a keystroke elsewhere draws nothing here */
export const TextMonitorView = coverable(memo(TextMonitorViewImpl));

function TextMonitorComponent(props: BmNodeProps<TextMonitorModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const barRef = useRef<HTMLDivElement>(null);
  // The corner handle: the rows are laid out again at the drag's width
  const corner = useCornerResize(
    node.id,
    { width: node.width, height: node.height },
    TEXT_MONITOR_MIN_SIZE
  );
  const anchorRefs = useMemo(
    () => new Map<string, React.RefObject<HTMLElement | null>>([[MONITOR_IN, barRef]]),
    []
  );
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      {
        id: MONITOR_IN,
        type: 'receiver',
        x: 0,
        y: 0.05,
        dataType: 'any',
        // A text port, as the picker draws it: it shows text (bytes it decodes with its selector)
        glyph: 'hollowSquare',
        description: { key: 'tools.bitsmixer.nodes.text.input' as TranslationKey },
        positionMode: 'anchor',
        anchorId: MONITOR_IN,
        anchorVerticalAlign: 'center',
      },
    ],
    []
  );
  return (
    <BmNodeFrame
      {...props}
      {...monitorHeader(node, t('tools.bitsmixer.nodes.text.viewOnly'))}
      width={corner.width}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <TextMonitorView
        node={node}
        place="node"
        size={corner}
        barRef={barRef}
        corner={
          <CornerHandle
            title={t('tools.bitsmixer.nodes.text.resize')}
            onMouseDown={corner.onResizeDown}
          />
        }
      />
    </BmNodeFrame>
  );
}

/**
 * The picker's Auto: its chip, and while it's the value the bar's words for what the
 * detector answered ("Auto: windows-1253", "Auto: UTF-8, nothing detected"); just "Auto" while the
 * answer is coming or there's nothing to detect
 */
function autoExtras(
  t: (key: TranslationKey, v?: Record<string, unknown>) => string,
  auto: AutoEncoding | null
): { id: string; label: string; shown: string; title: string }[] {
  const label = t('tools.bitsmixer.nodes.text.auto');
  let shown = label;
  let title = t('tools.bitsmixer.nodes.text.autoChipHint');
  if (auto?.state === 'detected') {
    shown = t('tools.bitsmixer.nodes.text.autoFound', { encoding: auto.id });
    title = t('tools.bitsmixer.nodes.text.autoFoundHint', { encoding: auto.id });
  } else if (auto?.state === 'nothing') {
    shown = t('tools.bitsmixer.nodes.text.autoNothing');
    title = t('tools.bitsmixer.nodes.text.autoNothingHint');
  } else if (auto?.state === 'unreadable') {
    shown = t('tools.bitsmixer.nodes.text.autoUnreadable', { encoding: auto.id });
    title = t('tools.bitsmixer.nodes.text.autoUnreadableHint', { encoding: auto.id });
  }
  return [{ id: TEXT_AUTO, label, shown, title }];
}

export const TextMonitorNode = memo(TextMonitorComponent);
