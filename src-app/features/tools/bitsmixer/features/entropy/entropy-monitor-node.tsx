/**
 * The Entropy view ( bitsmixer-nodes.md 2.5; UI.md, "The Entropy view"): a monitor on
 * bytes, a graph of the entropy of each block of the value wired into it, or of its byte
 * frequency. Its numbers are the engine's Entropy and Byte frequency ops, run behind it as the
 * Check monitor runs its hidden ops (`<id>~entropy`, `<id>~freq`, projection/hidden-ids.ts), read as
 * they stream (use-entropy-data.ts).
 *
 * The bar: the mode (a segmented control), Block size (a chip that opens the edit popper, as the
 * Hex view keeps fields out of its bar), the whole value's entropy or the blocks read, and what
 * the pointer is over ("0x1000–0x1FFF: 7.98 bits per byte"; "0x41 'A': 1,234 (5.2 %)"). A click on
 * a block marks its bytes in the sheet's highlight, as a Check failure or a Find match does: a Hex
 * view of the same value scrolls there and marks it.
 *
 * A list is measured one item at a time: the stepper in the bar, as the Hex view's, and a hidden
 * Item at on the list (`<id>~item`) at the stepper's index, which the ops measure. The node and its
 * sidebar tab show the same item; Save writes it.
 *
 * A list of numbers is a histogram's 256 counts (Byte frequency's, Histogram's): drawn as they are,
 * as the Frequency graph. It has no blocks to measure, so the bar has neither the mode nor Block;
 * both stay as they were set for when bytes come again.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MonitorSaveButton } from '@/bitsmixer/features/save/monitor-save-button';
import { coverable, CoverAgain } from '@/bitsmixer/features/secrets/view-cover';
import { hintProps } from '@ui/controls/hint-tooltip';
import { useEditPopper } from '@ui/edit-popper';
import { CutHint, HoverHint } from '@ui/controls/hint-tooltip';
import { Segmented } from '@ui/controls/segmented/segmented';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import type { TranslationKey } from '@i18n';
import { errorText } from '@shared/tools/bitsmixer/ops';
import {
  entropyId,
  viewItemId,
  frequencyId,
  imageOpId,
} from '@shared/tools/bitsmixer/projection/hidden-ids';
import { isList } from '@shared/tools/bitsmixer/list-types';
import {
  ListStepper,
  sharedListKey,
  useItemStep,
  useListView,
} from '@/bitsmixer/features/lists/list-stepper';
import {
  useOutputState,
  usePortHead,
  useStop,
  useViewResult,
} from '@/bitsmixer/features/nodes/use-wired-source';
import { useFailedTitle } from '@/bitsmixer/features/nodes/error-node-title';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import { ENTROPY_MONITOR_MIN_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import {
  COUNTS_TYPE,
  MONITOR_IN,
  type EntropyMode,
  type EntropyMonitorNode as EntropyMonitorModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { formatSize } from '@shared/utils/format-size';
import { hexOffset } from '@shared/utils/hex';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { monitorHeader } from '@/bitsmixer/features/nodes/monitor-header';
import { useCornerResize } from '@/bitsmixer/features/nodes/use-corner-resize';
import {
  CornerHandle,
  useMonitorInput,
  type MonitorViewProps,
} from '@/bitsmixer/features/nodes/monitor-view';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { EntropyChart, PLOT } from './entropy-chart';
import {
  bitsText,
  shareText,
  blockRange,
  blocksAt,
  blocksOfSize,
  byteName,
  parseBlockSize,
} from '@shared/tools/bitsmixer/entropy/entropy-model';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { barsOf, countText } from '@shared/tools/bitsmixer/entropy/counts';
import { suggestedName } from '@shared/tools/bitsmixer/save-name';
import { useCountsSave } from './use-counts-save';
import { nodeTitle, outputLabel } from '@/bitsmixer/features/nodes/node-look';
import { givenName } from '@shared/tools/bitsmixer/projection/node-names';
import { useByteCounts, useEntropyBlocks, useListCounts } from './use-entropy-data';

/** The bar over the graph, in CSS px */
const BAR_HEIGHT = 30;

/** The Entropy view's bar and chart: its node's, and the sidebar's (monitor-view.tsx) */
function EntropyMonitorViewImpl({
  node,
  input,
  visible,
  settings,
  size: corner,
  barRef: nodeBar,
  corner: cornerHandle,
}: MonitorViewProps<EntropyMonitorModel, Pick<EntropyMonitorModel, 'mode' | 'blockSize'>>) {
  const { t, i18n } = useTranslation();
  const ownBar = useRef<HTMLDivElement>(null);
  const barRef = nodeBar ?? ownBar;
  const bodyRef = useRef<HTMLDivElement>(null);
  const blockRef = useRef<HTMLButtonElement>(null);
  const { openEditPopper, closeEditPopper } = useEditPopper();
  const {
    edge,
    noInput,
    endNode: engineSource,
    sourcePort,
    endPort,
    type: wiredType,
  } = useMonitorInput(node.id, input, visible);
  const source = edge?.from.node ?? null;
  const wired = useOutputState(engineSource, sourcePort);
  const sourceCancelled = useEngineStore(s =>
    engineSource ? s.cancelled[engineSource] === true : false
  );
  const { mode: setMode, blockSize } = settings?.value ?? node;
  const isCounts = wiredType === COUNTS_TYPE;
  const mode = isCounts ? 'frequency' : setMode;
  const entropyMode = mode === 'entropy';
  const hidden = entropyMode ? entropyId(node.id) : frequencyId(node.id);
  // A list of counts is read from its own node: no hidden one measures it
  const stop = useStop(isCounts ? engineSource : hidden, isCounts ? sourcePort : undefined, true);
  const failedTitle = useFailedTitle(wired?.error ?? stop, source);
  // The hidden op's value key: a new value reads again
  const epoch = useEngineStore(s => s.keys[hidden]);
  // A list: one item, the stepper's; the engine measures it through the hidden Item at, whose
  // index follows the stepper
  const isListValue = wiredType !== undefined && isList(wiredType) && !isCounts;
  const listView = useListView(
    engineSource,
    sourcePort,
    isListValue && !!source && !noInput && !sourceCancelled && !wired?.error,
    sharedListKey(node.id, input)
  );
  useItemStep(node.id, isListValue, listView.index);
  const itemSize = useViewResult(isListValue ? viewItemId(node.id) : null)?.size ?? null;
  const listEmpty = isListValue && listView.info?.count === 0;
  const canRead = !!source && !noInput && !sourceCancelled;
  const active = canRead && !isCounts && epoch !== undefined && !listEmpty;
  const blocks = useEntropyBlocks(node.id, active && entropyMode, epoch);
  const freq = useByteCounts(node.id, active && !entropyMode, epoch);
  const list = useListCounts(
    isCounts && canRead && !wired?.error ? engineSource : null,
    sourcePort
  );
  const listCounts = list.value?.counts ?? null;
  const problem = list.value?.problem;
  const countsName = useSheetStore(s => {
    const from = isCounts && edge ? s.nodes.find(n => n.id === edge.from.node) : undefined;
    if (!edge || !from) return '';
    const output = `${nodeTitle(from)} - ${outputLabel(from, edge.from.port)}`;
    return suggestedName(givenName(node), output, '.csv');
  });
  useCountsSave(node.id, countsName, isCounts ? listCounts : undefined);
  const bars = useMemo(
    () => (isCounts ? listCounts && barsOf(listCounts) : freq.value),
    [isCounts, listCounts, freq.value]
  );

  // The value's size, once its node has it: the blocks across, the last one's end
  const isImage = wiredType === 'image' && !!engineSource && !!endPort;
  const pixels = usePortHead(isImage ? imageOpId('pixels', engineSource, endPort) : null, 'out');
  const measured = isImage ? pixels : wired?.value;
  const ofList = listView.slice?.image ? listView.slice.length : itemSize;
  const size = isListValue ? ofList : (measured?.size ?? null);
  const total = entropyMode ? (size !== null ? blocksOfSize(size, blockSize) : blocks.count) : 256;
  const [hover, setHover] = useState<{ x: number; index: number } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  // A new value or another block size: nothing selected
  useEffect(() => setSelected(null), [epoch, blockSize]);

  const number = useCallback((n: number) => n.toLocaleString(i18n.language), [i18n.language]);
  const digits = useMemo(() => {
    const end = size ?? total * blockSize;
    let d = 4;
    while (d < 16 && end > 16 ** d) d++;
    return d;
  }, [size, total, blockSize]);
  const offsetText = useCallback(
    (o: number) => `0x${hexOffset(o, digits).toUpperCase()}`,
    [digits]
  );

  // A click on a block: its bytes in the sheet's highlight (a Hex view of the value marks them)
  const onPick = useCallback(
    (index: number) => {
      if (!entropyMode || !engineSource || index >= blocks.count) return;
      setSelected(index);
      const r = blockRange(index, blockSize, size);
      // A list's item: in the list value's offsets, as a Hex view of the list reads them
      const base = isListValue ? listView.slice?.offset : 0;
      if (r.length > 0 && !input && base !== undefined) {
        useHighlight
          .getState()
          .setRange({ values: [engineSource], ...r, offset: base + r.offset, tree: node.id });
      }
    },
    [
      entropyMode,
      engineSource,
      blocks.count,
      blockSize,
      size,
      node.id,
      input,
      isListValue,
      listView.slice?.offset,
    ]
  );
  // Gone, or another mode: its mark goes with it
  useEffect(
    () => () => {
      const h = useHighlight.getState();
      if (h.range?.tree === node.id) h.setRange(null);
    },
    [node.id, mode]
  );

  const hoverText = (() => {
    if (!hover) return null;
    if (entropyMode) {
      const plotW = corner.width - 2 - PLOT.left - PLOT.right;
      const [a, b] = blocksAt(hover.x, plotW, total);
      if (a >= blocks.count) return null;
      const last = Math.min(b, blocks.count - 1);
      const from = blockRange(a, blockSize, size).offset;
      const end = blockRange(last, blockSize, size);
      const to = offsetText(end.offset + Math.max(0, end.length - 1));
      if (last === a) {
        return t('tools.bitsmixer.nodes.entropy.blockAt', {
          from: offsetText(from),
          to,
          entropy: bitsText(blocks.values[a]),
        });
      }
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = a; k <= last; k++) {
        lo = Math.min(lo, blocks.values[k]);
        hi = Math.max(hi, blocks.values[k]);
      }
      if (lo === hi) {
        return t('tools.bitsmixer.nodes.entropy.blocksSame', {
          from: offsetText(from),
          to,
          entropy: bitsText(lo),
          blocks: number(last - a + 1),
        });
      }
      return t('tools.bitsmixer.nodes.entropy.blocksAt', {
        from: offsetText(from),
        to,
        min: bitsText(lo),
        max: bitsText(hi),
        blocks: number(last - a + 1),
      });
    }
    if (listCounts) return countText(listCounts, hover.index, asTr(t));
    if (!freq.value) return null;
    const all = freq.value.reduce((x, y) => x + y, 0);
    const c = freq.value[hover.index] ?? 0;
    const name = byteName(hover.index);
    return t('tools.bitsmixer.nodes.entropy.byteAt', {
      byte: name.hex,
      char: name.char,
      times: number(c),
      share: shareText(c, all),
    });
  })();

  // The bar's quiet fact: the whole value's entropy, the blocks read, the values seen
  let fact = '';
  if (active && entropyMode) {
    if (blocks.complete && blocks.whole !== null)
      fact = t('tools.bitsmixer.nodes.entropy.whole', { entropy: bitsText(blocks.whole) });
    else if (blocks.count > 0)
      fact = t('tools.bitsmixer.nodes.entropy.counting', {
        done: t('tools.bitsmixer.nodes.entropy.blocks', { count: blocks.count }),
      });
  } else if (bars) {
    fact = t('tools.bitsmixer.nodes.entropy.distinct', {
      count: bars.filter(c => c > 0).length,
    });
  }

  let empty: string | null = null;
  const error = isCounts ? list.error : entropyMode ? blocks.error : freq.error;
  if (!source) empty = t('tools.bitsmixer.nodes.entropy.noInput');
  else if (noInput) empty = t('tools.bitsmixer.strip.noInput');
  else if (sourceCancelled) empty = t('tools.bitsmixer.strip.cancelled');
  else if (wired?.error) empty = t('tools.bitsmixer.strip.upstream', { node: failedTitle });
  else if (isListValue && listView.list.state === 'error') empty = errorText(listView.list.error);
  else if (listEmpty) empty = t('tools.bitsmixer.list.noItems');
  else if (error) empty = errorText(error);
  else if (entropyMode && blocks.complete && blocks.count === 0)
    empty = t('tools.bitsmixer.nodes.entropy.empty');
  else if (problem) empty = asTr(t)(problem.key, problem.values);
  else if (entropyMode ? blocks.count === 0 : !bars)
    empty = stop
      ? t('tools.bitsmixer.strip.upstream', { node: failedTitle })
      : t(`tools.bitsmixer.nodes.entropy.${isCounts ? 'counts.loading' : 'loading'}`);

  const openBlockSize = () => {
    if (!blockRef.current) return;
    openEditPopper({
      anchorEl: blockRef.current,
      defaultValue: String(blockSize),
      onConfirm: value => {
        const n = parseBlockSize(value);
        if (n === null) return { valid: false, error: t('tools.bitsmixer.nodes.entropy.blockBad') };
        if (settings) settings.set({ blockSize: n });
        else useSheetStore.getState().setEntropyView(node.id, { blockSize: n });
        closeEditPopper();
        return { valid: true };
      },
      onClose: () => undefined,
    });
  };

  const viewHeight = corner.height - BAR_HEIGHT;
  const axisEnd = offsetText(size ?? total * blockSize);

  return (
    <div
      ref={bodyRef}
      className={styles.monitorBody}
      style={{ height: corner.height }}
      data-bm-entropy-view={node.id}
    >
      <div
        ref={barRef}
        data-node-canvas-port-row
        className={styles.monitorBar}
        style={{ height: BAR_HEIGHT }}
      >
        {fact && (
          <span
            className={`${styles.monitorSize} ${styles.monitorSizeShrinks}`}
            data-bm-entropy-fact
          >
            {fact}
            <HoverHint kind="state" hint={() => fact} />
          </span>
        )}
        {hoverText !== null && (
          <span className={styles.monitorAt} data-bm-entropy-hover>
            {hoverText}
            <CutHint />
          </span>
        )}
        {isListValue && <ListStepper view={listView} />}
        <span className={styles.monitorTools} data-monitor-tools>
          {!isCounts && (
            <span className={styles.entropyMode} onMouseDown={e => e.stopPropagation()}>
              <Segmented<EntropyMode>
                options={(['entropy', 'frequency'] as const).map(m => ({
                  value: m,
                  label: t(`tools.bitsmixer.nodes.entropy.modes.${m}`),
                  hint: t('tools.bitsmixer.nodes.entropy.modeHint'),
                }))}
                value={mode}
                disabled={settings?.readOnly}
                label={t('tools.bitsmixer.nodes.entropy.title')}
                onChange={mode =>
                  settings
                    ? settings.set({ mode })
                    : useSheetStore.getState().setEntropyView(node.id, { mode })
                }
              />
            </span>
          )}
          {entropyMode && (
            <button
              ref={blockRef}
              type="button"
              className={styles.entropyBlock}
              data-bm-entropy-block
              disabled={settings?.readOnly}
              onMouseDown={e => e.stopPropagation()}
              onClick={openBlockSize}
            >
              <span>
                {t('tools.bitsmixer.nodes.entropy.blockSize')} {formatSize(blockSize)}
              </span>
              <HoverHint
                kind="help"
                hint={() => t('tools.bitsmixer.nodes.entropy.blockSizeHint')}
              />
            </button>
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
      ) : (
        <div
          {...hintProps({
            help: entropyMode ? t('tools.bitsmixer.nodes.entropy.clickHint') : undefined,
          })}
        >
          <EntropyChart
            width={corner.width - 2}
            height={viewHeight}
            mode={mode}
            values={blocks.values}
            count={blocks.count}
            total={total}
            counts={bars}
            touching={isCounts}
            selected={selected}
            version={blocks.version}
            onHover={setHover}
            onPick={onPick}
            axisEnd={axisEnd}
          />
        </div>
      )}
      {cornerHandle}
    </div>
  );
}
/** Memoised: a Report slot gives stable props, so a keystroke elsewhere draws nothing here */
export const EntropyMonitorView = coverable(memo(EntropyMonitorViewImpl));

function EntropyMonitorComponent(props: BmNodeProps<EntropyMonitorModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const { type } = useMonitorInput(node.id);
  const hint = `tools.bitsmixer.nodes.entropy.${type === COUNTS_TYPE ? 'counts.viewOnly' : 'viewOnly'}`;
  // The corner handle: the chart is drawn again at the drag's size, once a frame
  const corner = useCornerResize(
    node.id,
    { width: node.width, height: node.height },
    ENTROPY_MONITOR_MIN_SIZE
  );
  const barRef = useRef<HTMLDivElement>(null);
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
        dataType: 'bytes',
        glyph: 'square',
        description: { key: 'tools.bitsmixer.nodes.entropy.input' as TranslationKey },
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
      {...monitorHeader(node, t(hint), type)}
      width={corner.width}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <EntropyMonitorView
        node={node}
        place="node"
        size={corner}
        barRef={barRef}
        corner={
          <CornerHandle
            title={t('tools.bitsmixer.nodes.entropy.resize')}
            onMouseDown={corner.onResizeDown}
          />
        }
      />
    </BmNodeFrame>
  );
}

export const EntropyMonitorNode = memo(EntropyMonitorComponent);
