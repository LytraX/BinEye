/**
 * Why the session's file didn't reopen at start, in a word (the desktop). The
 * host's open says it with the OS's error: Windows' code in parentheses ("CreateFile failed (2)"),
 * POSIX's strerror text ("open: No such file or directory").
 */
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { ReopenFailure } from '@/bitsmixer/stores/doc-store';
import { VscodeHostError } from './vscode-host';

/** The session's file opened, but it holds another document (Locate… picked the wrong one) */
export class OtherDocument extends Error {
  constructor(readonly path: string) {
    super(`another document: ${path}`);
  }
}

/**
 * The unsaved changes kept of a document can't be read: not now, or not by this BinEye (`isNewer`).
 * They may be the only copy, so nothing takes their place without a question
 */
export class KeptUnread extends Error {
  constructor(
    readonly reason: unknown,
    readonly isNewer = false
  ) {
    super('the unsaved changes kept were not read');
    this.name = 'KeptUnread';
  }
}

/**
 * Another BinEye window or tab has the file open for writing: Windows' sharing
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

const DOCUMENT_FILE = Symbol('the user’s document file');

/**
 * Marks an error of an open of the user's own document file (the host's `open` and `base`), not of
 * a working copy: the words for a refusal tell the two apart. The same error, returned
 */
export function markDocumentFile<E>(error: E): E {
  if (typeof error === 'object' && error !== null) {
    try {
      Object.defineProperty(error, DOCUMENT_FILE, { value: true });
    } catch {
      // A frozen error: its words are the working copy's
    }
  }
  return error;
}

/** Which file a refused open was */
export type InUseFile = 'document' | 'work';

export function refusedFile(error: unknown): InUseFile {
  return typeof error === 'object' && error !== null && DOCUMENT_FILE in error
    ? 'document'
    : 'work';
}

/**
 * The words for a document open in another BinEye, or in another program. Only Windows' sharing
 * violation of the user's own document file can be another program's: an antivirus scan, a backup
 * tool or an editor may hold it there. POSIX's refusal comes only from BinEye's own flock, and the
 * working copies live in BinEye's app data, so those stay BinEye's. `failed` the words of an open
 * (`failed.inUse…`), `last` the start's (`lastInUse…`)
 */
export function inUseKey(
  error: unknown,
  file: InUseFile,
  host: 'desktop' | 'web',
  kind: 'failed' | 'last'
): string {
  const key =
    kind === 'failed'
      ? 'tools.bitsmixer.document.failed.inUse'
      : 'tools.bitsmixer.document.lastInUse';
  if (host === 'web') return `${key}Tab`;
  const text = error instanceof Error ? error.message : String(error);
  return file === 'document' && /\((32|33)\)/.test(text) ? `${key}Other` : key;
}

export function reopenReason(
  error: unknown,
  otherText: (error: unknown) => string
): Pick<ReopenFailure, 'reason' | 'detail'> {
  if (error instanceof OtherDocument) return { reason: 'otherDocument', detail: error.path };
  if (error instanceof KeptUnread)
    return { reason: error.isNewer ? 'keptNewer' : 'keptUnread', detail: otherText(error) };
  const text = error instanceof Error ? error.message : String(error);
  if (error instanceof VscodeHostError) {
    const { code } = error;
    if (code === 'protocol') return { reason: code, detail: text };
    if (code === 'missing' || code === 'locked' || code === 'denied' || code === 'notOnDisk')
      return { reason: code, detail: text };
  }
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
