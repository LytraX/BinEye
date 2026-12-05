/**
 * The Image view (bitsmixer-nodes.md 2.5; UI.md, "The Image view"): a monitor on bytes that shows
 * them as a picture when they're a PNG, JPEG, GIF (its first frame), WebP, BMP, ICO or SVG. The
 * page decodes it (use-image-data.ts), never the engine; it's drawn on the view's canvas
 * (image-canvas.tsx). Other bytes show in words, with their first bytes in hex.
 *
 * The bar: what the picture is (`PNG · 296 × 296 · 1.2 KiB`), then the zoom: Fit (the default),
 * 1:1, and a step out and in by whole numbers of screen pixels per image pixel. The zoom is saved
 * with the node; resized by its corner like the other views.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MonitorSaveButton } from '@/bitsmixer/features/save/monitor-save-button';
import { LuCheck, LuCopy, LuMaximize, LuZoomIn, LuZoomOut } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { errorText } from '@/bitsmixer/engine/ops';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { missingInput, wiredPort } from '@/bitsmixer/stores/ports';
import { IMAGE_MONITOR_MIN_SIZE } from '../../stores/node-sizes';
import {
  IMAGE_ZOOM_MAX,
  MONITOR_IN,
  type ImageMonitorNode as ImageMonitorModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { formatSize, hexPairs } from '@/bitsmixer/utils/format';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { monitorHeader } from '@/bitsmixer/features/nodes/monitor-header';
import { useCornerResize } from '@/bitsmixer/features/nodes/use-corner-resize';
import { CornerHandle, type MonitorViewProps } from '@/bitsmixer/features/nodes/monitor-view';
import type { ImageCopyActions } from '@/bitsmixer/features/nodes/node-menu';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { ImageCanvas } from './image-canvas';
import {
  canWriteImage,
  imageCopyBlock,
  ImageCopyError,
  svgText,
  useImageClipboardRefusal,
  writeImage,
} from './image-copy';
import {
  fitScale,
  IMAGE_LABEL,
  imageHeader,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_PIXELS,
  scaleOf,
  zoomIn,
  zoomOut,
} from './image-model';
import { useImageData, type ImageData } from './use-image-data';

/** The bar over the picture, in CSS px */
const BAR_HEIGHT = 30;

/** The Image view's bar and picture: its node's, and the sidebar's (monitor-view.tsx) */
export function ImageMonitorView({
  node,
  size: corner,
  barRef: nodeBar,
  corner: cornerHandle,
  copyActions,
}: MonitorViewProps<ImageMonitorModel> & {
  /** The node's menu's Copy image: the view's actions, as it has them now */
  copyActions?: React.MutableRefObject<ImageCopyActions | null>;
}) {
  const { t, i18n } = useTranslation();
  const ownBar = useRef<HTMLDivElement>(null);
  const barRef = nodeBar ?? ownBar;
  const source = useSheetStore(
    s => s.edges.find(e => e.to.node === node.id && e.to.port === MONITOR_IN)?.from.node ?? null
  );
  const sourceTitle = useSheetStore(s =>
    source ? nodeTitle(s.nodes.find(n => n.id === source)) : ''
  );
  const engineSource = useSheetStore(s => {
    const e = s.edges.find(x => x.to.node === node.id && x.to.port === MONITOR_IN);
    return e ? (engineEndOf(s, e.from)?.node ?? null) : null;
  });
  // Another output than its node's first: its own port (Generate QR's Text)
  const sourcePort = useSheetStore(s => wiredPort(s, { node: node.id, port: MONITOR_IN }));
  const noInput = useSheetStore(s => missingInput(s, node.id) !== null);
  const sourceResult = useEngineStore(s => (engineSource ? s.results[engineSource] : undefined));
  const sourceCancelled = useEngineStore(s =>
    engineSource ? s.cancelled[engineSource] === true : false
  );
  const valueKey = useValueKey(engineSource, sourcePort);
  const active = !!engineSource && !noInput && !sourceCancelled && !sourceResult?.error;
  const data = useImageData(active ? engineSource : null, sourcePort, valueKey);
  const clipboardRefused = useImageClipboardRefusal(s => s.refused);
  const [copyNote, setCopyNote] = useState<{ text: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!copyNote) return;
    const timer = setTimeout(() => setCopyNote(null), copyNote.ok ? 1200 : 4000);
    return () => clearTimeout(timer);
  }, [copyNote]);

  const number = useCallback((n: number) => n.toLocaleString(i18n.language), [i18n.language]);
  const viewWidth = corner.width - 2;
  const viewHeight = corner.height - BAR_HEIGHT;
  const fit =
    data.state === 'ready' ? fitScale(data.dims, { width: viewWidth, height: viewHeight }) : 1;
  const scale = scaleOf(node.zoom, fit);

  const empty = ((): string | null => {
    if (!source) return t('tools.bitsmixer.nodes.image.noInput');
    if (noInput) return t('tools.bitsmixer.strip.noInput');
    if (sourceCancelled) return t('tools.bitsmixer.strip.cancelled');
    if (sourceResult?.error) return t('tools.bitsmixer.strip.upstream', { node: sourceTitle });
    return emptyText(data);
  })();

  function emptyText(d: ImageData): string | null {
    switch (d.state) {
      case 'idle':
      case 'reading':
        return t('tools.bitsmixer.nodes.image.loading');
      case 'empty':
        return t('tools.bitsmixer.nodes.image.emptyValue');
      case 'notImage':
        return t('tools.bitsmixer.nodes.image.notImage', { bytes: hexPairs(d.head) });
      case 'over':
        return d.limit.kind === 'bytes'
          ? t('tools.bitsmixer.nodes.image.tooManyBytes', {
              size: formatSize(d.limit.size),
              max: formatSize(MAX_IMAGE_BYTES),
            })
          : t('tools.bitsmixer.nodes.image.tooManyPixels', {
              width: number(d.limit.width),
              height: number(d.limit.height),
              megapixels: number(Math.round((d.limit.width * d.limit.height) / 1e5) / 10),
              max: number(MAX_IMAGE_PIXELS / 1e6),
            });
      case 'decodeFailed':
        return d.message
          ? t('tools.bitsmixer.nodes.image.decodeFailedWhy', {
              type: IMAGE_LABEL[d.type],
              message: d.message,
            })
          : t('tools.bitsmixer.nodes.image.decodeFailed', { type: IMAGE_LABEL[d.type] });
      case 'error':
        return errorText(d.error);
      case 'failed':
        return d.message
          ? t('tools.bitsmixer.nodes.image.readFailedWhy', { message: d.message })
          : t('tools.bitsmixer.nodes.image.readFailed');
      case 'ready':
        return null;
    }
  }

  const header =
    data.state === 'ready'
      ? imageHeader(
          data.type,
          data.dims,
          formatSize(data.size),
          number,
          d =>
            t('tools.bitsmixer.nodes.image.drawnAt', {
              width: number(d.width),
              height: number(d.height),
            }),
          data.own ?? null
        )
      : data.state === 'over' && data.type
        ? IMAGE_LABEL[data.type]
        : '';
  const ready = data.state === 'ready';
  const copyLabel = t('tools.bitsmixer.nodes.image.copy');
  const hostRefusal = t('tools.bitsmixer.nodes.image.clipboardUnavailable');
  const copyReason = imageCopyBlock(data, empty, !clipboardRefused && canWriteImage(), {
    unavailable: hostRefusal,
    tooLarge: t('tools.bitsmixer.nodes.image.copyTooLarge'),
    loading: t('tools.bitsmixer.nodes.image.loading'),
  });
  const svgParts = ready && empty === null ? data.svgParts : undefined;
  const copyText =
    copyReason && svgParts && typeof navigator.clipboard?.writeText === 'function'
      ? () => {
          void navigator.clipboard.writeText(svgText(svgParts)).then(
            () => setCopyNote({ text: t('tools.bitsmixer.nodes.text.copied'), ok: true }),
            () => setCopyNote({ text: t('tools.bitsmixer.nodes.image.textRefused'), ok: false })
          );
        }
      : undefined;
  const copy = () => {
    if (!ready || copyReason) return;
    void writeImage(data).then(
      () => setCopyNote({ text: t('tools.bitsmixer.nodes.text.copied'), ok: true }),
      (error: unknown) => {
        const kind = error instanceof ImageCopyError ? error.kind : null;
        setCopyNote({
          text:
            kind === 'retry'
              ? t('tools.bitsmixer.nodes.image.copyAgain')
              : kind === 'refused'
                ? hostRefusal
                : t('tools.bitsmixer.nodes.image.copyFailed', {
                    why: error instanceof Error ? error.message : String(error),
                  }),
          ok: false,
        });
      }
    );
  };
  const zoomText = node.zoom === 'fit' ? t('tools.bitsmixer.nodes.image.fit') : `${node.zoom}×`;
  const setZoom = (zoom: ImageModelZoom) => useSheetStore.getState().setImageZoom(node.id, zoom);

  if (copyActions) copyActions.current = { reason: copyReason, copy, copyText };

  return (
    <div
      className={styles.monitorBody}
      style={{ height: corner.height }}
      data-bm-image-view={node.id}
    >
      <div
        ref={barRef}
        data-node-canvas-port-row
        className={styles.monitorBar}
        style={{ height: BAR_HEIGHT }}
      >
        {header && (
          <span
            className={`${styles.monitorSize} ${styles.monitorSizeShrinks}`}
            data-bm-image-header
          >
            {header}
            <HoverHint hint={() => header} />
          </span>
        )}
        <span className={styles.monitorTools} data-bm-monitor-tools>
          <span className={styles.imageZoom} data-bm-image-zoom>
            {zoomText}
          </span>
          <button
            type="button"
            className={styles.monitorIcon}
            disabled={!ready || node.zoom === 'fit'}
            aria-label={t('tools.bitsmixer.nodes.image.fitHint')}
            data-bm-image-fit
            onMouseDown={e => e.stopPropagation()}
            onClick={() => setZoom('fit')}
          >
            <LuMaximize />
            <HoverHint hint={() => t('tools.bitsmixer.nodes.image.fitHint')} />
          </button>
          <button
            type="button"
            className={`${styles.monitorIcon} ${styles.imageOneToOne}`}
            disabled={!ready || node.zoom === 1}
            aria-label={t('tools.bitsmixer.nodes.image.actualHint')}
            data-bm-image-actual
            onMouseDown={e => e.stopPropagation()}
            onClick={() => setZoom(1)}
          >
            1:1
            <HoverHint hint={() => t('tools.bitsmixer.nodes.image.actualHint')} />
          </button>
          <button
            type="button"
            className={styles.monitorIcon}
            disabled={!ready || node.zoom === 'fit'}
            aria-label={t('tools.bitsmixer.nodes.image.zoomOut')}
            data-bm-image-zoom-out
            onMouseDown={e => e.stopPropagation()}
            onClick={() => setZoom(zoomOut(node.zoom))}
          >
            <LuZoomOut />
            <HoverHint hint={() => t('tools.bitsmixer.nodes.image.zoomOut')} />
          </button>
          <button
            type="button"
            className={styles.monitorIcon}
            disabled={!ready || node.zoom === IMAGE_ZOOM_MAX}
            aria-label={t('tools.bitsmixer.nodes.image.zoomIn')}
            data-bm-image-zoom-in
            onMouseDown={e => e.stopPropagation()}
            onClick={() => setZoom(zoomIn(node.zoom, fit))}
          >
            <LuZoomIn />
            <HoverHint hint={() => t('tools.bitsmixer.nodes.image.zoomIn')} />
          </button>
          <button
            type="button"
            className={styles.monitorIcon}
            aria-label={copyLabel}
            aria-disabled={copyReason ? true : undefined}
            aria-description={copyReason ?? undefined}
            data-bm-image-copy
            onMouseDown={e => e.stopPropagation()}
            onClick={copy}
          >
            {copyNote?.ok ? <LuCheck /> : <LuCopy />}
            <HoverHint hint={() => (copyReason ? `${copyLabel}\n${copyReason}` : copyLabel)} />
          </button>
          <MonitorSaveButton node={node.id} />
        </span>
      </div>
      {empty !== null || data.state !== 'ready' ? (
        <div className={styles.monitorEmpty} style={{ height: viewHeight }} data-bm-image-empty>
          {empty}
        </div>
      ) : (
        <ImageCanvas
          width={viewWidth}
          height={viewHeight}
          picture={data.picture}
          dims={data.dims}
          scale={scale}
          resetKey={`${valueKey ?? ''}|${String(node.zoom)}`}
        />
      )}
      <span
        className={copyNote && !copyNote.ok ? styles.imageCopyNote : styles.imageCopyAnnouncement}
        role="status"
      >
        {copyNote?.text}
      </span>
      {cornerHandle}
    </div>
  );
}

function ImageMonitorComponent(props: BmNodeProps<ImageMonitorModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const corner = useCornerResize(
    node.id,
    { width: node.width, height: node.height },
    IMAGE_MONITOR_MIN_SIZE
  );
  const barRef = useRef<HTMLDivElement>(null);
  const copyActions = useRef<ImageCopyActions | null>(null);
  // The menu reads the view's actions when it opens
  const imageCopy = useMemo<ImageCopyActions>(
    () => ({
      get reason() {
        return copyActions.current?.reason ?? null;
      },
      copy: () => copyActions.current?.copy(),
      // An SVG's own text: offered only while the view has one
      get copyText() {
        return copyActions.current?.copyText ? () => copyActions.current?.copyText?.() : undefined;
      },
    }),
    []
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
        dataType: 'bytes',
        glyph: 'square',
        description: { key: 'tools.bitsmixer.nodes.image.input' as TranslationKey },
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
      {...monitorHeader(node, t('tools.bitsmixer.nodes.image.viewOnly'))}
      width={corner.width}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
      menu
      imageCopy={imageCopy}
    >
      <ImageMonitorView
        node={node}
        place="node"
        size={corner}
        barRef={barRef}
        copyActions={copyActions}
        corner={
          <CornerHandle
            title={t('tools.bitsmixer.nodes.image.resize')}
            onMouseDown={corner.onResizeDown}
          />
        }
      />
    </BmNodeFrame>
  );
}

type ImageModelZoom = ImageMonitorModel['zoom'];

export const ImageMonitorNode = memo(ImageMonitorComponent);
