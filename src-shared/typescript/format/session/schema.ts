/**
 * Session format v2 (`bineye.session`): the document (document format v2) plus view state.
 * Spec: docs/en/architecture/formats/SESSION_V2.md.
 */
import {
  array,
  boolean,
  int,
  nullable,
  number,
  object,
  optional,
  record,
  string,
  enum as zEnum,
  infer as zInfer,
} from 'zod/mini';
import type { DocumentV2 } from '../words';

/** The storage key: a localStorage key, or a property of VS Code's `getState()` object */
export const SESSION_KEY = 'bineye.session';

/** The value's `format` field */
export const SESSION_FORMAT = 'bineye.session';

export const SESSION_V2_VERSION = 2;

const FocusedBlockSchema = object({
  type: zEnum(['integer', 'float', 'color32']),
  bits: int(),
  index: int(),
});

const ScrollSchema = object({
  /** "<blockType>:<bits>" → horizontal scroll in px, or null */
  blocks: record(string(), nullable(number())),
  vertical: nullable(number()),
});

export const SheetViewV2Schema = object({
  focusedBlock: nullable(FocusedBlockSchema),
  scroll: ScrollSchema,
  flags: array(string()),
});

export const FileV2Schema = object({
  name: string(),
  path: optional(string()),
  /** What the file was when the document was read from it or last saved (file-mark.ts) */
  mark: optional(string()),
});

export const SessionViewV2Schema = object({
  activeSheetId: nullable(string()),
  file: nullable(FileV2Schema),
  isUnsaved: boolean(),
  /** The document has no file yet: New made it, or it came from an example. Absent: false */
  isNew: optional(boolean()),
  /** Number sheets only; calculator zoom/pan are part of the document */
  sheets: record(string(), SheetViewV2Schema),
});

export type FocusedBlockV2 = zInfer<typeof FocusedBlockSchema>;
export type SheetViewV2 = zInfer<typeof SheetViewV2Schema>;
export type SessionViewV2 = zInfer<typeof SessionViewV2Schema>;

export interface SessionV2 {
  document: DocumentV2;
  view: SessionViewV2;
}

/** The stored JSON (`document` is document v2 JSON, as `toDocumentJson` writes it) */
export interface SessionV2Json {
  format: typeof SESSION_FORMAT;
  version: typeof SESSION_V2_VERSION;
  document: unknown;
  view: SessionViewV2;
}

/** The view state of a number sheet that has no entry */
export function defaultSheetView(): SheetViewV2 {
  return { focusedBlock: null, scroll: { blocks: {}, vertical: null }, flags: [] };
}

/**
 * The view rules on read: entries for sheets that aren't number sheets of the document are
 * dropped, and an active sheet that isn't in the document becomes the first sheet (or null).
 */
export function normalizeView(view: SessionViewV2, document: DocumentV2): SessionViewV2 {
  const numberSheets = new Set(document.sheets.filter(s => s.type === 'number').map(s => s.id));
  const ids = document.sheets.map(s => s.id);
  const activeSheetId =
    view.activeSheetId !== null && ids.includes(view.activeSheetId)
      ? view.activeSheetId
      : (ids[0] ?? null);

  return {
    ...view,
    activeSheetId,
    sheets: Object.fromEntries(Object.entries(view.sheets).filter(([id]) => numberSheets.has(id))),
  };
}
