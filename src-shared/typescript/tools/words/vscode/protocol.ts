/**
 * The messages between the BinEye webview (the app) and the VS Code extension
 * (docs/en/architecture/HOST.md#vs-code). Both sides import this file: the app through `@shared`,
 * the extension through its esbuild bundle. Plain TypeScript, no imports.
 *
 * - The webview starts with `ready { protocol, role }`. When `protocol` isn't the extension's
 *   `VSCODE_PROTOCOL_VERSION`, the extension shows an error, answers `protocolMismatch` and
 *   ignores that webview; the app shows an error too. Otherwise the extension answers
 *   `loadDocument` with the text document.
 * - `loadDocument { text, fileName, isUntitled, revision }`: the raw text of the document, which
 *   the app reads with the document codec as Open does. Sent after `ready` and on every change of
 *   the text document that this webview didn't make itself (undo, redo, revert, other editors,
 *   files changed on disk). `revision` numbers the loads the extension sent to this webview.
 * - `documentChanged { text, revision }`: the serialized document after an edit in the app,
 *   with the `revision` of the last `loadDocument` the app applied. The extension writes it only
 *   when that is still the last load it sent to the webview; otherwise the text changed underneath
 *   and the write is dropped (the newer load is on its way).
 *
 * Requests (export saving, two steps like `FileSystemAdapter.pickSaveFile`/`writeSaveFile`) carry
 * a `requestId` that the answer repeats:
 * - `pickSaveFile { requestId, suggestedName, filter }`: the extension shows its save dialog and
 *   answers `pickSaveFileResult` with `status: 'picked'` and a `token` for the chosen file (and its
 *   `name`), or `status: 'cancelled'`, or `status: 'failed'` with an error code. The webview never
 *   sees or sends a path: the token stands for the file the user chose, in that editor, once.
 * - `writeSaveFile { requestId, token, bytes }`: the extension writes `bytes` to the token's file
 *   and answers `writeSaveFileResult { success }` (with `error` when it failed).
 *
 * A request the extension can't read but whose `requestId` it can is answered as failed with
 * `invalid-arguments`. Messages of a type a side doesn't know are ignored.
 */

/** Bumped when a message changes shape or meaning. The webview and the extension must match. */
export const VSCODE_PROTOCOL_VERSION = 1;

/** What a webview is. Only the document editor exists; a side panel (`scratch`) may follow. */
export type VscodeWebviewRole = 'editor';

// webview → extension

export interface ReadyMessage {
  type: 'ready';
  protocol: number;
  role: VscodeWebviewRole;
}

export interface DocumentChangedMessage {
  type: 'documentChanged';
  /** The document's file text (`serializeDocument`) */
  text: string;
  /** The `revision` of the last `loadDocument` the app applied */
  revision: number;
}

/** A save dialog's file type: `{ name: 'PNG Image', extensions: ['png'] }` (no dots) */
export interface SaveFileFilter {
  name: string;
  extensions: string[];
}

export interface PickSaveFileMessage {
  type: 'pickSaveFile';
  requestId: string;
  /** The file name the dialog suggests, e.g. `Calculator A.png` */
  suggestedName: string;
  filter: SaveFileFilter;
}

export interface WriteSaveFileMessage {
  type: 'writeSaveFile';
  requestId: string;
  /** The `token` of a `pickSaveFileResult` of this webview, not used yet */
  token: string;
  /** The file's bytes (webview messages carry typed arrays as they are) */
  bytes: Uint8Array;
}

export type WebviewRequestMessage = PickSaveFileMessage | WriteSaveFileMessage;

export type WebviewToExtensionMessage =
  | ReadyMessage
  | DocumentChangedMessage
  | PickSaveFileMessage
  | WriteSaveFileMessage;

// extension → webview

export interface LoadDocumentMessage {
  type: 'loadDocument';
  /** The text document's content, as it is */
  text: string;
  /** The last segment of the document's path, e.g. `Example.words.bineye` or `Untitled-1.words.bineye` */
  fileName: string;
  isUntitled: boolean;
  revision: number;
  /** The document just opened as an example: its calculator is shown whole */
  example?: boolean;
}

/** The answer to a `ready` whose protocol isn't the extension's. Its shape never changes. */
export interface ProtocolMismatchMessage {
  type: 'protocolMismatch';
  /** The extension's protocol version */
  protocol: number;
}

/** The host error codes, as the desktop's file bindings use them */
export type SaveFileError = 'invalid-arguments' | 'file-write-failed';

export type PickSaveFileResultMessage = { type: 'pickSaveFileResult'; requestId: string } & (
  | {
      status: 'picked';
      /** Stands for the chosen file in `writeSaveFile` */
      token: string;
      /** The chosen file's name (the last segment of its path) */
      name: string;
    }
  | { status: 'cancelled' }
  | { status: 'failed'; error: SaveFileError }
);

export type WriteSaveFileResultMessage = { type: 'writeSaveFileResult'; requestId: string } & (
  | { success: true }
  | { success: false; error: SaveFileError }
);

export type ExtensionResponseMessage = PickSaveFileResultMessage | WriteSaveFileResultMessage;

export type ExtensionToWebviewMessage =
  | LoadDocumentMessage
  | ProtocolMismatchMessage
  | PickSaveFileResultMessage
  | WriteSaveFileResultMessage;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** A `ready` message of any protocol version (`protocol` is checked by the receiver) */
export function isReadyMessage(value: unknown): value is ReadyMessage {
  return isObject(value) && value.type === 'ready';
}

export function isDocumentChangedMessage(value: unknown): value is DocumentChangedMessage {
  return (
    isObject(value) &&
    value.type === 'documentChanged' &&
    typeof value.text === 'string' &&
    isRevision(value.revision)
  );
}

export function isLoadDocumentMessage(value: unknown): value is LoadDocumentMessage {
  return (
    isObject(value) &&
    value.type === 'loadDocument' &&
    typeof value.text === 'string' &&
    typeof value.fileName === 'string' &&
    typeof value.isUntitled === 'boolean' &&
    isRevision(value.revision)
  );
}

export function isProtocolMismatchMessage(value: unknown): value is ProtocolMismatchMessage {
  return isObject(value) && value.type === 'protocolMismatch' && typeof value.protocol === 'number';
}

/**
 * The protocol version a `ready` message speaks: its `protocol`, or 0 for a webview from before
 * the protocol (1.x sent `{ type: 'ready' }` only).
 */
export function readyProtocol(message: ReadyMessage): number {
  return typeof message.protocol === 'number' ? message.protocol : 0;
}

/**
 * A message from an extension from before the protocol (1.x sent `loadSession`): the app treats
 * it as a protocol mismatch.
 */
export function isLegacyExtensionMessage(value: unknown): boolean {
  return isObject(value) && (value.type === 'loadSession' || value.type === 'reloadSession');
}

function isRequestId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isSaveFileFilter(value: unknown): value is SaveFileFilter {
  return (
    isObject(value) &&
    typeof value.name === 'string' &&
    Array.isArray(value.extensions) &&
    value.extensions.length > 0 &&
    value.extensions.every(extension => typeof extension === 'string' && extension.length > 0)
  );
}

function isSaveFileError(value: unknown): value is SaveFileError {
  return value === 'invalid-arguments' || value === 'file-write-failed';
}

export function isPickSaveFileMessage(value: unknown): value is PickSaveFileMessage {
  return (
    isObject(value) &&
    value.type === 'pickSaveFile' &&
    isRequestId(value.requestId) &&
    typeof value.suggestedName === 'string' &&
    isSaveFileFilter(value.filter)
  );
}

export function isWriteSaveFileMessage(value: unknown): value is WriteSaveFileMessage {
  return (
    isObject(value) &&
    value.type === 'writeSaveFile' &&
    isRequestId(value.requestId) &&
    typeof value.token === 'string' &&
    value.bytes instanceof Uint8Array
  );
}

/**
 * A `pickSaveFile` or `writeSaveFile` the extension can't read (a guard refuses it), with the
 * `requestId` to answer it with; null for anything else, which is ignored.
 */
export function malformedRequestId(value: unknown): string | null {
  if (!isObject(value) || !isRequestId(value.requestId)) return null;
  if (value.type === 'pickSaveFile') return isPickSaveFileMessage(value) ? null : value.requestId;
  if (value.type === 'writeSaveFile') return isWriteSaveFileMessage(value) ? null : value.requestId;
  return null;
}

export function isPickSaveFileResultMessage(value: unknown): value is PickSaveFileResultMessage {
  if (!isObject(value) || value.type !== 'pickSaveFileResult' || !isRequestId(value.requestId)) {
    return false;
  }
  switch (value.status) {
    case 'picked':
      return typeof value.token === 'string' && typeof value.name === 'string';
    case 'cancelled':
      return true;
    case 'failed':
      return isSaveFileError(value.error);
    default:
      return false;
  }
}

export function isWriteSaveFileResultMessage(value: unknown): value is WriteSaveFileResultMessage {
  return (
    isObject(value) &&
    value.type === 'writeSaveFileResult' &&
    isRequestId(value.requestId) &&
    (value.success === true || (value.success === false && isSaveFileError(value.error)))
  );
}
