/**
 * The hex monitor (bitsmixer-nodes.md 2.5; UI.md, "The hex monitor"): an input port and a hex view
 * of the value wired into it, scrolled through the whole value with 64 KB windows asked as the
 * view moves. A bar over the view: the value's size, Go to offset, Start and End. Its size is the
 * node's: the corner handle resizes it (live on the element, written to the sheet on release).
 */
import React, { memo, useCallback, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { errorText } from '../engine/ops';
import { HexView, rowsFor } from '../hex/hex-view';
import { clampFirstRow, parseOffset, rowCount, rowForOffset } from '../hex/hex-windows';
import { useHexWindows } from '../hex/use-hex-windows';
import { useEngineStore } from '../store/engine-store';
import { useSheetStore } from '../store/sheet-store';
import { missingInput } from '../store/ports';
import {
  HEX_MONITOR_MIN_SIZE,
  MONITOR_IN,
  type HexMonitorNode as HexMonitorModel,
} from '../store/types';
import { formatSize, hexOffset, offsetDigits } from '../ui/format';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { categoryColor, nodeTitle } from './node-look';
import styles from './bm-node.module.scss';

/** The bar over the view, in CSS px */
const BAR_HEIGHT = 30;

function HexMonitorComponent(props: BmNodeProps<HexMonitorModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const barRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const source = useSheetStore(
    s => s.edges.find(e => e.to.node === node.id && e.to.port === MONITOR_IN)?.from.node ?? null
  );
  const sourceTitle = useSheetStore(s =>
    source ? nodeTitle(s.nodes.find(n => n.id === source)) : ''
  );
  const sourceResult = useEngineStore(s => (source ? s.results[source] : undefined));
  const sourceCancelled = useEngineStore(s => (source ? s.cancelled[source] === true : false));
  const noInput = useSheetStore(s => missingInput(s, node.id) !== null);

  const viewHeight = node.height - BAR_HEIGHT;
  const rows = rowsFor(viewHeight);
  const [firstRow, setFirstRow] = useState(0);
  const [goTo, setGoTo] = useState('');
  const [goToBad, setGoToBad] = useState(false);
  const [hovered, setHovered] = useState<number | null>(null);
  const view = useMemo(() => ({ firstRow, rows }), [firstRow, rows]);
  const windows = useHexWindows(noInput ? null : source, view);
  const bytes = windows.extent;
  const totalRows = rowCount(bytes);
  const shownFirst = clampFirstRow(firstRow, rows, totalRows);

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

  const jump = useCallback(
    (offset: number) => setFirstRow(rowForOffset(offset, rows, rowCount(windows.extent))),
    [rows, windows.extent]
  );

  const toEnd = async () => {
    const size = await windows.end();
    if (size !== null) setFirstRow(clampFirstRow(Infinity, rows, rowCount(size)));
  };

  // The corner handle: the node's size follows the pointer, written to the sheet on release
  const onResizeDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const shell = bodyRef.current?.closest<HTMLElement>('[data-node-canvas-node]');
    const body = bodyRef.current;
    if (!shell || !body) return;
    const zoom = shell.getBoundingClientRect().width / shell.offsetWidth || 1;
    const start = { x: e.clientX, y: e.clientY, w: node.width, h: node.height };
    let size = { w: node.width, h: node.height };
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end();
      size = {
        w: Math.max(HEX_MONITOR_MIN_SIZE.width, start.w + (ev.clientX - start.x) / zoom),
        h: Math.max(HEX_MONITOR_MIN_SIZE.height, start.h + (ev.clientY - start.y) / zoom),
      };
      shell.style.width = `${size.w}px`;
      body.style.height = `${size.h}px`;
    };
    const end = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', end);
      window.removeEventListener('blur', end);
      useSheetStore.getState().resizeNode(node.id, size.w, size.h);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
    window.addEventListener('blur', end);
  };

  const digits = offsetDigits(bytes);
  let sizeText = '';
  if (source && !sourceCancelled && windows.size !== null) sizeText = formatSize(windows.size);
  else if (source && !sourceCancelled && bytes > 0) {
    sizeText = t('tools.bitsmixer.nodes.hex.sizeSoFar', { size: formatSize(bytes) });
  }

  let empty: string | null = null;
  if (!source) empty = t('tools.bitsmixer.nodes.hex.noInput');
  else if (noInput) empty = t('tools.bitsmixer.strip.noInput');
  else if (sourceCancelled) empty = t('tools.bitsmixer.strip.cancelled');
  else if (windows.error) empty = errorText(windows.error);
  else if (!sourceResult && bytes === 0) empty = t('tools.bitsmixer.nodes.hex.loading');
  else if (sourceResult?.error) empty = t('tools.bitsmixer.strip.upstream', { node: sourceTitle });

  return (
    <BmNodeFrame
      {...props}
      title={t('tools.bitsmixer.nodes.hex.title')}
      accent={categoryColor('monitor')}
      width={node.width}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div ref={bodyRef} className={styles.monitorBody} style={{ height: node.height }}>
        <div ref={barRef} className={styles.monitorBar} style={{ height: BAR_HEIGHT }}>
          <span className={styles.monitorSize}>{sizeText}</span>
          {hovered !== null && (
            <span className={styles.monitorAt}>
              {t('tools.bitsmixer.nodes.hex.at', { offset: `0x${hexOffset(hovered, digits)}` })}
            </span>
          )}
          <span className={styles.monitorTools}>
            <input
              className={cc([styles.goTo, goToBad && styles.goToBad])}
              value={goTo}
              placeholder={t('tools.bitsmixer.nodes.hex.goTo')}
              title={t('tools.bitsmixer.nodes.hex.goToHint')}
              aria-label={t('tools.bitsmixer.nodes.hex.goTo')}
              spellCheck={false}
              disabled={!source}
              onMouseDown={e => e.stopPropagation()}
              onChange={e => {
                setGoTo(e.target.value);
                setGoToBad(false);
              }}
              onKeyDown={e => {
                if (e.key !== 'Enter') return;
                const offset = parseOffset(goTo);
                if (offset === null) setGoToBad(true);
                else jump(offset);
              }}
            />
            <button
              type="button"
              className={styles.monitorButton}
              disabled={!source}
              onMouseDown={e => e.stopPropagation()}
              onClick={() => setFirstRow(0)}
            >
              {t('tools.bitsmixer.nodes.hex.start')}
            </button>
            <button
              type="button"
              className={styles.monitorButton}
              disabled={!source || windows.findingEnd}
              onMouseDown={e => e.stopPropagation()}
              onClick={() => void toEnd()}
            >
              {windows.findingEnd
                ? t('tools.bitsmixer.nodes.hex.loading')
                : t('tools.bitsmixer.nodes.hex.end')}
            </button>
          </span>
        </div>
        {empty !== null ? (
          <div className={styles.monitorEmpty} style={{ height: viewHeight }}>
            {empty}
          </div>
        ) : (
          <HexView
            width={node.width - 2}
            height={viewHeight}
            firstRow={shownFirst}
            bytes={bytes}
            windows={windows}
            onFirstRow={setFirstRow}
            onHover={setHovered}
          />
        )}
        <span
          className={styles.resize}
          title={t('tools.bitsmixer.nodes.hex.resize')}
          onMouseDown={onResizeDown}
        />
      </div>
    </BmNodeFrame>
  );
}

export const HexMonitorNode = memo(HexMonitorComponent);
