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
