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
 * Request/response pairs (task E2, export saving) will carry a `requestId` that the response
 * repeats. Messages of a type a side doesn't know are ignored.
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

export type WebviewToExtensionMessage = ReadyMessage | DocumentChangedMessage;

// extension → webview

export interface LoadDocumentMessage {
  type: 'loadDocument';
  /** The text document's content, as it is */
  text: string;
  /** The last segment of the document's path, e.g. `Example.words.bineye` or `Untitled-1.words.bineye` */
  fileName: string;
  isUntitled: boolean;
  revision: number;
}

/** The answer to a `ready` whose protocol isn't the extension's. Its shape never changes. */
export interface ProtocolMismatchMessage {
  type: 'protocolMismatch';
  /** The extension's protocol version */
  protocol: number;
}

export type ExtensionToWebviewMessage = LoadDocumentMessage | ProtocolMismatchMessage;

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
