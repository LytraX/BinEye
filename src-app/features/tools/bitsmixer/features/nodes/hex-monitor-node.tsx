/**
 * The hex monitor (bitsmixer-nodes.md 2.5; UI.md, "The hex monitor"): an input port and a hex view
 * of the value wired into it, scrolled through the whole value with 64 KB windows asked as the
 * view moves. A bar over the view: the value's size, and icon buttons for Go to offset (the edit
 * popper), Start and End. Its size is the node's: the corner handle resizes it (`useCornerResize`:
 * laid out live, written to the sheet on release, the windows asked once the size settles).
 *
 * The view uses an eye icon and a darker byte grid to distinguish it from a bytes editor.
 */
import cc from 'classcat';
import { isList, itemOf } from '@shared/tools/bitsmixer/list-types';
import { isScalar } from '@shared/tools/bitsmixer/value-text';
import {
  ListStepper,
  sharedListKey,
  useItemStep,
  useListView,
} from '@/bitsmixer/features/lists/list-stepper';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MonitorSaveButton,
  useMonitorSaveBlocked,
} from '@/bitsmixer/features/save/monitor-save-button';
import { coverable, CoverAgain } from '@/bitsmixer/features/secrets/view-cover';
import { LuArrowDownToLine, LuArrowUpToLine, LuLocateFixed } from 'react-icons/lu';
import { useEditPopper } from '@ui/edit-popper';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { CutHint, HoverHint } from '@ui/controls/hint-tooltip';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import type { TranslationKey } from '@i18n';
import { HexView, rowsFor, SCROLLBAR_WIDTH } from '@/bitsmixer/features/hex/hex-view';
import { fitHexLayout } from '@/bitsmixer/features/hex/hex-render';
import {
  bytesView,
  clampFirstRow,
  parseOffset,
  ROW_BYTES,
  rowCount,
  rowForOffset,
} from '@/bitsmixer/features/hex/hex-windows';
import { useHexWindows } from '@/bitsmixer/features/hex/use-hex-windows';
import { useOutputState, useStop } from './use-wired-source';
import { useFailedTitle, useInputErrorText } from './error-node-title';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { firstOutputPort, outputTypeOf, portOf } from '@shared/tools/bitsmixer/edit/wires';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { useHighlight, useRangeIn } from '@/bitsmixer/stores/highlight';
import { HEX_MONITOR_MIN_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import {
  MONITOR_IN,
  type HexMonitorNode as HexMonitorModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { formatSize } from '@shared/utils/format-size';
import { hexOffset, hexPairs } from '@shared/utils/hex';
import { offsetDigits } from '@shared/tools/bitsmixer/byte-text';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { monitorHeader } from './monitor-header';
import {
  copyRange,
  MonitorCopyButton,
  useMonitorCopy,
  type ByteRange,
} from './monitor-copy-button';
import { imageText } from '@shared/tools/bitsmixer/image-text';
import { useImageFacts } from '@/bitsmixer/features/image/use-image-facts';
import { imageOpId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { MonitorSizeChip } from './monitor-size-chip';
import { QUERY_OP } from '@shared/tools/bitsmixer/record/record-facts';
import { useRecordFacts } from './record-facts';
import { addFromRecord, RecordChip, RecordInView } from './record-in-view';
import { ScalarCopy, ScalarInView } from './scalar-value';
import { useCornerResize, useSettled } from './use-corner-resize';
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

/** The hex monitor's bar and view: its node's, and the sidebar's (monitor-view.tsx) */
function HexMonitorViewImpl({
  node,
  input,
  visible,
  size: corner,
  barRef: nodeBar,
  corner: cornerHandle,
  viewKey,
  place,
}: MonitorViewProps<HexMonitorModel>) {
  const { t } = useTranslation();
  const ownBar = useRef<HTMLDivElement>(null);
  const barRef = nodeBar ?? ownBar;
  const bodyRef = useRef<HTMLDivElement>(null);
  const {
    edge,
    noInput,
    endNode: engineSource,
    sourcePort,
    endPort,
    type,
  } = useMonitorInput(node.id, input, visible);
  // An image: its rows, from the hidden op that gives them, and what it is in the bar
  const isImage = type === 'image' && !!endPort;
  const image = useImageFacts(engineSource, sourcePort, isImage && !noInput);
  const readNode =
    isImage && engineSource ? imageOpId('pixels', engineSource, endPort) : engineSource;
  const source = edge?.from.node ?? null;
  // Where its value is in the engine: a Tree monitor's pin is a hidden op
  // A list: one item at a time, the stepper in the bar. Its port in the engine (Query's
  // Values isn't its first output)
  const listPort = useSheetStore(s => {
    const e = edge;
    if (!e || !isList(outputTypeOf(s, e.from))) return null;
    return engineEndOf(s, e.from)?.port ?? null;
  });
  const sourceCancelled = useEngineStore(s =>
    engineSource ? s.cancelled[engineSource] === true : false
  );
  // A record: no bytes drawn, what it is in their place
  const sourceKind = useSheetStore(s => {
    const e = edge;
    const from = e ? s.nodes.find(n => n.id === e.from.node) : undefined;
    if (!e || !from || portOf(from, e.from.port)?.type !== 'record') return 'value';
    return from.kind === 'op' && from.op === QUERY_OP ? 'query' : 'record';
  });
  const isRecord = sourceKind !== 'value';
  // A number or a bool, or a list's item of one: its value in one line, not the
  // bytes of its internal form
  const scalar = useSheetStore(s => {
    const e = edge;
    if (!e) return null;
    const type = outputTypeOf(s, e.from);
    const base = itemOf(type) ?? type;
    return isScalar(base) ? base : null;
  });
  // The record's own output: another than its node's first is read by its own
  // windows (Detect encoding's Candidates), never the first's
  const recordPort = useSheetStore(s => {
    const e = edge;
    if (!e || !isRecord) return undefined;
    const end = engineEndOf(s, e.from);
    if (!end) return undefined;
    const n = s.nodes.find(x => x.id === end.node);
    const first = firstOutputPort(n);
    return first && end.port !== first ? end.port : undefined;
  });
  // Another output's bytes or list say what it gave by their own reads: only a record's is asked
  const wired = useOutputState(isRecord || !sourcePort ? engineSource : null, sourcePort);
  const stop = useStop(engineSource, sourcePort, true);
  const failedTitle = useFailedTitle(wired?.error ?? stop, source);
  const facts = useRecordFacts(
    isRecord && !noInput ? engineSource : null,
    isRecord,
    sourceKind === 'query',
    recordPort
  );
  const canvas = useNodeCanvasEngine();

  const viewHeight = corner.height - BAR_HEIGHT;
  const rows = rowsFor(viewHeight);
  const readRows = useSettled(rows, corner.resizing);
  // The view's place: the first byte shown, so a change of the row width (16 or
  // 8) keeps that byte in the first row
  const valueKey = useValueKey(readNode, isImage ? undefined : sourcePort);
  const [top, setTop] = useReadingAnchor(viewKey, valueKey, 0);
  const goToRef = useRef<HTMLButtonElement>(null);
  const { openEditPopper, closeEditPopper } = useEditPopper();
  const [hovered, setHovered] = useState<number | null>(null);
  // The windows asked: the bytes of the settled size's rows (16 a row, the most a row holds), so a
  // drag doesn't ask per frame, and the row width (worked out from the value's size, below) doesn't
  // change what's read
  const view = useMemo(() => bytesView(top, readRows * ROW_BYTES), [top, readRows]);
  const firstPort = useSheetStore(s => {
    const n = engineSource ? s.nodes.find(x => x.id === engineSource) : undefined;
    return firstOutputPort(n);
  });
  const isListValue = listPort !== null;
  const listView = useListView(
    engineSource,
    listPort && listPort !== firstPort ? listPort : undefined,
    isListValue && !noInput,
    // The node and its sidebar tab show the same item
    sharedListKey(node.id, input)
  );
  // An image of a list is saved from the view's own Item at
  useItemStep(node.id, !!listView.slice?.image, listView.index);
  // Another output than its node's first: its own port's windows
  const shownPort = isListValue || isImage ? undefined : sourcePort;
  const windows = useHexWindows(
    noInput || isRecord || (isListValue && !listView.slice) ? null : readNode,
    view,
    isListValue ? listView.slice : null,
    shownPort
  );
  const bytes = windows.shownExtent;
  const digits = offsetDigits(bytes);
  // 16 bytes a row when they fit, else 8: the Input's editor's rule. The sidebar's panel can be
  // narrower than 8 bytes and their text: 4 there
  const rowBytes = fitHexLayout(
    corner.width - 2 - SCROLLBAR_WIDTH,
    digits,
    undefined,
    place === 'node' ? 8 : 4
  ).rowBytes;
  const totalRows = rowCount(bytes, rowBytes);
  const shownFirst = clampFirstRow(Math.floor(top / rowBytes), rows, totalRows);
  const setFirstRow = useCallback((row: number) => setTop(row * rowBytes), [rowBytes, setTop]);

  const jump = useCallback(
    (offset: number) =>
      setFirstRow(rowForOffset(offset, rows, rowCount(windows.shownExtent, rowBytes), rowBytes)),
    [rows, windows.shownExtent, rowBytes, setFirstRow]
  );

  // A Tree monitor's selected row or an Image view's pixel on this value: marked, and scrolled to when
  // it's off screen. On a list's item, in the item's own offsets
  const range = useRangeIn(input ? null : engineSource, endPort);
  const sliceOffset = isListValue ? (listView.slice?.offset ?? 0) : 0;
  const treeHighlight = useMemo(
    () =>
      range
        ? { start: range.offset - sliceOffset, end: range.offset - sliceOffset + range.length }
        : null,
    [range, sliceOffset]
  );
  const [picked, setPicked] = useState<{ epoch: number; range: ByteRange } | null>(null);
  const highlight = picked?.epoch === windows.epoch ? picked.range : treeHighlight;
  const select = useCallback(
    (range: ByteRange | null) => setPicked(range && { epoch: windows.epoch, range }),
    [windows.epoch]
  );
  const copyBlocked = useMonitorSaveBlocked(node.id, input);
  const size = listView.slice?.length ?? windows.size;
  const { start, end } = copyRange(highlight, size ?? windows.extent);
  const selected = !!highlight && highlight.start < end && highlight.end > start && end > start;
  const byteCopy = useMonitorCopy({
    source: copyBlocked ? null : readNode,
    port: listView.slice?.port ?? shownPort,
    start: sliceOffset + start,
    length: end - start,
    wholeSizeUnknown: !selected && size === null,
    charsPerByte: 3,
    format: hexPairs,
  });
  useEffect(() => {
    if (!treeHighlight) return;
    setPicked(null);
    const { start } = treeHighlight;
    // In another item of the list
    if (listView.slice && (start < 0 || start >= listView.slice.length)) return;
    const row = Math.floor(start / rowBytes);
    if (row < shownFirst || row >= shownFirst + rows) jump(start);
    // Only a new range, or the step to its item, moves the view
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeHighlight]);
  const onPick = useCallback(
    (offset: number) => {
      if (!input && engineSource) useHighlight.getState().pickByte(engineSource, offset, endPort);
    },
    [engineSource, endPort, input]
  );

  // Go to offset: the edit popper, opened from its icon button, so the bar has no field in it
  const openGoTo = () => {
    if (!goToRef.current) return;
    openEditPopper({
      anchorEl: goToRef.current,
      defaultValue: '',
      onConfirm: value => {
        const offset = parseOffset(value);
        if (offset === null) return { valid: false, error: t('tools.bitsmixer.nodes.hex.goToBad') };
        jump(offset);
        closeEditPopper();
        return { valid: true };
      },
      onClose: () => undefined,
    });
  };

  const toEnd = async () => {
    const size = await windows.end();
    if (size !== null) setFirstRow(clampFirstRow(Infinity, rows, rowCount(size, rowBytes)));
  };

  const listError = isListValue && listView.list.state === 'error' ? listView.list.error : null;
  // Its own words would be of this view
  const inputError = useInputErrorText(stop ? null : (windows.error ?? listError), engineSource);

  let sizeText = '';
  if (isRecord || scalar) sizeText = '';
  else if (source && !sourceCancelled && windows.shownSize !== null)
    sizeText = formatSize(windows.shownSize);
  else if (source && !sourceCancelled && bytes > 0) {
    sizeText = t('tools.bitsmixer.nodes.hex.sizeSoFar', { size: formatSize(bytes) });
  }

  const shownImage = image ?? listView.slice?.image;
  if (shownImage) sizeText = imageText(shownImage);

  const isOld = useIsOld(!windows.stale);
  let empty: string | null = null;
  if (!source) empty = t('tools.bitsmixer.nodes.hex.noInput');
  else if (noInput) empty = t('tools.bitsmixer.strip.noInput');
  else if (sourceCancelled) empty = t('tools.bitsmixer.strip.cancelled');
  else if (inputError) empty = inputError;
  else if (isListValue && listView.info?.count === 0) empty = t('tools.bitsmixer.list.noItems');
  else if (!wired && (isRecord ? !facts : bytes === 0 && windows.shownSize === null))
    empty = stop
      ? t('tools.bitsmixer.strip.upstream', { node: failedTitle })
      : t('tools.bitsmixer.nodes.hex.loading');
  else if (wired?.error) empty = t('tools.bitsmixer.strip.upstream', { node: failedTitle });

  const endHint = () =>
    windows.findingEnd
      ? t('tools.bitsmixer.nodes.hex.loading')
      : t('tools.bitsmixer.nodes.hex.end');
  return (
    <div
      ref={bodyRef}
      className={cc([styles.monitorBody, isOld && styles.oldView])}
      style={{ height: corner.height }}
    >
      <div
        ref={barRef}
        data-node-canvas-port-row
        className={styles.monitorBar}
        style={{ height: BAR_HEIGHT }}
      >
        {isRecord && facts && source && !sourceCancelled && !wired?.error ? (
          <RecordChip facts={facts} className={styles.monitorSize} />
        ) : (
          <MonitorSizeChip>{sizeText}</MonitorSizeChip>
        )}
        {hovered !== null && (
          <span className={styles.monitorAt}>
            {t('tools.bitsmixer.nodes.hex.at', { offset: `0x${hexOffset(hovered, digits)}` })}
            <CutHint />
          </span>
        )}
        {/* A record shows no bytes, so the tools for bytes are hidden */}
        {isListValue && <ListStepper view={listView} />}
        <span className={styles.monitorTools} data-monitor-tools>
          {scalar && <ScalarCopy type={scalar} bytes={windows.shownWindow(0)} />}
          <span className={styles.monitorToolItems} hidden={isRecord || scalar !== null}>
            <button
              ref={goToRef}
              type="button"
              className={styles.monitorIcon}
              disabled={!source}
              aria-label={t('tools.bitsmixer.nodes.hex.goTo')}
              onMouseDown={e => e.stopPropagation()}
              onClick={openGoTo}
            >
              <LuLocateFixed />
              <HoverHint
                kind="help"
                hint={() =>
                  `${t('tools.bitsmixer.nodes.hex.goTo')} ${t('tools.bitsmixer.nodes.hex.goToHint')}`
                }
              />
            </button>
            <button
              type="button"
              className={styles.monitorIcon}
              disabled={!source}
              aria-label={t('tools.bitsmixer.nodes.hex.start')}
              onMouseDown={e => e.stopPropagation()}
              onClick={() => setFirstRow(0)}
            >
              <LuArrowUpToLine />
              <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.hex.start')} />
            </button>
            <button
              type="button"
              className={styles.monitorIcon}
              disabled={!source || windows.findingEnd}
              aria-label={t('tools.bitsmixer.nodes.hex.end')}
              onMouseDown={e => e.stopPropagation()}
              onClick={() => void toEnd()}
            >
              <LuArrowDownToLine className={windows.findingEnd ? styles.busyIcon : undefined} />
              <HoverHint
                kind="both"
                stateHint={() => (windows.findingEnd ? endHint() : null)}
                hint={endHint}
              />
            </button>
          </span>
          {!isRecord && !scalar && (
            <MonitorCopyButton
              kind="hex"
              copy={byteCopy}
              blocked={copyBlocked}
              disabled={bytes === 0 || (isListValue && !listView.slice)}
            />
          )}
          <CoverAgain />
          <MonitorSaveButton
            node={node.id}
            input={input}
            item={
              isListValue
                ? listView.slice && { offset: listView.slice.offset, length: listView.slice.length }
                : undefined
            }
          />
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
          loading={t('tools.bitsmixer.nodes.hex.loading')}
        />
      ) : isRecord ? (
        <RecordInView
          facts={facts}
          height={viewHeight}
          loading={t('tools.bitsmixer.nodes.hex.loading')}
          onTree={() => addFromRecord(canvas, input?.node ?? node.id, 'tree', input?.port)}
          onFormat={() => addFromRecord(canvas, input?.node ?? node.id, 'format', input?.port)}
        />
      ) : (
        <HexView
          width={corner.width - 2}
          height={viewHeight}
          firstRow={shownFirst}
          bytes={bytes}
          rowBytes={rowBytes}
          windows={windows}
          onFirstRow={setFirstRow}
          onHover={setHovered}
          highlight={highlight}
          onSelect={select}
          onPick={onPick}
        />
      )}
      {cornerHandle}
      {byteCopy.prepared}
    </div>
  );
}
/** Memoised: a Report slot gives stable props, so a keystroke elsewhere draws nothing here */
export const HexMonitorView = coverable(memo(HexMonitorViewImpl));

function HexMonitorComponent(props: BmNodeProps<HexMonitorModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const barRef = useRef<HTMLDivElement>(null);
  // The corner handle: the view lays out at the drag's size, its reads wait for it
  const corner = useCornerResize(
    node.id,
    { width: node.width, height: node.height },
    HEX_MONITOR_MIN_SIZE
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
        glyph: 'square',
        description: { key: 'tools.bitsmixer.nodes.hex.input' as TranslationKey },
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
      {...monitorHeader(node, t('tools.bitsmixer.nodes.hex.viewOnly'))}
      width={corner.width}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <HexMonitorView
        node={node}
        place="node"
        size={corner}
        barRef={barRef}
        corner={
          <CornerHandle
            title={t('tools.bitsmixer.nodes.hex.resize')}
            onMouseDown={corner.onResizeDown}
          />
        }
      />
    </BmNodeFrame>
  );
}

export const HexMonitorNode = memo(HexMonitorComponent);
