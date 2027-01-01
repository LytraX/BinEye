/**
 * BitsMixer's messages between its VS Code editor (the extension host, `src-vscode`) and the page
 * in its webview (docs/en/architecture/bitsmixer/VSCODE.md). Words' messages are
 * `tools/words/vscode/protocol.ts` and don't change: a BitsMixer webview never sends them, and a
 * Words webview never sends these. Plain TypeScript with no `vscode` import, so both sides bundle it.
 *
 * Three kinds of message, each a `{ type, ... }` object:
 * - **requests** from the page, `{ type: 'bm', id, op, ... }`, each answered once by the extension
 *   with `{ type: 'bmReply', id, ok: true, ... }` or `{ type: 'bmReply', id, ok: false, error }`;
 * - **asks** from the extension, `{ type: 'bmAsk', id, op, ... }` (Save, a backup, Revert, a piece
 *   of a file the page serves), answered by the page with `{ type: 'bmAnswer', id, ok, ... }`;
 * - **events** from the extension, `{ type: 'bmEvent', event, ... }` (the workspace's trust, the
 *   window's focus), never answered.
 *
 * The page's first request is `ready` with `BM_VSCODE_PROTOCOL`; an extension of another version
 * answers `{ ok: false, error: { code: 'protocol' } }`, and the page shows it in place of the
 * sheet. Bytes travel as `Uint8Array`s (webview messages carry typed arrays as they are), at most
 * `BM_PIECE` a message.
 *
 * The page never names a file the extension then reads, except a document's own file (by its
 * editor) and a link the host's rules allow (`resolve`); every other file comes from a dialog the
 * extension showed, and the page gets a token for it, not a path to use.
 */
import { isSaveEntryName } from '../save-entry-name';
import { isPlainObject } from '../../../utils/object';

/**
 * Raised on any change to these messages or their fields. 4: a step is reported when it opens, with
 * whether the document differs from its file; a history request is answered with what it did. 5: the
 * page says that it `opened` the document. 6: the secrets
 */
export const BM_VSCODE_PROTOCOL = 6;

/** The largest piece of a file one message carries (as the web's copy into OPFS) */
export const BM_PIECE = 4 << 20;

/** Pieces asked for ahead, each way */
export const BM_PIECES_IN_FLIGHT = 4;

export type BmPlatform = 'windows' | 'posix';

/** A file the extension opened for the page to read: a token, never a path to use */
export interface BmOpened {
  token: string;
  size: number;
  /** ISO 8601, UTC */
  mtime: string;
  /** What the document's file is, by its contents (file-mark.ts); a stamp of before has none */
  mark?: string;
}

/** Which version of a file it was, as `BmOpened` has it */
export type BmFileStamp = Pick<BmOpened, 'size' | 'mtime' | 'mark'>;

/** What the page needs to start: the `ready` request's reply */
export interface BmInit {
  /** The document's file name (`Untitled-1.bitsmixer.bineye` for a new one) */
  name: string;
  /** The document's file path (for relative links and their approvals); null when untitled */
  path: string | null;
  untitled: boolean;
  /** The workspace is trusted (Restricted Mode reads no link: VSCODE.md, "Trust") */
  trusted: boolean;
  platform: BmPlatform;
  /** The document's file now: null when there is none (untitled, or gone) */
  file: BmFileStamp | null;
  /**
   * VS Code restores the document from a backup (a window reload, hot exit): the working copy's
   * size and generation, which the page keeps, so the next backup only appends
   */
  backup: { size: number; gen: string } | null;
  /** What a new sheet starts as, a document's manifest as JSON (an example); absent: an empty one */
  start?: string;
}

/** A save dialog's file type: its name, and its extensions without the dot */
export interface BmFileFilter {
  name: string;
  extensions: string[];
}

/** The requests the page sends (`op` and its fields) */
export type BmRequest =
  | { op: 'ready'; protocol: number }
  /** The document's file or its backup, opened read-only for `read` */
  | { op: 'open'; what: 'document' | 'backup' }
  | { op: 'read'; token: string; offset: number; length: number }
  | { op: 'close'; token: string }
  /**
   * The page shows the document: a new sheet (an untitled one, or an empty file), its file, or a
   * backup. Until it says so, and again from `ready` or a `revert` on, the extension takes no edit
   * and writes nothing for it, so a page that couldn't read the file never replaces it. `over`: the
   * file that a backup's changes were made over, null for an empty one. A save over any other asks
   */
  | { op: 'opened'; from: 'new' | 'file' }
  | { op: 'opened'; from: 'backup'; over: BmFileStamp | null }
  /** The sheet changed: VS Code marks the document dirty */
  | { op: 'edit'; step: number; label: string; dirty: boolean }
  /**
   * The document differs from its file in a way no step undoes (a backup restored over a file
   * that changed since): it stays modified until a save or a revert
   */
  | { op: 'unsaved' }
  /**
   * The open dialog: a file for a File node, an Input node, or a link's Locate…; with `document`,
   * a BitsMixer document (a chain import), the dialog's filter named `document` (the app's words
   * for the file type, as `title` is). With `many`, several files may be picked, and the answer has
   * each in `files`
   */
  | { op: 'pick'; title: string; document?: string; many?: boolean }
  /**
   * The save dialog, for *Save the data as a file…*; with `document`, a BitsMixer document (a
   * chain export), the dialog's filter named `document`; with `filter`, another file type (a sheet
   * export's SVG or PNG)
   */
  | { op: 'pickSave'; suggestedName: string; document?: string; filter?: BmFileFilter }
  /** Writes a file the page serves (`src`, `size` bytes) to a save dialog's token */
  | { op: 'writeFile'; token: string; src: string; size: number }
  | {
      op: 'saveNodeStatus' | 'saveNodeAdopt' | 'saveNodeForget';
      doc: string;
      node: string;
      folder?: boolean;
    }
  | { op: 'saveFolderChoose' | 'saveFolderEntries'; doc: string; node: string }
  | { op: 'saveNodeChoose'; doc: string; node: string; suggestedName: string }
  /** `secrets`: the names of the document's Secrets */
  | {
      op: 'saveNodePrune';
      doc: string;
      nodes: string[];
      pins?: Record<string, string[]>;
      secrets?: string[];
    }
  /** A sheet's sidebar pins in the per-device map (the destinations' map, the same owner) */
  | { op: 'saveNodePins'; doc: string; sheet: string }
  | { op: 'saveNodeSetPins'; doc: string; sheet: string; pins: string[] }
  | {
      op: 'saveNodeWrite';
      doc: string;
      node: string;
      src: string;
      size: number;
      entry?: { name: string; replace: boolean };
    }
  | { op: 'liveSources'; tokens: string[] }
  /**
   * A link (bitsmixer-sources.md 2.2, 7): its state, and a token when it's ready. `doc` is the
   * document's id; the approvals' owner is it and the editor's own file, never a path the page
   * names.
   */
  | {
      op: 'resolve';
      doc: string;
      ref: { name: string; path: { relative?: string; absolute?: string; platform?: string } };
    }
  | { op: 'allow'; doc: string; path: string; real?: string }
  | { op: 'linkCreated'; doc: string; path: string }
  | { op: 'stat'; doc: string; path: string }
  /**
   * Show in folder: VS Code's revealFileInOS, for a path the extension knows (a
   * file its dialog gave, one a node writes to, an approved link); any other is refused
   * (`not-approved`). `folder` opens a folder a node writes to
   */
  | { op: 'reveal'; doc: string; path: string; folder?: boolean }
  /**
   * The chain library (bitsmixer-chains.md 2.6), kept by the extension in its global storage:
   * `call` is one of its operations (`tools/bitsmixer/library/store.ts`, `LibraryOp`), checked
   * there. The reply is `{ reply }`, that operation's own reply (`changed` is an answer, not a
   * refusal)
   */
  | { op: 'library'; call: Record<string, unknown> }
  /**
   * The secrets kept on this device: `call` is one of the page's own requests for them
   * (`../device-secrets`), checked there. The reply is `{ reply }`, that request's own answer.
   * Refused in Restricted Mode (`restricted`), as the four that follow are
   */
  | { op: 'deviceSecrets'; call: Record<string, unknown> }
  /**
   * The document's `.env` file: its name and path; its bytes, as the desktop's `secretsRead` gives
   * them; another one by VS Code's dialog, or `cancelled`; none any more
   */
  | { op: 'secretsFile' | 'secretsForget' | 'secretsChoose'; doc: string }
  | { op: 'secretsRead'; doc: string; known?: string };

export type BmRequestMessage = { type: 'bm'; id: number } & BmRequest;

export interface BmErrorBody {
  code: string;
  message?: string;
}

export type BmReplyMessage =
  | ({ type: 'bmReply'; id: number; ok: true } & Record<string, unknown>)
  | { type: 'bmReply'; id: number; ok: false; error: BmErrorBody };

/** The asks the extension sends */
export type HistoryDirection = 'undo' | 'redo';

export type BmAsk =
  /** Save (and Save As): the page compacts the sheet into a file it serves; the answer is its `src`
   * and `size`, and with Save As `pins`, each sheet's sidebar pins of the session (`savePins`) */
  | { op: 'save'; saveAs: boolean }
  /** After a save's bytes are written (or failed): the page keeps the file as its new base */
  | {
      op: 'saved';
      src: string;
      ok: boolean;
      saveAs: boolean;
      name?: string;
      path?: string;
      size?: number;
      mtime?: string;
      mark?: string;
      error?: string;
    }
  /** A backup: the page's working copy, from `have` bytes on when it's still the same one */
  | { op: 'backup'; have: { gen: string; size: number } | null }
  /** Revert: the document from its file again */
  | { op: 'revert' }
  | { op: 'history'; direction: HistoryDirection; step: number }
  /** A piece of a file the page serves */
  | { op: 'pull'; src: string; offset: number; length: number }
  /** A file the page served is written: it may go */
  | { op: 'release'; src: string };

export type BmAskMessage = { type: 'bmAsk'; id: number } & BmAsk;

export type BmAnswerMessage =
  | ({ type: 'bmAnswer'; id: number; ok: true } & Record<string, unknown>)
  | { type: 'bmAnswer'; id: number; ok: false; error: BmErrorBody };

/** A command of the page a host's key runs (VS Code's keybinding for Ctrl+G: Collapse) */
const PAGE_COMMANDS = ['collapse'] as const;
export type BmPageCommand = (typeof PAGE_COMMANDS)[number];

export type BmEventMessage =
  | { type: 'bmEvent'; event: 'trust'; trusted: boolean }
  /** A key of the host's for the page: the page runs the command as its own key would */
  | { type: 'bmEvent'; event: 'command'; command: BmPageCommand }
  | { type: 'bmEvent'; event: 'focus' }
  /** Another BitsMixer editor closed: its private files are a leftover now (VSCODE.md, "OPFS") */
  | { type: 'bmEvent'; event: 'sweep' }
  /** The chain library changed (an editor of this window wrote it): read it again */
  | { type: 'bmEvent'; event: 'library' }
  /** The secrets on this device changed, in this window or another one: read them again */
  | { type: 'bmEvent'; event: 'secrets' };

// ---- guards ------------------------------------------------------------------------------------

/** A message id: an integer 1..2^53 */
export function isBmId(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
}

/** An offset or a size: an integer 0..2^53 */
export function isBmOffset(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

/** A dialog filter's name, when one is given: the app's words, short */
function isFilterName(v: unknown): boolean {
  return v === undefined || (typeof v === 'string' && v.length > 0 && v.length <= 100);
}

/** Extensions come without the dot, as VS Code's dialogs take them */
function isFileFilter(v: unknown): boolean {
  if (v === undefined) return true;
  if (typeof v !== 'object' || v === null) return false;
  const { name, extensions } = v as Record<string, unknown>;
  return (
    name !== undefined &&
    isFilterName(name) &&
    Array.isArray(extensions) &&
    extensions.length > 0 &&
    extensions.length <= 10 &&
    extensions.every(ext => typeof ext === 'string' && /^[a-z0-9]{1,16}$/.test(ext))
  );
}

function isFileStamp(v: unknown): v is BmFileStamp {
  const isText = (text: unknown) => typeof text === 'string' && text.length <= 256;
  return (
    isPlainObject(v) &&
    isBmOffset(v.size) &&
    isText(v.mtime) &&
    (v.mark === undefined || isText(v.mark))
  );
}

function isLength(v: unknown): v is number {
  return isBmOffset(v) && v <= BM_PIECE;
}

/** A token or a served file's name: letters, digits, '.', '-' and '_', 1..128, not '.' or '..' */
export function isBmToken(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(v) && v !== '.' && v !== '..';
}

/** A document's id, as the manifest's: 1..64 letters, digits, '.', '_', '-' */
export function isBmDocId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(v);
}

/** The most monitors a sheet's pins name */
export const MAX_PINS = 4096;

/** Each sheet's monitors, by sheet id: what a prune keeps of the pins, what a Save As carries */
export function isPinsBySheet(v: unknown): v is Record<string, string[]> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const entries = Object.entries(v);
  return (
    entries.length <= MAX_PINS &&
    entries.every(
      ([sheet, ids]) =>
        isBmDocId(sheet) && Array.isArray(ids) && ids.length <= MAX_PINS && ids.every(isBmDocId)
    )
  );
}

/** A `save` answer's `pins`: each sheet's pins of the session, or null when absent or malformed */
export function savePins(answer: Record<string, unknown>): Record<string, string[]> | null {
  return isPinsBySheet(answer.pins) ? answer.pins : null;
}

function isPathString(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 32767 && !v.includes('\0');
}

function isRefPath(v: unknown): boolean {
  if (!isPlainObject(v)) return false;
  for (const k of ['relative', 'absolute', 'platform'] as const) {
    if (v[k] !== undefined && !isPathString(v[k])) return false;
  }
  return true;
}

/**
 * A request from the page whose fields all check out; null for anything else (the extension
 * answers a malformed request that has an id with `bad-request`, and ignores the rest)
 */
export function parseBmRequest(v: unknown): BmRequestMessage | null {
  if (!isPlainObject(v) || v.type !== 'bm' || !isBmId(v.id) || typeof v.op !== 'string')
    return null;
  const ok = ((): boolean => {
    switch (v.op) {
      case 'ready':
        return typeof v.protocol === 'number';
      case 'open':
        return v.what === 'document' || v.what === 'backup';
      case 'read':
        return isBmToken(v.token) && isBmOffset(v.offset) && isLength(v.length);
      case 'close':
        return isBmToken(v.token);
      case 'opened':
        return (
          v.from === 'new' ||
          v.from === 'file' ||
          (v.from === 'backup' && (v.over === null || isFileStamp(v.over)))
        );
      case 'edit':
        return (
          isBmId(v.step) &&
          typeof v.label === 'string' &&
          v.label.length <= 2048 &&
          typeof v.dirty === 'boolean'
        );
      case 'unsaved':
        return true;
      case 'pick':
        return (
          typeof v.title === 'string' &&
          v.title.length <= 200 &&
          isFilterName(v.document) &&
          (v.many === undefined || typeof v.many === 'boolean')
        );
      case 'pickSave':
        return (
          typeof v.suggestedName === 'string' &&
          v.suggestedName.length <= 260 &&
          isFilterName(v.document) &&
          isFileFilter(v.filter)
        );
      case 'writeFile':
        return isBmToken(v.token) && isBmToken(v.src) && isBmOffset(v.size);
      case 'saveNodeStatus':
      case 'saveNodeAdopt':
      case 'saveNodeForget':
        return (
          isBmDocId(v.doc) &&
          isBmDocId(v.node) &&
          (v.folder === undefined || typeof v.folder === 'boolean')
        );
      case 'saveFolderChoose':
      case 'saveFolderEntries':
        return isBmDocId(v.doc) && isBmDocId(v.node);
      case 'saveNodePrune':
        return (
          isBmDocId(v.doc) &&
          Array.isArray(v.nodes) &&
          v.nodes.every(isBmDocId) &&
          (v.pins === undefined || isPinsBySheet(v.pins)) &&
          (v.secrets === undefined ||
            (Array.isArray(v.secrets) && v.secrets.every(name => typeof name === 'string')))
        );
      case 'saveNodePins':
        return isBmDocId(v.doc) && isBmDocId(v.sheet);
      case 'saveNodeSetPins':
        return (
          isBmDocId(v.doc) &&
          isBmDocId(v.sheet) &&
          Array.isArray(v.pins) &&
          v.pins.length <= MAX_PINS &&
          v.pins.every(isBmDocId)
        );
      case 'liveSources':
        return Array.isArray(v.tokens) && v.tokens.every(isBmToken);
      case 'saveNodeChoose':
        return (
          isBmDocId(v.doc) &&
          isBmDocId(v.node) &&
          typeof v.suggestedName === 'string' &&
          v.suggestedName.length <= 260
        );
      case 'saveNodeWrite':
        return (
          isBmDocId(v.doc) &&
          isBmDocId(v.node) &&
          isBmToken(v.src) &&
          isBmOffset(v.size) &&
          (v.entry === undefined ||
            (isPlainObject(v.entry) &&
              isSaveEntryName(v.entry.name) &&
              typeof v.entry.replace === 'boolean'))
        );
      case 'resolve':
        return (
          isBmDocId(v.doc) &&
          isPlainObject(v.ref) &&
          typeof v.ref.name === 'string' &&
          v.ref.name.length <= 1024 &&
          isRefPath(v.ref.path)
        );
      case 'allow':
        return (
          isBmDocId(v.doc) && isPathString(v.path) && (v.real === undefined || isPathString(v.real))
        );
      case 'linkCreated':
      case 'stat':
        return isBmDocId(v.doc) && isPathString(v.path);
      case 'reveal':
        return (
          isBmDocId(v.doc) &&
          isPathString(v.path) &&
          (v.folder === undefined || typeof v.folder === 'boolean')
        );
      case 'library':
        return isPlainObject(v.call) && typeof v.call.action === 'string';
      case 'deviceSecrets':
        return isPlainObject(v.call) && typeof v.call.op === 'string';
      case 'secretsFile':
      case 'secretsForget':
      case 'secretsChoose':
        return isBmDocId(v.doc);
      case 'secretsRead':
        return isBmDocId(v.doc) && (v.known === undefined || typeof v.known === 'string');
      default:
        return false;
    }
  })();
  return ok ? (v as unknown as BmRequestMessage) : null;
}

/** An id to answer a malformed request with, or null */
export function malformedBmId(v: unknown): number | null {
  if (!isPlainObject(v) || v.type !== 'bm' || !isBmId(v.id)) return null;
  return parseBmRequest(v) ? null : v.id;
}

export function isBmReply(v: unknown): v is BmReplyMessage {
  return (
    isPlainObject(v) &&
    v.type === 'bmReply' &&
    isBmId(v.id) &&
    (v.ok === true ||
      (v.ok === false && isPlainObject(v.error) && typeof v.error.code === 'string'))
  );
}

/** An ask from the extension whose fields check out; null for anything else */
export function parseBmAsk(v: unknown): BmAskMessage | null {
  if (!isPlainObject(v) || v.type !== 'bmAsk' || !isBmId(v.id) || typeof v.op !== 'string')
    return null;
  const ok = ((): boolean => {
    switch (v.op) {
      case 'save':
        return typeof v.saveAs === 'boolean';
      case 'saved':
        return isBmToken(v.src) && typeof v.ok === 'boolean' && typeof v.saveAs === 'boolean';
      case 'backup':
        return (
          v.have === null ||
          (isPlainObject(v.have) && typeof v.have.gen === 'string' && isBmOffset(v.have.size))
        );
      case 'revert':
        return true;
      case 'history':
        return isBmId(v.step) && (v.direction === 'undo' || v.direction === 'redo');
      case 'pull':
        return isBmToken(v.src) && isBmOffset(v.offset) && isLength(v.length);
      case 'release':
        return isBmToken(v.src);
      default:
        return false;
    }
  })();
  return ok ? (v as unknown as BmAskMessage) : null;
}

/** An id to answer a malformed ask with (the page refuses it rather than leave it waiting), or null */
export function malformedBmAskId(v: unknown): number | null {
  if (!isPlainObject(v) || v.type !== 'bmAsk' || !isBmId(v.id)) return null;
  return parseBmAsk(v) ? null : v.id;
}

export function isBmAnswer(v: unknown): v is BmAnswerMessage {
  return (
    isPlainObject(v) &&
    v.type === 'bmAnswer' &&
    isBmId(v.id) &&
    (v.ok === true ||
      (v.ok === false && isPlainObject(v.error) && typeof v.error.code === 'string'))
  );
}

export function isBmEvent(v: unknown): v is BmEventMessage {
  if (!isPlainObject(v) || v.type !== 'bmEvent') return false;
  if (v.event === 'trust') return typeof v.trusted === 'boolean';
  if (v.event === 'command') return PAGE_COMMANDS.some(command => command === v.command);
  return ['focus', 'sweep', 'library', 'secrets'].some(event => event === v.event);
}
