/**
 * A node sheet's export, for every tool: prepare the shown sheet, measure it into a scene, render
 * the scene as SVG, rasterise that for a PNG, sign the file, and save it. The tool says what its
 * sheet is. See docs/en/architecture/sheets/calculator/EXPORT.md#architecture.
 */
import { i18n } from '@i18n';
import type { Tool } from '@shared/domain/tools';
import { exportSignature } from '@shared/utils/export-signature';
import type { FileFilter } from '@utils/filesystem';
import { nextFrame } from '@utils/next-frame';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { embeddedFontCss, type FontFaceSource } from './fonts';
import {
  blurSheetFocus,
  findFontFaces,
  measureScene,
  NotMeasuredError,
  sheetAnimationsSettled,
} from './measure-scene';
import { signPng } from './metadata';
import { DEFAULT_PNG_SCALE } from './png-scales';
import { rasterizeSvg, type RasterizedPng } from './rasterize';
import { renderSvg } from './render-svg';
import { saveExportFile, type ExportFiles, type SaveExportStatus } from './save-export';
import type { ExportScene } from './scene';
import { exportBounds } from './watermark';

export type ExportFormat = 'svg' | 'png';

/** The shown sheet, as its tool gives it */
export interface ExportedSheet {
  tool: Tool;
  engine: NodeCanvasEngine;
  nodeIds: readonly string[];
  /** `nodeIds` are some of its nodes: of the wires, only those between them */
  part?: true;
  /** Takes what the pointer does out of the sheet: a hovered port, a wire being drawn */
  clearPointer: () => void;
}

/** How long an export waits for the nodes' first measurement after a load */
const MEASURE_TIMEOUT = 500;

/** A visible page that is at work gives its frame late, and one that nobody sees gives none */
const LATE_FRAMES = 5;

/** Whether the page draws a frame */
async function drawsFrame(): Promise<boolean> {
  const tries = document.visibilityState === 'visible' ? LATE_FRAMES : 1;
  for (let i = 0; i < tries; i++) if (await nextFrame()) return true;
  return false;
}

/**
 * No focus, hover or connection in the file, and every node measured. Waits two frames (React
 * re-renders the cleared state) and for the transitions that starts (a hovered dot shrinking
 * back), then for the layouts, each at most `MEASURE_TIMEOUT` ms.
 */
async function prepare({ engine, nodeIds, clearPointer }: ExportedSheet): Promise<void> {
  blurSheetFocus(engine);
  clearPointer();

  const draws = (await drawsFrame()) && (await drawsFrame());
  if (draws) await sheetAnimationsSettled(engine, MEASURE_TIMEOUT);
  else engine.measureAll();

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
  /** In px: the PNG's, or the SVG's own */
  width: number;
  height: number;
}

/** A PNG made to fit: at most `scale`, with a longest side and a size in bytes */
export interface PngFit {
  scale: number;
  side: number;
  bytes: number;
}

/** A PNG over its bytes is drawn again smaller, this many times at the most */
const FIT_TRIES = 6;

/** The PNG at the largest scale that keeps it in `fit`: how much it takes is known once it's drawn */
async function fittedPng(
  draw: (scale: number) => Promise<RasterizedPng>,
  width: number,
  height: number,
  fit: PngFit
): Promise<RasterizedPng> {
  const twoDecimals = (scale: number) => Math.max(0.01, Math.floor(scale * 100) / 100);
  let scale = twoDecimals(Math.min(fit.scale, fit.side / Math.max(width, height)));
  for (let tries = 1; ; tries++) {
    const png = await draw(scale);
    if (png.blob.size <= fit.bytes || tries === FIT_TRIES) return png;
    scale = twoDecimals(png.scale * Math.sqrt(fit.bytes / png.blob.size) * 0.95);
  }
}

/** All that an export reads from the page: the sheet may change or go once it's there */
export interface MeasuredSheet {
  tool: Tool;
  scene: ExportScene;
  fonts: FontFaceSource[];
}

/** Reads the shown sheet from its DOM */
export async function measureSheet(sheet: ExportedSheet): Promise<MeasuredSheet> {
  const { tool, engine, nodeIds, part } = sheet;
  if (nodeIds.length === 0) throw new Error('No nodes to export');
  try {
    await prepare(sheet);
    const scene = measureScene(engine, nodeIds, part);
    return { tool, scene, fonts: findFontFaces(scene) };
  } catch (error) {
    if (error instanceof NotMeasuredError) throw new Error(i18n.t('ui.sheetExport.notMeasured'));
    throw error;
  }
}

export async function drawSheet(
  { tool, scene, fonts: faces }: MeasuredSheet,
  format: ExportFormat,
  scale: number | PngFit = DEFAULT_PNG_SCALE
): Promise<SheetExport> {
  const fonts = await embeddedFontCss(faces);
  const signature = exportSignature(tool);
  const svg = renderSvg(scene, { fonts, signature });

  // The SVG's own size: the scene's bounds plus the watermark's band
  const { width, height } = exportBounds(scene);
  if (format === 'svg') {
    return {
      ...{ blob: new Blob([svg], { type: 'image/svg+xml' }), scale: null },
      ...{ width: Math.round(width), height: Math.round(height) },
    };
  }

  const draw = async (at: number) => {
    const png = await rasterizeSvg(svg, width, height, at, scene.background.color);
    return { blob: await signPng(png.blob, signature), scale: png.scale };
  };
  const png =
    typeof scale === 'number' ? await draw(scale) : await fittedPng(draw, width, height, scale);
  return {
    ...png,
    width: Math.round(width * png.scale),
    height: Math.round(height * png.scale),
  };
}

export const exportSheet = async (
  sheet: ExportedSheet,
  format: ExportFormat,
  scale?: number | PngFit
): Promise<SheetExport> => drawSheet(await measureSheet(sheet), format, scale);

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
