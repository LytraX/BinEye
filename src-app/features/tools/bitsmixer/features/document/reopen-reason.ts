/**
 * Why the session's file didn't reopen at start, in a word (task 112 fix 1; the desktop). The
 * host's open says it with the OS's error: Windows' code in parentheses ("CreateFile failed (2)"),
 * POSIX's strerror text ("open: No such file or directory").
 */
import { BmError } from '@shared/bitsmixer/client/errors';
import type { ReopenFailure } from '@/bitsmixer/stores/doc-store';

/** The session's file opened, but it holds another document (Locate… picked the wrong one) */
export class OtherDocument extends Error {
  constructor(readonly path: string) {
    super(`another document: ${path}`);
  }
}

/**
 * Another BinEye window or tab has the file open for writing (task 143 fix 1): Windows' sharing
 * violation ("CreateFile failed (32)", a lock violation 33), the POSIX host's flock ("Resource
 * busy"), or the web worker's sync access handle that another tab's engine holds
 * (NoModificationAllowedError). A document's working copy is the app's own file, so that's BinEye
 */
export function isInUse(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /\((32|33)\)|Resource busy|NoModificationAllowedError|Access Handles cannot be created/i.test(
    text
  );
}

export function reopenReason(
  error: unknown,
  otherText: (error: unknown) => string
): Pick<ReopenFailure, 'reason' | 'detail'> {
  if (error instanceof OtherDocument) return { reason: 'otherDocument', detail: error.path };
  const text = error instanceof Error ? error.message : String(error);
  // The host's "base" with no file in the note
  if (error instanceof BmError && error.reason === 'not-found') {
    return { reason: 'missing', detail: text };
  }
  if (/\((2|3)\)|No such file/i.test(text)) return { reason: 'missing', detail: text };
  if (/\((32|33)\)|Resource busy/i.test(text)) return { reason: 'locked', detail: text };
  if (/\(5\)|Permission denied|Operation not permitted/i.test(text)) {
    return { reason: 'denied', detail: text };
  }
  return { reason: 'other', detail: otherText(error) };
}
