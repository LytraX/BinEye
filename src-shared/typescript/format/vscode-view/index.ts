/**
 * The VS Code view state, format 1 (`bineye.vscode.view`): what a BinEye editor in VS Code keeps
 * in its webview state. View state only (the active sheet and the number sheets' focus, scroll
 * and flags); the document always comes from the text document.
 * Spec: docs/en/architecture/formats/VSCODE_VIEW.md.
 */
import { nullable, object, record, string } from 'zod/mini';
import { SessionV2, SessionViewV2, SheetViewV2Schema } from '../session/schema';

/** The property of VS Code's `getState()` object */
export const VSCODE_VIEW_KEY = 'bineye.vscode.view';

/** The value's `format` field */
export const VSCODE_VIEW_FORMAT = 'bineye.vscode.view';

export const VSCODE_VIEW_V1_VERSION = 1;

const VscodeViewV1Schema = object({
  activeSheetId: nullable(string()),
  /** Number sheets only, as in session v2 */
  sheets: record(string(), SheetViewV2Schema),
});

export type VscodeViewV1 = Pick<SessionViewV2, 'activeSheetId' | 'sheets'>;

export interface VscodeViewV1Json {
  format: typeof VSCODE_VIEW_FORMAT;
  version: typeof VSCODE_VIEW_V1_VERSION;
  view: VscodeViewV1;
}

export type VscodeViewReadError =
  | { code: 'invalidJson' }
  /** Not a VS Code view value, or `view` doesn't match the format */
  | { code: 'invalidStructure' }
  | { code: 'newerVersion'; version: number };

export type ParseVscodeViewResult =
  | { success: true; view: VscodeViewV1 }
  | { success: false; error: VscodeViewReadError };

/** Read a stored VS Code view value */
export function parseVscodeView(raw: string): ParseVscodeViewResult {
  const fail = (error: VscodeViewReadError): ParseVscodeViewResult => ({ success: false, error });
  let json: unknown;

  try {
    json = JSON.parse(raw);
  } catch {
    return fail({ code: 'invalidJson' });
  }

  if (typeof json !== 'object' || json === null) {
    return fail({ code: 'invalidStructure' });
  }

  const { format, version, view } = json as { format?: unknown; version?: unknown; view?: unknown };

  if (format !== VSCODE_VIEW_FORMAT || typeof version !== 'number' || !Number.isInteger(version)) {
    return fail({ code: 'invalidStructure' });
  }

  if (version > VSCODE_VIEW_V1_VERSION) {
    return fail({ code: 'newerVersion', version });
  }

  const parsed = VscodeViewV1Schema.safeParse(view);

  if (version !== VSCODE_VIEW_V1_VERSION || !parsed.success) {
    return fail({ code: 'invalidStructure' });
  }

  return { success: true, view: parsed.data };
}

/** The stored text: plain `JSON.stringify`, no indentation */
export function serializeVscodeView(view: VscodeViewV1): string {
  const json: VscodeViewV1Json = {
    format: VSCODE_VIEW_FORMAT,
    version: VSCODE_VIEW_V1_VERSION,
    view: {
      activeSheetId: view.activeSheetId,
      sheets: Object.fromEntries(
        Object.entries(view.sheets).map(([id, sheet]) => [
          id,
          {
            focusedBlock: sheet.focusedBlock ? { ...sheet.focusedBlock } : null,
            scroll: { blocks: { ...sheet.scroll.blocks }, vertical: sheet.scroll.vertical },
            flags: [...sheet.flags],
          },
        ])
      ),
    },
  };
  return JSON.stringify(json);
}

/** The view part of a session (session v2, or a legacy session read into one) */
export function vscodeViewFromSession({ view }: SessionV2): VscodeViewV1 {
  return { activeSheetId: view.activeSheetId, sheets: view.sheets };
}
