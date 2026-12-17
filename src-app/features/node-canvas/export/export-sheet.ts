/**
 * A node sheet's export, for every tool: prepare the shown sheet, measure it into a scene, render
 * the scene as SVG, rasterise that for a PNG, sign the file, and save it. The tool says what its
 * sheet is. See docs/en/architecture/sheets/calculator/EXPORT.md#architecture.
 */
import { i18n } from '@i18n';
import type { Tool } from '@shared/domain/tools';
import { exportSignature } from '@shared/utils/export-signature';
import type { FileFilter } from '@utils/filesystem';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { embeddedFontCss } from './fonts';
import {
  blurSheetFocus,
  findFontFaces,
  measureScene,
  NotMeasuredError,
  sheetAnimationsSettled,
} from './measure-scene';
import { signPng } from './metadata';
import { DEFAULT_PNG_SCALE } from './png-scales';
import { rasterizeSvg } from './rasterize';
import { renderSvg } from './render-svg';
import { saveExportFile, type ExportFiles, type SaveExportStatus } from './save-export';
import { exportBounds } from './watermark';

export type ExportFormat = 'svg' | 'png';

/** The shown sheet, as its tool gives it */
export interface ExportedSheet {
  tool: Tool;
  engine: NodeCanvasEngine;
  nodeIds: readonly string[];
  /** Takes what the pointer does out of the sheet: a hovered port, a wire being drawn */
  clearPointer: () => void;
}

/** How long an export waits for the nodes' first measurement after a load */
const MEASURE_TIMEOUT = 500;

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

/**
 * No focus, hover or connection in the file, and every node measured. Waits two frames (React
 * re-renders the cleared state) and for the transitions that starts (a hovered dot shrinking
 * back), then for the layouts, each at most `MEASURE_TIMEOUT` ms.
 */
async function prepare({ engine, nodeIds, clearPointer }: ExportedSheet): Promise<void> {
  blurSheetFocus(engine);
  clearPointer();

  await nextFrame();
  await nextFrame();
  await sheetAnimationsSettled(engine, MEASURE_TIMEOUT);

  const deadline = performance.now() + MEASURE_TIMEOUT;
  while (!nodeIds.every(id => engine.getNodeLayout(id))) {
    if (performance.now() > deadline) throw new NotMeasuredError();
    await nextFrame();
  }
}

export interface SheetExport {
  blob: Blob;
  /** PNG only: the scale used, below the requested one when that exceeded the size limits */
  scale: number | null;
}

async function build(
  sheet: ExportedSheet,
  format: ExportFormat,
  scale: number
): Promise<SheetExport> {
  const { tool, engine, nodeIds } = sheet;
  if (nodeIds.length === 0) throw new Error('No nodes to export');

  await prepare(sheet);
  const scene = measureScene(engine, nodeIds);
  const fonts = await embeddedFontCss(findFontFaces(scene));
  const signature = exportSignature(tool);
  const svg = renderSvg(scene, { fonts, signature });

  if (format === 'svg') {
    return { blob: new Blob([svg], { type: 'image/svg+xml' }), scale: null };
  }

  // The PNG canvas is the SVG's own size: the scene's bounds plus the watermark's band
  const { width, height } = exportBounds(scene);
  const png = await rasterizeSvg(svg, width, height, scale, scene.background.color);
  return { blob: await signPng(png.blob, signature), scale: png.scale };
}

/** Export the shown sheet, measured from its DOM */
export async function exportSheet(
  sheet: ExportedSheet,
  format: ExportFormat,
  scale = DEFAULT_PNG_SCALE
): Promise<SheetExport> {
  try {
    return await build(sheet, format, scale);
  } catch (error) {
    if (error instanceof NotMeasuredError) throw new Error(i18n.t('ui.sheetExport.notMeasured'));
    throw error;
  }
}

/** A sheet's file name: its own, without the characters a file's can't have */
export function exportFileName(name: string, format: ExportFormat): string {
  return `${name.replace(/[\\/:*?"<>|]+/g, '_')}.${format}`;
}

const fileFilter = (format: ExportFormat): FileFilter =>
  format === 'svg'
    ? {
        name: i18n.t('ui.sheetExport.svgFileType'),
        extensions: ['.svg'],
        mimeType: 'image/svg+xml',
        defaultExt: '.svg',
      }
    : {
        name: i18n.t('ui.sheetExport.pngFileType'),
        extensions: ['.png'],
        mimeType: 'image/png',
        defaultExt: '.png',
      };

export interface SavedSheetExport {
  status: SaveExportStatus;
  /** PNG only, once built: the scale used (see `SheetExport.scale`) */
  scale: number | null;
}

/**
 * Let the user choose the file, named after the sheet, through the host's save dialog, then export
 * the shown sheet into it (`saveExportFile`)
 */
export async function saveSheetExport(
  sheet: ExportedSheet & { name: string },
  format: ExportFormat,
  scale = DEFAULT_PNG_SCALE,
  files?: ExportFiles
): Promise<SavedSheetExport> {
  let usedScale: number | null = null;
  const status = await saveExportFile(
    async () => {
      const result = await exportSheet(sheet, format, scale);
      usedScale = result.scale;
      return result.blob;
    },
    exportFileName(sheet.name, format),
    fileFilter(format),
    files
  );
  return { status, scale: usedScale };
}
