/**
 * Reading session v2 values.
 */
import { DocumentReadError, parseDocument } from '../words';
import {
  normalizeView,
  SessionV2,
  SessionViewV2Schema,
  SESSION_FORMAT,
  SESSION_V2_VERSION,
} from './schema';

export const CURRENT_SESSION_VERSION = SESSION_V2_VERSION;

export type SessionReadError =
  /** The value isn't JSON */
  | { code: 'invalidJson' }
  /** Not a session v2 value: wrong `format` or `version`, or `view` doesn't match the format */
  | { code: 'invalidStructure' }
  /** Written by a newer BinEye: the session's (or its document's) version is above what we read */
  | { code: 'newerVersion'; version: number }
  /** The document inside can't be read */
  | { code: 'invalidDocument'; error: DocumentReadError };

export type ParseSessionResult =
  | { success: true; session: SessionV2 }
  | { success: false; error: SessionReadError };

/**
 * The version of a parsed session value, or null when it isn't one (`format` isn't
 * "bineye.session", or `version` isn't an integer > 0).
 */
export function detectSessionVersion(json: unknown): number | null {
  if (typeof json !== 'object' || json === null) return null;
  const { format, version } = json as { format?: unknown; version?: unknown };
  if (format !== SESSION_FORMAT || typeof version !== 'number') return null;
  return Number.isInteger(version) && version > 0 ? version : null;
}

/** Read a session value: the stored text, or an already parsed JSON value */
export function parseSession(input: unknown): ParseSessionResult {
  const fail = (error: SessionReadError): ParseSessionResult => ({ success: false, error });
  let json: unknown = input;

  if (typeof input === 'string') {
    try {
      json = JSON.parse(input);
    } catch {
      return fail({ code: 'invalidJson' });
    }
  }

  const version = detectSessionVersion(json);

  if (version === null) {
    return fail({ code: 'invalidStructure' });
  }

  if (version > CURRENT_SESSION_VERSION) {
    return fail({ code: 'newerVersion', version });
  }

  // There is no plain-JSON session below v2 (the legacy session is read by ./legacy)
  if (version !== SESSION_V2_VERSION) {
    return fail({ code: 'invalidStructure' });
  }

  const { document, view } = json as { document?: unknown; view?: unknown };
  const parsedDocument = parseDocument(document);

  if (!parsedDocument.success) {
    const { error } = parsedDocument;
    return fail(error.code === 'newerVersion' ? error : { code: 'invalidDocument', error });
  }

  const parsedView = SessionViewV2Schema.safeParse(view);

  if (!parsedView.success) {
    return fail({ code: 'invalidStructure' });
  }

  return {
    success: true,
    session: {
      document: parsedDocument.document,
      view: normalizeView(parsedView.data, parsedDocument.document),
    },
  };
}
