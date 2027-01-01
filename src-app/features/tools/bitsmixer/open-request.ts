/**
 * The app's Open, for BitsMixer (bitsmixer-sources.md 5.3): which tool a picked file is for, from
 * its first bytes, and a BitsMixer document handed to the tool. Small and outside the tool's
 * chunk: Words' Open and the host's open-file use it without loading BitsMixer.
 *
 * - The desktop reads a file's first bytes through its host (`__bmDocFile` "head", a path the user
 *   picked or handed over), never the whole file as text: a document can be gigabytes.
 * - The web slices the `File`.
 * - `requestBitsMixerOpen` keeps the request until the tool takes it (it loads on navigation).
 */
import { docFile, hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import { DETECT_BYTES, detectFileKind, type FileKind } from '@shared/format/common/detect';
import { bmSessionIsUnsaved, readBmSession } from './features/document/session-record';

/**
 * A document for BitsMixer: a file, a new one, or an example with its document. `asked`: whoever
 * requests it asked about the open document's changes first. A file handed over wasn't asked for,
 * and the desktop keeps the open document's working copy (its file's next open shows the changes).
 * `isFree`: asked again just before the file takes the open document's place
 */
export type OpenRequest = (
  | { path: string; atStartup?: boolean; asked?: boolean; isFree?: () => boolean }
  | { file: File; handle: FileSystemFileHandle | null; asked?: boolean }
  /** `sheet`: the name of its first sheet */
  | { new: true; sheet?: string }
  | { example: string; document: unknown }
) & {
  /** Told once it's open, or why it isn't: the message line says nothing of it then */
  told?: (failure: NotOpened | null) => void;
};

/** Why a document isn't open: in the app's words, or another was opened in its place */
export type NotOpened = string | { replaced: true };

/** Thrown where `isFree` says that another document stands there now */
export class PlaceTaken extends Error {}

let pending: OpenRequest | null = null;
let handler: ((r: OpenRequest) => Promise<void>) | null = null;

/**
 * Hands a BitsMixer document to the tool, now or when it starts. Resolves once a running tool has
 * opened it: one shown before that still shows the document it had
 */
export async function requestBitsMixerOpen(r: OpenRequest): Promise<void> {
  if (handler) await handler(r);
  else {
    pending?.told?.({ replaced: true });
    pending = r;
  }
}

/** A request waits for the tool to start */
export const openRequestWaits = (): boolean => pending !== null;

/**
 * A new document or an example waits for the tool to start: the document of the last session, which
 * the tool opens first, isn't what was asked for. A file isn't counted: its progress shows
 */
export function newDocumentWaits(): boolean {
  return pending !== null && ('new' in pending || 'example' in pending);
}

/** The file of the command line, while it waits for the tool to start */
export const startFileWaits = (): string | null =>
  pending !== null && 'path' in pending && pending.atStartup ? pending.path : null;

/**
 * The tool takes requests from now on, hidden or not. Resolves once the one that waited, if any, is
 * opened
 */
export async function takeOpenRequests(fn: (r: OpenRequest) => Promise<void>): Promise<void> {
  handler = fn;
  const r = pending;
  pending = null;
  if (r) await fn(r);
}

/**
 * The open document's unsaved state, from the running tool: the name of a document with changes, or
 * null. `undefined` while the tool still restores its document, or when it couldn't: the session's
 * record is what knows of it then
 */
type UnsavedSource = () => string | null | undefined;
let unsavedSource: UnsavedSource | null = null;

export function provideUnsavedDocument(source: UnsavedSource): void {
  unsavedSource = source;
}

/**
 * The name of BitsMixer's document when it has changes its file doesn't, else null: the running
 * tool's word, or the session's record before it runs
 */
export function unsavedBitsMixerDocument(): string | null {
  const live = unsavedSource?.();
  if (live !== undefined) return live;
  const record = readBmSession();
  return record && bmSessionIsUnsaved(record) ? record.name : null;
}

function fromHex(hex: string): Uint8Array {
  const b = new Uint8Array(hex.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return b;
}

/** The desktop: the tool for a path the user picked or handed over */
export async function kindOfPath(path: string): Promise<FileKind> {
  if (!hasDesktopHost(globalThis)) return 'unknown';
  try {
    const r = await docFile(globalThis, { op: 'head', path });
    return detectFileKind(fromHex(String(r.hex)));
  } catch {
    // A host without BitsMixer: everything is Words'
    return 'unknown';
  }
}

/** The web: the tool for a File */
export async function kindOfFile(file: Blob): Promise<FileKind> {
  const head = new Uint8Array(await file.slice(0, DETECT_BYTES).arrayBuffer());
  return detectFileKind(head);
}
