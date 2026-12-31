/**
 * The Image view (bitsmixer-nodes.md 2.5; UI.md, "The Image view"): a monitor on bytes that shows
 * them as a picture when they're a PNG, JPEG, GIF (its first frame), WebP, BMP, ICO or SVG. The
 * page decodes it (use-image-data.ts), never the engine; it's drawn on the view's canvas
 * (image-canvas.tsx). Other bytes show in words, with their first bytes in hex.
 *
 * The bar: what the picture is (`PNG · 296 × 296 · 1.2 KiB`), then the zoom: Fit (the default),
 * 1:1, and a step out and in by whole numbers of screen pixels per image pixel, to 16, for an
 * `image` value to 64. The zoom is saved
 * with the node; resized by its corner like the other views. When the bar can't hold everything,
 * Zoom out and Zoom in fold away first, so the picture's words keep their room (use-bar-fold.ts):
 * the zoom's label then opens a menu of them. While they fit, it's a plain label.
 *
 * An `image` value is drawn from its pixels, with its size and its pixel format in the bar
 * (`8,160 × 6,120 · RGBA 8`); Copy and Save give it as a PNG. Four switches choose which of its
 * channels are drawn, one alone as grey: they change what the view shows, never the value, nor what
 * Copy and Save give. They're outlined while one is off, and never fold away. *Show pixels* on a
 * file Decode image reads puts that op before the view.
 *
 * From 1:1 the bar says the pixel under the pointer (pixel-line.tsx), and a click selects one, marked
 * in the Hex views of the value (use-selected-pixel.ts). Up close a grid lies between the pixels.
 *
 * A list shows one item at a time, as the Hex view does: the stepper in the bar, the item's range
 * read as the value, or an `image` of a list from the view's hidden Item at. The node and its sidebar
 * tab show the same item; Copy and Save act on it.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import { MonitorSaveButton } from '@/bitsmixer/features/save/monitor-save-button';
import { coverable, CoverAgain } from '@/bitsmixer/features/secrets/view-cover';
import { LuChevronDown, LuCopy, LuGrid3X3, LuMaximize, LuZoomIn, LuZoomOut } from 'react-icons/lu';
import { ALL_CHANNELS, channelOn, type ChannelSet } from '@shared/domain/channels';
import { ContextMenu } from '@ui/menu';
import { ChannelSwitches } from '@ui/controls/channel-switches/channel-switches';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { isList } from '@shared/tools/bitsmixer/list-types';
import {
  ListStepper,
  sharedListKey,
  useItemStep,
  useListView,
} from '@/bitsmixer/features/lists/list-stepper';
import { viewItemId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import type { TranslationKey } from '@i18n';
import { errorText } from '@shared/tools/bitsmixer/ops';
import {
  DECODED_TYPES,
  showPixels,
} from '@/bitsmixer/features/sheets/bitsmixer-sheet/insert-parse';
import { useIsOld } from '@/bitsmixer/features/nodes/use-is-late';
import { useOutputState, useStop } from '@/bitsmixer/features/nodes/use-wired-source';
import { useFailedTitle } from '@/bitsmixer/features/nodes/error-node-title';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { againHistoryStep, flushHistory } from '@/bitsmixer/stores/history';
import { useShownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { IMAGE_MONITOR_MIN_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import {
  MONITOR_IN,
  type ImageMonitorNode as ImageMonitorModel,
  FILE_ZOOMS,
  PIXEL_ZOOMS,
} from '@shared/tools/bitsmixer/projection/sheet';
import { formatSize } from '@shared/utils/format-size';
import { hexPairs } from '@shared/utils/hex';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { monitorHeader } from '@/bitsmixer/features/nodes/monitor-header';
import { useCornerResize } from '@/bitsmixer/features/nodes/use-corner-resize';
import {
  CornerHandle,
  useMonitorInput,
  type MonitorViewProps,
} from '@/bitsmixer/features/nodes/monitor-view';
import type { ImageCopyActions } from '@/bitsmixer/features/nodes/node-menu';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import type { Point } from '@shared/domain/geometry';
import { selectedByPress } from '@features/node-canvas/canvas/selection';
import { ImageCanvas, type CanvasPixels } from './image-canvas';
import { HoveredPixel, PixelLine } from './pixel-line';
import { useSelectedPixel } from './use-selected-pixel';
import { canWriteImage, imageCopyBlock, svgText, writeImage } from './image-copy';
import { canWriteClipboard, clipboardStatus, useClipboardRefusal } from '@ui/clipboard';
import { CopyIndicator, useCopyFeedback, useCopyText } from '@ui/copy-feedback';
import {
  fileZoom,
  fitScale,
  IMAGE_LABEL,
  imageHeader,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_PIXELS,
  panShowing,
  scaleOf,
  zoomIn,
  zoomOut,
} from '@shared/tools/bitsmixer/image-model';
import { useKeptImageData, type ImageData } from './use-image-data';
import { hasPixel } from '@shared/tools/bitsmixer/image-pixel';
import { MAKE_IMAGE } from '@shared/tools/bitsmixer/projection/converters';
import { imageText } from '@shared/tools/bitsmixer/image-text';
import { ImageFacts } from './image-facts';
import { useBarFold } from './use-bar-fold';

/** The bar over the picture, in CSS px */
const BAR_HEIGHT = 30;
/** Zoom out and Zoom in with their gaps, before the bar has measured them */
const FOLD_WIDTH = 52;

/** The Image view's bar and picture: its node's, and the sidebar's (monitor-view.tsx) */
function ImageMonitorViewImpl({
  node,
  input,
  visible,
  settings,
  size: corner,
  barRef: nodeBar,
  corner: cornerHandle,
  copyActions,
  place: drawnIn,
}: MonitorViewProps<ImageMonitorModel, Pick<ImageMonitorModel, 'zoom'>> & {
  /** The node's menu's Copy image: the view's actions, as it has them now */
  copyActions?: React.MutableRefObject<ImageCopyActions | null>;
}) {
  const { t, i18n } = useTranslation();
  const ownBar = useRef<HTMLDivElement>(null);
  const barRef = nodeBar ?? ownBar;
  const [zoomMenu, setZoomMenu] = useState<HTMLButtonElement | null>(null);
  const {
    edge,
    noInput,
    endNode: engineSource,
    sourcePort,
    endPort,
    type: wiredType,
  } = useMonitorInput(node.id, input, visible);
  const engine = useNodeCanvasEngine();
  const readOnly = useShownReadOnly();
  // A list of images: the ops on an image are on the one the view's hidden Item at gives
  const isImageList = wiredType === 'list<image>';
  const pixels = wiredType === 'image' || isImageList;
  const source = edge?.from.node ?? null;
  const wired = useOutputState(engineSource, sourcePort);
  const stop = useStop(engineSource, sourcePort, true);
  const failedTitle = useFailedTitle(wired?.error ?? stop, source);
  const sourceCancelled = useEngineStore(s =>
    engineSource ? s.cancelled[engineSource] === true : false
  );
  const made = useSheetStore(s =>
    s.nodes.some(n => n.id === engineSource && n.kind === 'op' && n.op === MAKE_IMAGE)
  );
  const itemNode = isImageList ? viewItemId(node.id) : null;
  const listKey = useValueKey(engineSource, sourcePort);
  const itemKey = useValueKey(itemNode);
  const valueKey = itemNode ? itemKey : listKey;
  const active = !!engineSource && !noInput && !sourceCancelled && !wired?.error;
  // A list: one item at a time, read from its range. The views of this monitor (its node, its
  // sidebar tab) show the same one
  const isListValue = wiredType !== undefined && isList(wiredType);
  const listView = useListView(
    engineSource,
    sourcePort,
    isListValue && active,
    sharedListKey(node.id, input)
  );
  useItemStep(node.id, isImageList && listView.info !== null, listView.index);
  // Nothing is read by the last item's range: `place` below is already the new one's
  const item = isListValue && !isImageList && listView.current ? listView.slice : null;
  // A list whose value changed has no facts for a moment, and then says item 0
  const itemShown = useRef(0);
  if (listView.info) itemShown.current = listView.index;
  const noItems = isListValue && (listView.list.state === 'error' || listView.info?.count === 0);
  // From one image of a list to the next, the last picture stays as it does through a change of one
  const place = JSON.stringify([
    engineSource,
    sourcePort,
    wiredType,
    isListValue && !isImageList ? itemShown.current : null,
  ]);
  const hasItem = isImageList ? !!listView.info && !noItems : !!item;
  const { data, isKept } = useKeptImageData(
    active && (!isListValue || hasItem) ? (itemNode ?? engineSource) : null,
    itemNode ? undefined : (item?.port ?? sourcePort),
    valueKey,
    undefined,
    item,
    itemNode ? 'out' : pixels ? (endPort ?? null) : null,
    active && !noItems ? place : null
  );
  const isOld = useIsOld(!isKept);
  const clipboardRefused = useClipboardRefusal(s => s.image);
  const textRefused = useClipboardRefusal(s => s.text);
  const feedback = useCopyFeedback();
  const copySvg = useCopyText();
  const copyButton = useRef<HTMLButtonElement>(null);

  const number = useCallback((n: number) => n.toLocaleString(i18n.language), [i18n.language]);
  const viewWidth = corner.width - 2;
  const viewHeight = corner.height - BAR_HEIGHT;
  const fit =
    data.state === 'ready' ? fitScale(data.dims, { width: viewWidth, height: viewHeight }) : 1;
  const steps = pixels ? PIXEL_ZOOMS : FILE_ZOOMS;
  const closest = steps[steps.length - 1];
  const saved = settings?.value.zoom ?? node.zoom;
  const zoom = pixels ? saved : fileZoom(saved);
  const scale = scaleOf(zoom, fit);
  // Where the view is stays when the picture changes, also through a value that failed, and is
  // kept as it was asked for: the canvas moves it inside a smaller picture's edges
  const view = `${place}|${String(zoom)}`;
  const [at, setAt] = useState<{ view: string; pan: Point } | null>(null);
  if (data.state === 'ready' && at?.view !== view)
    setAt({ view, pan: { x: data.dims.width / 2, y: data.dims.height / 2 } });

  const info = (data.state === 'ready' && data.info) || null;
  const selectable = pixels && !settings && !input && endPort !== undefined;
  const hovered = useRef<HoveredPixel>(null);
  hovered.current ??= new HoveredPixel();
  const showPixel = (pixel: Point) => {
    if (!info || !at) return;
    const pan = panShowing(info, { width: viewWidth, height: viewHeight }, scale, at.pan, pixel);
    if (pan.x !== at.pan.x || pan.y !== at.pan.y) setAt({ view, pan });
  };
  const { selected, select } = useSelectedPixel(
    selectable ? node.id : null,
    selectable && engineSource
      ? {
          node: engineSource,
          port: endPort,
          ...(isImageList ? { at: listView.slice?.offset ?? 0 } : {}),
        }
      : null,
    info,
    showPixel
  );
  const canvasPixels: CanvasPixels | undefined = info
    ? {
        selected,
        hover: hovered.current.set,
        selecting: selectable
          ? {
              click: pixel => {
                if (drawnIn !== 'node' || !selectedByPress(node.id)) select(pixel);
              },
              step: (dx, dy) => {
                const next = selected && { x: selected.x + dx, y: selected.y + dy };
                if (!next || !hasPixel(info, next)) return;
                select(next);
                showPixel(next);
              },
              clear: () => select(null),
            }
          : undefined,
      }
    : undefined;

  const empty = ((): string | null => {
    if (!source) return t('tools.bitsmixer.nodes.image.noInput');
    if (noInput) return t('tools.bitsmixer.strip.noInput');
    if (sourceCancelled) return t('tools.bitsmixer.strip.cancelled');
    if (wired?.error) return t('tools.bitsmixer.strip.upstream', { node: failedTitle });
    if (isListValue && listView.list.state === 'error') return errorText(listView.list.error);
    if (isListValue && listView.info?.count === 0) return t('tools.bitsmixer.list.noItems');
    return emptyText(data);
  })();

  function emptyText(d: ImageData): string | null {
    switch (d.state) {
      case 'idle':
      case 'reading':
        return stop
          ? t('tools.bitsmixer.strip.upstream', { node: failedTitle })
          : t('tools.bitsmixer.nodes.image.loading');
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
    data.state === 'ready' && data.info
      ? imageText(data.info)
      : data.state === 'ready'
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
  const hostRefusal = t('ui.clipboard.refused');
  const copyReason = imageCopyBlock(data, empty, !clipboardRefused && canWriteImage(), {
    unavailable: hostRefusal,
    tooLarge: t('tools.bitsmixer.nodes.image.copyTooLarge'),
    loading: t('tools.bitsmixer.nodes.image.loading'),
  });
  const svgParts = ready && !data.info && empty === null ? data.svgParts : undefined;
  const copyText =
    copyReason && svgParts
      ? {
          reason: textRefused || !canWriteClipboard('text') ? hostRefusal : null,
          run: (control: HTMLElement | null) => copySvg(control, svgText(svgParts)),
        }
      : undefined;
  const copy = (control: HTMLElement | null = copyButton.current) => {
    if (!ready || copyReason) return;
    void writeImage(data).then(
      () => feedback(control, 'copied'),
      (error: unknown) => feedback(control, clipboardStatus(error))
    );
  };
  const zoomText = zoom === 'fit' ? t('tools.bitsmixer.nodes.image.fit') : `${zoom}×`;
  const fitOff = !ready || !!settings?.readOnly || zoom === 'fit';
  const actualOff = !ready || !!settings?.readOnly || zoom === 1;
  const zoomOutOff = !ready || !!settings?.readOnly || zoom === 'fit';
  const zoomInOff = !ready || !!settings?.readOnly || zoom === closest;
  const setZoom = (zoom: ImageModelZoom) =>
    settings ? settings.set({ zoom }) : useSheetStore.getState().setImageZoom(node.id, zoom);

  // Only what is drawn: a Report's view has none
  const channels = (!settings && pixels && node.channels) || ALL_CHANNELS;
  // Copy and Save give the picture itself, whatever is drawn of it
  const partly = channels !== ALL_CHANNELS;
  const copyLabel = t(`tools.bitsmixer.nodes.image.${partly ? 'copyAllChannels' : 'copy'}`);
  const loads = useSheetStore(s => s.loads);
  const setChannels = (set: ChannelSet) => {
    const sheet = useSheetStore.getState();
    if (sheet.loads !== loads) return;
    sheet.setImageChannels(node.id, set);
    flushHistory();
  };
  const replaceChannels = (set: ChannelSet) => {
    const sheet = useSheetStore.getState();
    if (sheet.loads !== loads) return false;
    const change = () => sheet.setImageChannels(node.id, set);
    // Looking at a built-in chain makes no steps of undo
    if (!readOnly) return againHistoryStep(node.id, 'setImageChannels', change);
    change();
    return true;
  };
  const fileType = 'type' in data ? data.type : null;
  const decodable =
    !settings && !readOnly && !isListValue && fileType !== null && DECODED_TYPES.has(fileType);
  // An image's channels and a file's Show pixels stay in the bar, so Fit and 1:1 may fold away too
  const stages = pixels || decodable ? 2 : 1;
  const folded = Math.min(useBarFold(barRef, FOLD_WIDTH, stages), stages);

  // A list's item saved in place of the list; none while it has no item shown
  const saveItem = isListValue
    ? listView.slice && { offset: listView.slice.offset, length: listView.slice.length }
    : undefined;

  if (copyActions) copyActions.current = { reason: copyReason, copy, copyText };
  // A view that is covered again leaves no picture behind for the node's menu
  useEffect(
    () => () => {
      if (copyActions) copyActions.current = null;
    },
    [copyActions]
  );

  return (
    <div
      className={cc([styles.monitorBody, isOld && styles.oldView])}
      style={{ height: corner.height }}
      data-bm-image-view={node.id}
      data-bm-old={isOld || undefined}
    >
      <div
        ref={barRef}
        data-node-canvas-port-row
        className={cc([styles.monitorBar, isListValue && styles.imageListBar])}
        style={{ height: BAR_HEIGHT }}
      >
        {header && (
          <span
            className={`${styles.monitorSize} ${styles.monitorSizeShrinks}`}
            data-bm-image-header
            data-bm-bar-info
          >
            {isListValue && data.state === 'ready' && data.info ? (
              <ImageFacts text={header} />
            ) : (
              header
            )}
            <HoverHint kind="state" hint={() => header} />
          </span>
        )}
        {isListValue && <ListStepper view={listView} />}
        <span className={styles.monitorTools} data-monitor-tools>
          {pixels && !settings && (
            <span className={styles.imageChannels} onMouseDown={e => e.stopPropagation()}>
              <ChannelSwitches
                value={channels}
                label={t('tools.bitsmixer.nodes.image.channels')}
                compact
                marked
                onChange={setChannels}
                onReplace={replaceChannels}
              />
            </span>
          )}
          {decodable && (
            <button
              type="button"
              className={styles.monitorIcon}
              aria-label={t('tools.bitsmixer.nodes.image.showPixels')}
              data-bm-image-show-pixels
              onMouseDown={e => e.stopPropagation()}
              onClick={() => showPixels(engine, node.id)}
            >
              <LuGrid3X3 />
              <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.image.showPixelsHint')} />
            </button>
          )}
          {folded > 0 ? (
            <button
              type="button"
              className={`${styles.imageZoom} ${styles.imageZoomMenu}`}
              disabled={!ready || settings?.readOnly}
              aria-haspopup="menu"
              aria-expanded={!!zoomMenu}
              aria-label={t('tools.bitsmixer.nodes.image.zoomMenu', { zoom: zoomText })}
              data-bm-image-zoom
              data-bm-image-folded=""
              onMouseDown={e => e.stopPropagation()}
              onClick={e => setZoomMenu(zoomMenu ? null : e.currentTarget)}
            >
              {zoomText}
              <LuChevronDown aria-hidden />
            </button>
          ) : (
            <span className={styles.imageZoom} data-bm-image-zoom>
              {zoomText}
            </span>
          )}
          {folded < 2 && (
            <>
              <button
                type="button"
                className={styles.monitorIcon}
                disabled={fitOff}
                aria-label={t('tools.bitsmixer.nodes.image.fitHint')}
                data-bm-image-fit
                data-bm-bar-fold="2"
                onMouseDown={e => e.stopPropagation()}
                onClick={() => setZoom('fit')}
              >
                <LuMaximize />
                <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.image.fitHint')} />
              </button>
              <button
                type="button"
                className={`${styles.monitorIcon} ${styles.imageOneToOne}`}
                disabled={actualOff}
                aria-label={t('tools.bitsmixer.nodes.image.actualHint')}
                data-bm-image-actual
                data-bm-bar-fold="2"
                onMouseDown={e => e.stopPropagation()}
                onClick={() => setZoom(1)}
              >
                1:1
                <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.image.actualHint')} />
              </button>
            </>
          )}
          {!folded && (
            <>
              <button
                type="button"
                className={styles.monitorIcon}
                disabled={zoomOutOff}
                aria-label={t('tools.bitsmixer.nodes.image.zoomOut')}
                data-bm-image-zoom-out
                data-bm-bar-fold="1"
                onMouseDown={e => e.stopPropagation()}
                onClick={() => setZoom(zoomOut(zoom, steps))}
              >
                <LuZoomOut />
                <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.image.zoomOut')} />
              </button>
              <button
                type="button"
                className={styles.monitorIcon}
                disabled={zoomInOff}
                aria-label={t('tools.bitsmixer.nodes.image.zoomIn')}
                data-bm-image-zoom-in
                data-bm-bar-fold="1"
                onMouseDown={e => e.stopPropagation()}
                onClick={() => setZoom(zoomIn(zoom, fit, steps))}
              >
                <LuZoomIn />
                <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.image.zoomIn')} />
              </button>
            </>
          )}
          <button
            type="button"
            className={styles.monitorIcon}
            aria-label={copyLabel}
            aria-disabled={copyReason ? true : undefined}
            aria-description={copyReason ?? undefined}
            data-bm-image-copy
            ref={copyButton}
            onMouseDown={e => e.stopPropagation()}
            onClick={event => copy(event.currentTarget)}
          >
            <CopyIndicator>
              <LuCopy />
            </CopyIndicator>
            <HoverHint
              kind="both"
              stateHint={() => copyReason}
              hint={() => (copyReason ? `${copyLabel}\n${copyReason}` : copyLabel)}
            />
          </button>
          <CoverAgain />
          <MonitorSaveButton
            node={node.id}
            input={input}
            item={saveItem}
            label={partly ? t('tools.bitsmixer.nodes.image.saveAllChannels') : undefined}
          />
        </span>
      </div>
      {info && data.state === 'ready' && data.info && empty === null && (
        <PixelLine
          bar={barRef}
          info={info}
          reader={data.numbers}
          hovered={hovered.current}
          selected={selected}
        />
      )}
      {zoomMenu && folded > 0 && (
        <ContextMenu
          anchorEl={zoomMenu}
          triggerEl={zoomMenu}
          open
          placement="bottom-end"
          onClose={() => setZoomMenu(null)}
        >
          {folded > 1 && (
            <ContextMenu.Item
              label={t('tools.bitsmixer.nodes.image.fitHint')}
              disabled={fitOff}
              onAction={() => {
                setZoomMenu(null);
                setZoom('fit');
              }}
            />
          )}
          {folded > 1 && (
            <ContextMenu.Item
              label={t('tools.bitsmixer.nodes.image.actualHint')}
              disabled={actualOff}
              onAction={() => {
                setZoomMenu(null);
                setZoom(1);
              }}
            />
          )}
          <ContextMenu.Item
            label={t('tools.bitsmixer.nodes.image.zoomOut')}
            disabled={zoomOutOff}
            onAction={() => {
              setZoomMenu(null);
              setZoom(zoomOut(zoom, steps));
            }}
          />
          <ContextMenu.Item
            label={t('tools.bitsmixer.nodes.image.zoomIn')}
            disabled={zoomInOff}
            onAction={() => {
              setZoomMenu(null);
              setZoom(zoomIn(zoom, fit, steps));
            }}
          />
        </ContextMenu>
      )}
      {empty !== null || data.state !== 'ready' || !at ? (
        <div className={styles.monitorEmpty} style={{ height: viewHeight }} data-bm-image-empty>
          <span>
            {empty}
            {data.state === 'notImage' && (
              <>
                <br />
                {t('tools.bitsmixer.nodes.image.rawPixels')}
              </>
            )}
          </span>
        </div>
      ) : (
        <div className={styles.imagePlace}>
          <ImageCanvas
            width={viewWidth}
            height={viewHeight}
            picture={data.info ? data.switched(channels) : data.picture}
            dims={data.dims}
            tiles={data.info && data.tiles}
            channels={channels}
            scale={scale}
            pan={at.pan}
            onPan={pan => setAt({ view, pan })}
            pixels={canvasPixels}
          />
          {data.info && data.clear && channelOn(channels, 'a') && channels !== 'a' && (
            <div className={styles.imageNote} data-bm-image-note>
              <span>
                {t('tools.bitsmixer.nodes.image.clear')}
                {made && (
                  <>
                    <br />
                    {t('tools.bitsmixer.nodes.image.clearAlpha')}
                  </>
                )}
              </span>
            </div>
          )}
        </div>
      )}
      {cornerHandle}
    </div>
  );
}
/** Memoised: a Report slot gives stable props, so a keystroke elsewhere draws nothing here */
export const ImageMonitorView = coverable(memo(ImageMonitorViewImpl));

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
        const actions = copyActions.current;
        return actions ? actions.reason : i18n.t('tools.bitsmixer.covered.word');
      },
      copy: control => copyActions.current?.copy(control),
      // An SVG's own text: offered only while the view has one
      get copyText() {
        return copyActions.current?.copyText;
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
