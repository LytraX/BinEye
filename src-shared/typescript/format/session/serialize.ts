/**
 * Writing session v2 values. Only the current version is written.
 */
import { toDocumentJson } from '../words';
import {
  SessionV2,
  SessionV2Json,
  SESSION_FORMAT,
  SESSION_V2_VERSION,
  SheetViewV2,
} from './schema';

function sheetViewToJson(view: SheetViewV2): SheetViewV2 {
  return {
    focusedBlock: view.focusedBlock ? { ...view.focusedBlock } : null,
    scroll: { blocks: { ...view.scroll.blocks }, vertical: view.scroll.vertical },
    flags: [...view.flags],
  };
}

/** The session as JSON data */
export function toSessionJson(session: SessionV2): SessionV2Json {
  const { view } = session;
  return {
    format: SESSION_FORMAT,
    version: SESSION_V2_VERSION,
    document: toDocumentJson(session.document),
    view: {
      activeSheetId: view.activeSheetId,
      file: view.file
        ? {
            name: view.file.name,
            ...(view.file.path !== undefined ? { path: view.file.path } : {}),
            ...(view.file.mark ? { mark: view.file.mark } : {}),
          }
        : null,
      isUnsaved: view.isUnsaved,
      ...(view.isNew ? { isNew: true } : {}),
      sheets: Object.fromEntries(
        Object.entries(view.sheets).map(([id, sheet]) => [id, sheetViewToJson(sheet)])
      ),
    },
  };
}

/** The stored text: plain `JSON.stringify`, no indentation */
export function serializeSession(session: SessionV2): string {
  return JSON.stringify(toSessionJson(session));
}
