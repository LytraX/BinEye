/**
 * Reading documents of every supported version into v2 domain data.
 */
import type { $ZodIssue } from 'zod/v4/core';
import { DocumentV1Schema, DOCUMENT_V1_VERSION } from '../__frozen__/document-v1';
import { upgradeV1ToV2 } from './upgrade-v1';
import { INVALID_VALUE_ISSUE } from '../common/int-schema';
import { withoutPrototypes } from '../common/own-fields';
import { DocumentV2, DocumentV2Schema, DOCUMENT_V2_VERSION } from './schema';

export const CURRENT_DOCUMENT_VERSION = DOCUMENT_V2_VERSION;

export type DocumentReadError =
  /** The text isn't JSON */
  | { code: 'invalidJson' }
  /** Not a BinEye Words document: `tool` isn't "words", or `version` isn't an integer > 0 */
  | { code: 'invalidStructure' }
  /** Written by a newer BinEye: `version` is above CURRENT_DOCUMENT_VERSION */
  | { code: 'newerVersion'; version: number }
  /** A sheet's or node's integer can't be read */
  | {
      code: 'invalidValue';
      sheet: { id: string; displayName: string };
      /** The node id, for a calculator node's value */
      node?: string;
    }
  /** The sheets don't match the document format of their version */
  | { code: 'notToolDocument' };

export type ParseDocumentResult =
  | {
      success: true;
      document: DocumentV2;
      /** The version the input was written in (1 is upgraded) */
      sourceVersion: number;
    }
  | { success: false; error: DocumentReadError };

/**
 * The format version of a parsed document, or null when the value isn't a Words document
 * (`tool` isn't "words", or `version` isn't an integer > 0).
 */
export function detectDocumentVersion(json: unknown): number | null {
  if (typeof json !== 'object' || json === null) return null;
  const { tool, version } = json as { tool?: unknown; version?: unknown };
  if (tool !== 'words' || typeof version !== 'number') return null;
  return Number.isInteger(version) && version > 0 ? version : null;
}

function isInvalidValueIssue(issue: $ZodIssue): boolean {
  return issue.code === 'custom' && issue.params?.[INVALID_VALUE_ISSUE] === true;
}

/** The full path of the first invalid value issue, looking inside union branches too */
function findInvalidValuePath(
  issues: readonly $ZodIssue[],
  prefix: PropertyKey[] = []
): PropertyKey[] | null {
  for (const issue of issues) {
    const path = [...prefix, ...issue.path];
    if (isInvalidValueIssue(issue)) return path;
    if (issue.code === 'invalid_union') {
      for (const branch of issue.errors) {
        const found = findInvalidValuePath(branch, path);
        if (found) return found;
      }
    }
  }
  return null;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function readError(issues: readonly $ZodIssue[], input: unknown): DocumentReadError {
  const path = findInvalidValuePath(issues);
  // ['sheets', i, 'int'] or ['sheets', i, 'nodes', j, 'int']
  if (path && path[0] === 'sheets' && typeof path[1] === 'number') {
    const sheet = (input as { sheets: Record<string, unknown>[] }).sheets[path[1]];
    const error: DocumentReadError = {
      code: 'invalidValue',
      sheet: {
        id: stringOr(sheet.id, ''),
        displayName: stringOr(sheet.displayName, stringOr(sheet.id, '')),
      },
    };
    if (path[2] === 'nodes' && typeof path[3] === 'number') {
      const node = (sheet.nodes as Record<string, unknown>[])[path[3]];
      error.node = stringOr(node.id, '');
    }
    return error;
  }
  return { code: 'notToolDocument' };
}

/**
 * Read a document: file text, or an already parsed JSON value (VS Code). v1 documents are upgraded
 * to v2 in memory (D4); versions above CURRENT_DOCUMENT_VERSION are refused.
 */
export function parseDocument(input: unknown): ParseDocumentResult {
  const fail = (error: DocumentReadError): ParseDocumentResult => ({ success: false, error });
  let json: unknown = input;

  if (typeof input === 'string') {
    try {
      json = JSON.parse(input);
    } catch {
      return fail({ code: 'invalidJson' });
    }
  }

  json = withoutPrototypes(json);
  const version = detectDocumentVersion(json);

  if (version === null) {
    return fail({ code: 'invalidStructure' });
  }

  if (version > CURRENT_DOCUMENT_VERSION) {
    return fail({ code: 'newerVersion', version });
  }

  let v2: unknown = json;

  if (version === DOCUMENT_V1_VERSION) {
    const v1 = DocumentV1Schema.safeParse(json);
    if (!v1.success) {
      return fail({ code: 'notToolDocument' });
    }
    v2 = upgradeV1ToV2(v1.data);
  }

  const result = DocumentV2Schema.safeParse(v2);

  if (!result.success) {
    return fail(readError(result.error.issues, v2));
  }

  return { success: true, document: result.data, sourceVersion: version };
}
