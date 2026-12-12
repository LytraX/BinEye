/**
 * The session codec: session v2 in and out, and the frozen legacy (`bits-sheets-storage`) reader.
 * Spec: docs/en/architecture/formats/SESSION_V2.md.
 */
export { CURRENT_SESSION_VERSION, detectSessionVersion, parseSession } from './parse';
export type { ParseSessionResult, SessionReadError } from './parse';
export { serializeSession, toSessionJson } from './serialize';
export {
  defaultSheetView,
  normalizeView,
  SESSION_FORMAT,
  SESSION_KEY,
  SESSION_V2_VERSION,
} from './schema';
export type {
  FocusedBlockV2,
  SessionV2,
  SessionV2Json,
  SessionViewV2,
  SheetViewV2,
} from './schema';
export {
  LEGACY_SESSION_KEY,
  legacySessionToV2,
  parseLegacySession,
  readLegacySession,
} from './legacy';
export type { LegacySession, LegacySessionReadError, ParseLegacySessionResult } from './legacy';
