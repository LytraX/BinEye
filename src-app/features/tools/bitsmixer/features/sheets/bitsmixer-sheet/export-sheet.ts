/**
 * The sheet's export: what the shared one (`node-canvas/export`) asks of BitsMixer. The sheet shown
 * is the tab's, or an open chain's own.
 */
import * as vs from '@/bitsmixer/features/document/vscode-host';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import {
  exportSheet,
  saveSheetExport,
  type ExportFormat,
  type SavedSheetExport,
  type SheetExport,
} from '@features/node-canvas/export/export-sheet';
import type { ExportFiles } from '@features/node-canvas/export/save-export';
import { isVSCode } from '@utils/system';
import { shownSheet } from './shown-sheet';

let served = 0;

/**
 * VS Code: BitsMixer's editor has its own protocol, so the file goes as its other saves do: the
 * extension's save dialog gives a token, and the extension pulls the bytes the page serves
 */
export const vscodeFiles: ExportFiles = {
  async pickSaveFile(suggestedName = 'sheet', filter) {
    const pick = await vs.request({
      op: 'pickSave',
      suggestedName,
      filter: filter && {
        name: filter.name,
        extensions: filter.extensions.map(ext => ext.replace(/^\./, '')),
      },
    });
    if (pick.cancelled) return 'cancelled';
    return { name: String(pick.name), token: String(pick.token) };
  },
  async writeSaveFile(target, content) {
    if (!target.token) return { success: false, error: 'invalid-arguments' };
    const src = `sheet-export-${++served}`;
    const file = new File([content], target.name);
    vs.serve(src, () => Promise.resolve(file));
    try {
      await vs.request({ op: 'writeFile', token: target.token, src, size: file.size });
      return { success: true, fileHandle: target };
    } finally {
      vs.unserve(src);
    }
  },
  // The dialog creates no file
  discardPickedFile: () => Promise.resolve(),
};

/** Export the sheet shown, measured from its DOM */
export function exportShownSheet(
  engine: NodeCanvasEngine,
  format: ExportFormat,
  scale?: number
): Promise<SheetExport> {
  return exportSheet(shownSheet(engine), format, scale);
}

/** Export the sheet shown into a file the user chooses, named after it */
export function saveShownSheet(
  engine: NodeCanvasEngine,
  format: ExportFormat,
  scale: number
): Promise<SavedSheetExport> {
  return saveSheetExport(shownSheet(engine), format, scale, isVSCode ? vscodeFiles : undefined);
}
