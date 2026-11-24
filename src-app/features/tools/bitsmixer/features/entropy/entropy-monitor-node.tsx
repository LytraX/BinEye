/**
 * The Entropy view (task 140; bitsmixer-nodes.md 2.5; UI.md, "The Entropy view"): a monitor on
 * bytes, a graph of the entropy of each block of the value wired into it, or of its byte
 * frequency. Its numbers are the engine's Entropy and Byte frequency ops, run behind it as the
 * Check monitor runs its hidden ops (`<id>~entropy`, `<id>~freq`, engine/graph-glue.ts), read as
 * they stream (use-entropy-data.ts).
 *
 * The bar: the mode (a segmented control), Block size (a chip that opens the edit popper, as the
 * Hex view keeps fields out of its bar), the whole value's entropy or the blocks read, and what
 * the pointer is over ("0x1000–0x1FFF: 7.98 bits per byte"; "0x41 'A': 1,234 (5.2 %)"). A click on
 * a block marks its bytes in the sheet's highlight, as a Check failure or a Find match does: a Hex
 * view of the same value scrolls there and marks it.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditPopper } from '@ui/edit-popper';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { Segmented } from '@ui/controls/segmented/segmented';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { errorText } from '@/bitsmixer/engine/ops';
import { engineEndOf, entropyId, frequencyId } from '@/bitsmixer/engine/graph-glue';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { missingInput } from '@/bitsmixer/stores/ports';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import {
  ENTROPY_MONITOR_MIN_SIZE,
  MONITOR_IN,
  type EntropyMode,
  type EntropyMonitorNode as EntropyMonitorModel,
} from '@/bitsmixer/stores/types';
import { formatSize, hexOffset } from '@/bitsmixer/utils/format';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { categoryColor, headerTextColor, nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { MonitorIcon } from '@/bitsmixer/features/nodes/monitor-icon';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { EntropyChart, PLOT } from './entropy-chart';
import {
  bitsText,
  blockRange,
  blocksAt,
  blocksOfSize,
  byteName,
  parseBlockSize,
} from './entropy-model';
import { useByteCounts, useEntropyBlocks } from './use-entropy-data';

/** The bar over the graph, in CSS px */
const BAR_HEIGHT = 30;

function EntropyMonitorComponent(props: BmNodeProps<EntropyMonitorModel>) {
  const { node } = props;
  const { t, i18n } = useTranslation();
  const barRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const blockRef = useRef<HTMLButtonElement>(null);
  const { openEditPopper, closeEditPopper } = useEditPopper();
  const source = useSheetStore(
    s => s.edges.find(e => e.to.node === node.id && e.to.port === MONITOR_IN)?.from.node ?? null
  );
  const sourceTitle = useSheetStore(s =>
    source ? nodeTitle(s.nodes.find(n => n.id === source)) : ''
  );
  const engineSource = useSheetStore(s => {
    const e = s.edges.find(x => x.to.node === node.id && x.to.port === MONITOR_IN);
    return e ? engineEndOf(s, e.from).node : null;
  });
  const noInput = useSheetStore(s => missingInput(s, node.id) !== null);
  const sourceResult = useEngineStore(s => (engineSource ? s.results[engineSource] : undefined));
  const sourceCancelled = useEngineStore(s =>
    engineSource ? s.cancelled[engineSource] === true : false
  );
  const entropyMode = node.mode === 'entropy';
  const hidden = entropyMode ? entropyId(node.id) : frequencyId(node.id);
  // The hidden op's value key: a new value reads again
  const epoch = useEngineStore(s => s.keys[hidden]);
  const active = !!source && !noInput && !sourceCancelled && epoch !== undefined;
  const blocks = useEntropyBlocks(node.id, active && entropyMode, epoch);
  const freq = useByteCounts(node.id, active && !entropyMode, epoch);

  // The value's size, once its node has it: the blocks across, the last one's end
  const size = sourceResult?.size ?? null;
  const total = entropyMode
    ? size !== null
      ? blocksOfSize(size, node.blockSize)
      : blocks.count
    : 256;
  const [hover, setHover] = useState<{ x: number; index: number } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  // A new value or another block size: nothing selected
  useEffect(() => setSelected(null), [epoch, node.blockSize]);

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

  const number = useCallback((n: number) => n.toLocaleString(i18n.language), [i18n.language]);
  const digits = useMemo(() => {
    const end = size ?? total * node.blockSize;
    let d = 4;
    while (d < 16 && end > 16 ** d) d++;
    return d;
  }, [size, total, node.blockSize]);
  const offsetText = useCallback(
    (o: number) => `0x${hexOffset(o, digits).toUpperCase()}`,
    [digits]
  );

  // A click on a block: its bytes in the sheet's highlight (a Hex view of the value marks them)
  const onPick = useCallback(
    (index: number) => {
      if (!entropyMode || !engineSource || index >= blocks.count) return;
      setSelected(index);
      const r = blockRange(index, node.blockSize, size);
      if (r.length > 0) {
        useHighlight.getState().setRange({ values: [engineSource], ...r, tree: node.id });
      }
    },
    [entropyMode, engineSource, blocks.count, node.blockSize, size, node.id]
  );
  // Gone, or another mode: its mark goes with it
  useEffect(
    () => () => {
      const h = useHighlight.getState();
      if (h.range?.tree === node.id) h.setRange(null);
    },
    [node.id, node.mode]
  );

  const hoverText = (() => {
    if (!hover) return null;
    if (entropyMode) {
      const plotW = node.width - 2 - PLOT.left - PLOT.right;
      const [a, b] = blocksAt(hover.x, plotW, total);
      if (a >= blocks.count) return null;
      const last = Math.min(b, blocks.count - 1);
      const from = blockRange(a, node.blockSize, size).offset;
      const end = blockRange(last, node.blockSize, size);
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
    if (!freq.counts) return null;
    const all = freq.counts.reduce((x, y) => x + y, 0);
    const c = freq.counts[hover.index] ?? 0;
    const name = byteName(hover.index);
    return t('tools.bitsmixer.nodes.entropy.byteAt', {
      byte: name.hex,
      char: name.char,
      times: number(c),
      share: all ? `${((100 * c) / all).toFixed(c && (100 * c) / all < 0.1 ? 3 : 1)} %` : '0 %',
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
  } else if (active && freq.counts) {
    fact = t('tools.bitsmixer.nodes.entropy.distinct', {
      count: freq.counts.filter(c => c > 0).length,
    });
  }

  let empty: string | null = null;
  const error = entropyMode ? blocks.error : freq.error;
  if (!source) empty = t('tools.bitsmixer.nodes.entropy.noInput');
  else if (noInput) empty = t('tools.bitsmixer.strip.noInput');
  else if (sourceCancelled) empty = t('tools.bitsmixer.strip.cancelled');
  else if (sourceResult?.error) empty = t('tools.bitsmixer.strip.upstream', { node: sourceTitle });
  else if (error) empty = errorText(error);
  else if (entropyMode && blocks.complete && blocks.count === 0)
    empty = t('tools.bitsmixer.nodes.entropy.empty');
  else if (entropyMode ? blocks.count === 0 : !freq.counts)
    empty = t('tools.bitsmixer.nodes.entropy.loading');

  const openBlockSize = () => {
    if (!blockRef.current) return;
    openEditPopper({
      anchorEl: blockRef.current,
      defaultValue: String(node.blockSize),
      onConfirm: value => {
        const n = parseBlockSize(value);
        if (n === null) return { valid: false, error: t('tools.bitsmixer.nodes.entropy.blockBad') };
        useSheetStore.getState().setEntropyView(node.id, { blockSize: n });
        closeEditPopper();
        return { valid: true };
      },
      onClose: () => undefined,
    });
  };

  // The corner handle, as the Hex view's
  const onResizeDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const shell = bodyRef.current?.closest<HTMLElement>('[data-node-canvas-node]');
    const body = bodyRef.current;
    if (!shell || !body) return;
    const zoom = shell.getBoundingClientRect().width / shell.offsetWidth || 1;
    const start = { x: e.clientX, y: e.clientY, w: node.width, h: node.height };
    let next = { w: node.width, h: node.height };
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end();
      next = {
        w: Math.max(ENTROPY_MONITOR_MIN_SIZE.width, start.w + (ev.clientX - start.x) / zoom),
        h: Math.max(ENTROPY_MONITOR_MIN_SIZE.height, start.h + (ev.clientY - start.y) / zoom),
      };
      shell.style.width = `${next.w}px`;
      body.style.height = `${next.h}px`;
    };
    const end = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', end);
      window.removeEventListener('blur', end);
      useSheetStore.getState().resizeNode(node.id, next.w, next.h);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
    window.addEventListener('blur', end);
  };

  const viewHeight = node.height - BAR_HEIGHT;
  const axisEnd = offsetText(size ?? total * node.blockSize);

  return (
    <BmNodeFrame
      {...props}
      title={t('tools.bitsmixer.nodes.entropy.title')}
      accent={categoryColor('monitor')}
      textColor={headerTextColor(node)}
      icon={
        <span className={styles.viewGlyph} title={t('tools.bitsmixer.nodes.entropy.viewOnly')}>
          <MonitorIcon kind="monitor.entropy" />
        </span>
      }
      width={node.width}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div
        ref={bodyRef}
        className={styles.monitorBody}
        style={{ height: node.height }}
        data-bm-entropy-view={node.id}
      >
        <div ref={barRef} className={styles.monitorBar} style={{ height: BAR_HEIGHT }}>
          <span className={styles.entropyMode} onMouseDown={e => e.stopPropagation()}>
            <Segmented<EntropyMode>
              options={(['entropy', 'frequency'] as const).map(m => ({
                value: m,
                label: t(`tools.bitsmixer.nodes.entropy.modes.${m}`),
                hint: t('tools.bitsmixer.nodes.entropy.modeHint'),
              }))}
              value={node.mode}
              label={t('tools.bitsmixer.nodes.entropy.title')}
              onChange={mode => useSheetStore.getState().setEntropyView(node.id, { mode })}
            />
          </span>
          {entropyMode && (
            <button
              ref={blockRef}
              type="button"
              className={styles.entropyBlock}
              data-bm-entropy-block
              onMouseDown={e => e.stopPropagation()}
              onClick={openBlockSize}
            >
              {t('tools.bitsmixer.nodes.entropy.blockSize')} {formatSize(node.blockSize)}
              <HoverHint hint={() => t('tools.bitsmixer.nodes.entropy.blockSizeHint')} />
            </button>
          )}
          <span className={styles.monitorSize} data-bm-entropy-fact>
            {fact}
          </span>
          {hoverText !== null && (
            <span className={styles.monitorAt} data-bm-entropy-hover>
              {hoverText}
            </span>
          )}
        </div>
        {empty !== null ? (
          <div className={styles.monitorEmpty} style={{ height: viewHeight }}>
            {empty}
          </div>
        ) : (
          <div title={entropyMode ? t('tools.bitsmixer.nodes.entropy.clickHint') : undefined}>
            <EntropyChart
              width={node.width - 2}
              height={viewHeight}
              mode={node.mode}
              values={blocks.values}
              count={blocks.count}
              total={total}
              counts={freq.counts}
              selected={selected}
              version={blocks.version}
              onHover={setHover}
              onPick={onPick}
              axisEnd={axisEnd}
            />
          </div>
        )}
        <span
          className={styles.resize}
          title={t('tools.bitsmixer.nodes.entropy.resize')}
          onMouseDown={onResizeDown}
        />
      </div>
    </BmNodeFrame>
  );
}

export const EntropyMonitorNode = memo(EntropyMonitorComponent);
