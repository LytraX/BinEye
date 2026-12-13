/** The calculator sheet's export: what the shared one (`node-canvas/export`) asks of Words */
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import {
  exportSheet,
  saveSheetExport,
  type ExportedSheet,
  type ExportFormat,
  type SavedSheetExport,
  type SheetExport,
} from '@features/node-canvas/export/export-sheet';
import { sheetNodes } from '../hooks/sheet-values';

/** The shown calculator sheet, with its name */
function shownSheet(engine: NodeCanvasEngine): ExportedSheet & { name: string } {
  const { sheetId } = useCalculatorStore.getState();
  const document = useDocumentStore.getState();
  return {
    tool: 'words',
    engine,
    nodeIds: sheetNodes(selectCalculatorSheet(document, sheetId)).map(node => node.id),
    name: document.sheets[sheetId]?.displayName ?? 'calculator',
    clearPointer() {
      const store = useCalculatorStore.getState();
      store.setHoveredPointId(null);
      store.setConnectionState(null);
    },
  };
}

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
