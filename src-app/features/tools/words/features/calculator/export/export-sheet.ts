/** The calculator sheet's export: what the shared one (`node-canvas/export`) asks of Words */
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import {
  exportSheet,
  saveSheetExport,
  type ExportFormat,
  type SavedSheetExport,
  type SheetExport,
} from '@features/node-canvas/export/export-sheet';
import { shownSheet } from './shown-sheet';

export interface ExportSheetOptions {
  format: ExportFormat;
  /** PNG only, default 2 */
  scale?: number;
}

/** Export the shown calculator sheet, measured from its DOM */
export function exportCalculatorSheet(
  engine: NodeCanvasEngine,
  { format, scale }: ExportSheetOptions
): Promise<SheetExport> {
  return exportSheet(shownSheet(engine), format, scale);
}

/** Export the shown calculator sheet into a file the user chooses, named after the sheet */
export function saveCalculatorSheetExport(
  engine: NodeCanvasEngine,
  format: ExportFormat,
  scale?: number
): Promise<SavedSheetExport> {
  return saveSheetExport(shownSheet(engine), format, scale);
}
