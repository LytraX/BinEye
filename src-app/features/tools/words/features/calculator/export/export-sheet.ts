/**
 * Calculator sheet export: prepare, measure the shown sheet into a scene, render it as SVG, and
 * rasterise it for PNG. See docs/en/architecture/sheets/calculator/EXPORT.md#architecture.
 */
import { i18n } from '@i18n';
import { FileFilter } from '@utils/filesystem';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { DEFAULT_PNG_SCALE } from '@/words/stores/words-settings';
import { sheetNodes } from '../hooks/sheet-values';
import { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { embeddedFontCss } from '@features/node-canvas/export/fonts';
import {
  blurSheetFocus,
  findFontFaces,
  measureScene,
  NotMeasuredError,
  sheetAnimationsSettled,
} from '@features/node-canvas/export/measure-scene';
import { rasterizeSvg } from '@features/node-canvas/export/rasterize';
import { renderSvg } from '@features/node-canvas/export/render-svg';
import { saveExportFile, SaveExportStatus } from '@features/node-canvas/export/save-export';
import { exportBounds } from '@features/node-canvas/export/watermark';

/** The error an export started before every node is measured fails with */
export function notMeasuredError(): Error {
  return new Error(i18n.t('tools.words.calculator.exportNotMeasured'));
}

/** The shown sheet's scene; a node not measured yet fails with Words' message */
function measureSheet(engine: NodeCanvasEngine, nodeIds: readonly string[]) {
  try {
    return measureScene(engine, nodeIds);
  } catch (error) {
    if (error instanceof NotMeasuredError) throw notMeasuredError();
    throw error;
  }
}

/** How long an export waits for the nodes' first measurement after a load */
const MEASURE_TIMEOUT = 500;

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

/**
 * Step 1: no focus, hover or connection in the file, and every node measured. Waits two frames
 * (React re-renders the cleared state) and for the transitions that starts (a hovered dot
 * shrinking back), then for the layouts, each at most `MEASURE_TIMEOUT` ms.
 */
async function prepare(engine: NodeCanvasEngine, nodeIds: readonly string[]): Promise<void> {
  blurSheetFocus(engine);
  const store = useCalculatorStore.getState();
  store.setHoveredPointId(null);
  store.setConnectionState(null);

  await nextFrame();
  await nextFrame();
  await sheetAnimationsSettled(engine, MEASURE_TIMEOUT);

  const deadline = performance.now() + MEASURE_TIMEOUT;
  while (!nodeIds.every(id => engine.getNodeLayout(id))) {
    if (performance.now() > deadline) throw notMeasuredError();
    await nextFrame();
  }
}

export interface ExportSheetOptions {
  format: 'svg' | 'png';
  /** PNG only, default 2 */
  scale?: number;
}

export interface SheetExport {
  blob: Blob;
  /** PNG only: the scale used, below the requested one when that exceeded the size limits */
  scale: number | null;
}

/** Export the shown calculator sheet, measured from its DOM */
export async function exportCalculatorSheet(
  engine: NodeCanvasEngine,
  options: ExportSheetOptions
): Promise<SheetExport> {
  const sheet = selectCalculatorSheet(
    useDocumentStore.getState(),
    useCalculatorStore.getState().sheetId
  );
  const nodeIds = sheetNodes(sheet).map(node => node.id);
  if (nodeIds.length === 0) {
    throw new Error('No nodes to export');
  }

  await prepare(engine, nodeIds);
  const scene = measureSheet(engine, nodeIds);
  const fonts = await embeddedFontCss(findFontFaces(scene));
  const svg = renderSvg(scene, { fonts });

  if (options.format === 'svg') {
    return { blob: new Blob([svg], { type: 'image/svg+xml' }), scale: null };
  }

  // The PNG canvas is the SVG's own size: the scene's bounds plus the watermark's band
  const { width, height } = exportBounds(scene);
  return rasterizeSvg(svg, width, height, options.scale ?? DEFAULT_PNG_SCALE);
}

const FILE_FILTERS: Record<ExportSheetOptions['format'], FileFilter> = {
  svg: {
    get name() {
      return i18n.t('tools.words.calculator.svgFileType');
    },
    extensions: ['.svg'],
    mimeType: 'image/svg+xml',
    defaultExt: '.svg',
  },
  png: {
    get name() {
      return i18n.t('tools.words.calculator.pngFileType');
    },
    extensions: ['.png'],
    mimeType: 'image/png',
    defaultExt: '.png',
  },
};

export interface SavedSheetExport {
  status: SaveExportStatus;
  /** PNG only, once built: the scale used (see `SheetExport.scale`) */
  scale: number | null;
}

/**
 * Let the user choose the file, named after the sheet, through the host's save dialog, then
 * export the shown calculator sheet into it (`saveExportFile`)
 */
export async function saveCalculatorSheetExport(
  engine: NodeCanvasEngine,
  format: 'svg' | 'png',
  scale = DEFAULT_PNG_SCALE
): Promise<SavedSheetExport> {
  const { sheetId } = useCalculatorStore.getState();
  const sheetName = useDocumentStore.getState().sheets[sheetId]?.displayName ?? 'calculator';
  const fileName = `${sheetName.replace(/[\\/:*?"<>|]+/g, '_')}.${format}`;

  let usedScale: number | null = null;
  const build = async () => {
    const result = await exportCalculatorSheet(engine, { format, scale });
    usedScale = result.scale;
    return result.blob;
  };
  const status = await saveExportFile(build, fileName, FILE_FILTERS[format]);
  return { status, scale: usedScale };
}
