/**
 * BitsMixer's document (DOCUMENT.md; bitsmixer-sources.md 5): the sheet and its sources saved in
 * a `*.bitsmixer.bineye` container, never lost.
 *
 * - The working copy: every change is appended to a container of the app's own (the desktop:
 *   <app data>/bitsmixer/work/<doc id>-<hash of the file>.bitsmixer.bineye, the id alone for a
 *   document with no file, so a copy of a file never shares the original's; the web:
 *   the origin's private file system), so a crash loses nothing. A save there writes a few KB: the manifest, a directory,
 *   and the entries embedded since.
 * - The user's file is written only by Save and Save As:
 *   - the desktop appends a save to it (the entries the working copy has, copied by the engine,
 *     and the manifest), or compacts everything into a new file: on Save As, and for a Save after
 *     which the file would have too much that nothing uses, or what has to be gone. The working copy
 *     goes once the file has it all. On the desktop an opened document's embedded entries are
 *     read from the user's file in place; the working copy holds only what's new.
 *   - the web compacts the working copy into a scratch file and writes that to the user's file
 *     (Chromium's File System Access API) or downloads it (Firefox, Safari). Its working copy
 *     always holds everything: a picked File can't be read again after a reload.
 * - Embedded bytes go from the engine's files into the containers: they never cross to the page.
 * - A large Input value's edits are a patch over its entry, kept in the manifest and
 *   read in place by the engine. The fold writes the patched value into a new entry, in the
 *   engine: when the patch passes 4 KiB of bytes (or 1024 pieces), and at every Save and Save As,
 *   so a saved file never has a patch.
 * - Reopening the app opens the session's document again: its working copy when it has changes,
 *   else (the desktop) its file. On the desktop opening a file shows its own working copy's
 *   changes too, kept when the document was left without a question (a file handed over).
 *
 * Everything that touches the containers runs in one queue, in order.
 */
import i18n from 'i18next';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { docFile, hasDesktopHost, hostMatch } from '@shared/tools/bitsmixer/client/desktop';
import type {
  BmDocAdd,
  BmDocEntry,
  BmDocSaved,
  BmInputValue,
} from '@shared/tools/bitsmixer/client/types';
import type { DesktopBindings } from '@shared/host/bindings';
import {
  BITSMIXER_EXTENSION,
  BITSMIXER_MIMETYPE,
  INLINE_MAX_BYTES,
  chainsOf,
  createManifest,
  isEmbedded,
  unreferencedEntries,
  isKnownSourceDoc,
  newDocumentId,
  resolveManifestChains,
  serializeManifest,
  type EmbeddedDataDoc,
  type EmbeddedSourceDoc,
  type InlineDataDoc,
  type LinkedFileDoc,
  type ManifestDoc,
  type SourceDoc,
} from '@shared/format/bitsmixer';
import { definitionsOf } from '@shared/format/bitsmixer/chains';
import type {
  BmAsk,
  BmFileStamp,
  BmInit,
  BmRequest,
} from '@shared/tools/bitsmixer/vscode/protocol';
import { registerBeforeClose } from '@utils/before-close';
import { flushHostStorage, hostStorage } from '@utils/store/host-storage';
import { bytesToHex } from '@shared/utils/hex';
import { VsHistory } from './vs-history';
import {
  forgetHistoryArchive,
  recordHistoryArchive,
  sweepHistoryArchives,
} from './history-archives';
import {
  bmPlace,
  isInSessions,
  leaveOtherRecord,
  readBmSession,
  asideWork,
  forgetAside,
  onPutAside,
  waitingRecord,
  type BmSessionRecord,
} from './session-record';
import { applySessionView, captureSessionView, type SessionViewFile } from './session-view';
import { isSandboxed, isVSCode } from '@utils/system';
import { runPageCommand } from '@/bitsmixer/stores/page-commands';
import { runtime } from '@/bitsmixer/engine/runtime';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { isEngineOffline } from '@/bitsmixer/engine/engine-client';
import { flushShownSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { SECRETS_KEY } from '@shared/tools/bitsmixer/links/save-bindings';
import { coverAllViews } from '@/bitsmixer/features/secrets/covers';
import {
  checkDeviceSecrets,
  moveDeviceSecrets,
  openDeviceSecrets,
} from '@/bitsmixer/features/secrets/device';
import {
  checkSecretsFile,
  moveSecretsFile,
  openSecretsFile,
} from '@/bitsmixer/features/secrets/secrets-file';
import {
  isBlockOld,
  lockedLeftovers,
  onDocumentSecrets,
  renewBlock,
  secretsBlock,
  showDocumentSecrets,
} from '@/bitsmixer/features/secrets/in-document';
import {
  inVscode,
  onDesktop,
  onWeb,
  type SecretsFileHost,
} from '@/bitsmixer/features/secrets/secrets-file-hosts';
import { askExtensionForDevice } from '@/bitsmixer/features/secrets/vscode-device';
import { clearOwn } from '@/bitsmixer/stores/own-requests';
import {
  clearReplies,
  factsOf,
  forgetReply,
  onWritten,
  setFacts,
  useReplies,
} from '@/bitsmixer/stores/replies';
import { clearSecrets, secretNamesInUse } from '@/bitsmixer/stores/secrets';
import { allSheets, onBeforeSwitch, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { type DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { captureSource, useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import {
  REPORT_IMAGE_MAX,
  sourceReferences,
} from '@shared/tools/bitsmixer/projection/node-sources';
import { inlineBytes, loadChainTexts } from '@shared/tools/bitsmixer/projection/inline-data';
import { inlineRuntime } from '@/bitsmixer/stores/inline-source';
import { embeddedValue } from '@shared/tools/bitsmixer/projection/embedded-data';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import { lookFields, patchOfRef, refWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import {
  PATCH_MAX_BYTES,
  splitPatch,
  type PatchPiece,
} from '@/bitsmixer/features/input-editor/patched-bytes';
import {
  applyHistoryStep,
  flushHistory,
  historyActionLabel,
  historyDirty,
  historyEntries,
  historyStanding,
  historySequence,
  historySnapshot,
  isHistoryHeld,
  isHistoryStepOpen,
  markHistorySaved,
  onHistoryChange,
  recordRestoreStep,
  loadKeepingSavedSteps,
  rewriteHistorySource,
  type HistorySnapshot,
} from '@/bitsmixer/stores/history';
import { fromManifest, toManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { chainsForManifest, useChainsStore } from '@/bitsmixer/stores/chains';
import { putVariables, setVariables } from '@/bitsmixer/stores/variables';
import {
  commitPendingTyping,
  isOpen,
  isScopedSource,
  onChainViewChanged,
  typingWaits,
} from '@/bitsmixer/stores/open-chain';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import {
  LostValueError,
  lostChainValues,
  lostValues,
  lostValueText,
  sourcesNamed,
} from './lost-values';
import { UNTITLED, useDocStore, type DocState } from '@/bitsmixer/stores/doc-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import {
  inUseKey,
  isInUse,
  KeptUnread,
  markDocumentFile,
  OtherDocument,
  reopenReason,
  type InUseFile,
} from './reopen-reason';
import { folderOf } from '@utils/dialog-folders';
import { tellOwn } from '@/bitsmixer/features/request/tell-own';
import { noteRecent } from '@features/recent/recent-documents';
import { loadMarked, markLoad, markToolPainted } from '@utils/load-marks';
import { reportStartFailure, useStartStore } from '@ui/start-loader/start-status';
import * as web from './web-storage';
import * as vs from './vscode-host';
import {
  fillChosen,
  fillOwn,
  focusCheck,
  installFocusChecks,
  linkedRuntime,
  relink,
  resolveAll,
  SaveFailed,
} from './links';
import {
  checkLinkedDocuments,
  followWordsLinks,
  watchWordsLinks,
  isNumberNewer,
  markNumbersSaved,
  withNumbersNow,
} from './words-links';
import {
  parseManifest,
  pinnableMonitors,
  saveNodeIds,
  secretNamesOf,
  sourceUse,
} from './manifest-parts';
import {
  DEAD_MAX,
  DEAD_MIN,
  DEAD_RATIO,
  LONG_SAVE_BYTES,
  PERSIST_DELAY_MS,
  SAVE_COPY_WAIT_MS,
  SWEEP_DELAY_MS,
  VIEW_PERSIST_DELAY_MS,
} from './document-limits';
import { EntryChecks, isEntryLost } from './entry-checks';
import {
  allReplies,
  isSavedFor,
  nameReplies,
  neverSave,
  putReply,
  readReplies,
  repliesOf,
  savedReply,
  showExampleReplies,
  switchedOffEntries,
  takeReplies,
  withReplies,
  type TakenReplies,
} from './kept-replies';
import { foldDue } from './patch-fold';
import {
  newDocumentWaits,
  PlaceTaken,
  startFileWaits,
} from '@features/tools/bitsmixer/open-request';
import { copiedEntries } from '@/bitsmixer/features/sheets/bitsmixer-sheet/taken-nodes';
import { flushInputs, onInputFlush } from './input-flush';
import type { EntryPlace } from '@shared/mcp/app/messages';
import { randomSeed } from './random-seed';
import { fileMark, isOtherFile, markedBlob } from '@shared/utils/file-mark';
import { baseName } from '@shared/utils/path';
import { handleMark } from '@utils/handle-mark';
import { removePicked } from '@utils/remove-picked';
import { webFileStamp } from './file-stamp';
import { askAboutChanged, type ChangedAnswer } from '@features/tools/ask-about-changed';
import {
  ChangedOutside,
  ChosenFileRemoved,
  docErrorText,
  OwnFileEmptied,
  PartWritten,
  readError,
  SavedNotOpened,
  SaveStopped,
} from './document-errors';
import { stepOf, watchSave, type DocSaveWatch } from './save-watch';
import { claimPage } from './claim-page';
import { readExampleDocument } from '@features/examples';
import { sheetFit } from '@/bitsmixer/stores/sheet-fit';
import { SaidError } from '@/bitsmixer/features/save/save-value';

/** The session record (session-record.ts: the launch reads it too) */
type Session = BmSessionRecord;

interface Container {
  /** The engine's id for it */
  doc: string;
  /** The engine's file id */
  file: string;
  writable: boolean;
}

/** The open document as `Documents` holds it, to be put back or let go of (`inPlace`) */
interface HeldDocument {
  fields: {
    base: Container | null;
    work: Container | null;
    workOwner: string;
    slot: string;
    slotDirty: boolean | null;
    fileHandle: FileSystemFileHandle | null;
    webSourceStamp: string | undefined;
    fileWas: string | null;
    readAs: string | null;
    manifest: ManifestDoc;
    openedChains: ManifestDoc['chains'];
    absentAtOpen: Set<string>;
    absentEntries: Set<string>;
    example: string | null;
    reopenSession: Session | null;
    unread: boolean;
    saveAnew: boolean;
  };
  homes: [entry: string, doc: string][];
  checks: ReturnType<EntryChecks['held']>;
  shown: Partial<DocState>;
}

/** What a save of the web's writes into the user's file: a scratch file, removed after it */
interface CompactedFile {
  file: File;
  scratch: string;
  checkpoint: HistorySnapshot;
}

/** A source's bytes waiting to go into the working copy, and where */
interface PendingEmbed {
  entry: string;
  from: BmDocAdd['from'];
  mask: string | null;
  /**
   * A source moved into the entry by the write (typed bytes past 4 KiB, a fold): its reference
   * when the write began. Changed since (an edit meanwhile), the source keeps its own and the
   * entry isn't used
   */
  before?: SourceDoc;
}

/**
 * What a path has: the file the host has open as `file`, another one, or none. `unknown` for a folder or
 * a drive that can't be reached. `was`: what the file there is known as
 */
const fileAt = async (file: string, path: string, was: string | null = null) =>
  (await docFile(globalThis, { op: 'sameFile', file, path, ...(was && { was }) })) as {
    at: 'same' | 'other' | 'missing' | 'unknown';
    /** What the file there is (FileMark.h) */
    mark?: string;
    /** It isn't what it was */
    changed?: boolean;
  };

/** The mark of a file that the host has open, while it is still the one at its path */
async function markOf(file: string, path: string): Promise<string | null> {
  const { at, mark } = await fileAt(file, path);
  return (at === 'same' && mark) || null;
}

const isFileChanged = (error: unknown): boolean =>
  error instanceof BmError && error.reason === 'file-changed';

/** The engine isn't there to ask: it didn't start, or it ended */
const engineIsGone = (error: unknown): error is BmError =>
  error instanceof BmError && (error.code === 'unavailable' || error.code === 'engine-gone');

/** Why unsaved changes that were kept can't be read */
const keptUnread = (error: unknown): unknown =>
  engineIsGone(error) || error instanceof KeptUnread ? error : new KeptUnread(error);

/** A working copy's manifest says so where the next Save has to write the file anew */
type WorkManifest = ManifestDoc & { saveAnew?: boolean };

/** Whether a container has more that nothing uses than it may (5.2) */
const isWasteful = (dead: number, size: number): boolean =>
  dead > DEAD_MAX || dead > size * DEAD_RATIO;

/** The manifest gets the block of the document's secrets as it is now */
function withSecrets(manifest: ManifestDoc): void {
  const block = secretsBlock();
  if (block) manifest.secrets = block;
  else delete manifest.secrets;
}

/** A container is no document: reading it again gives the same. A failed read of it isn't that */
const isDamaged = (error: unknown): boolean =>
  error instanceof BmError && error.code === 'document' && error.reason !== 'ioError';

/** The reference of typed bytes once they are in an entry */
function typedInEntry(
  ref: InlineDataDoc,
  stored: Pick<EmbeddedDataDoc, 'entry' | 'size' | 'masking'>
): EmbeddedDataDoc {
  const look = lookOf(ref);
  return {
    ...{ id: ref.id, kind: 'data', kindVersion: 1, mode: 'embedded' },
    ...{ form: look.mode, ...lookFields(look), ...stored },
    ...(ref.name ? { name: ref.name } : {}),
    ...(ref.origin ? { origin: ref.origin } : {}),
  };
}

export class Documents {
  private started = false;
  /**
   * Another document started in this page after this one (a dev server's hot update ran this module
   * again): this one never writes again. Its stores may be the new one's, emptied
   * by its start, while its sheets are its own: a write would put sheets without their sources
   * into the working copy
   */
  private retired = false;
  /**
   * The sources the opened document's nodes named but its manifest didn't hold (a file saved before
   * the save's guard): written as read; any other node naming a source the document doesn't hold
   * stops the write (lost-values.ts)
   */
  private absentAtOpen = new Set<string>();
  /** The entries that weren't in it: a copy of such a node names the same */
  private absentEntries = new Set<string>();
  /** The desktop host's bindings aren't this page's: no document files are used */
  private hostOff = false;
  private queue: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private viewTimer: ReturnType<typeof setTimeout> | null = null;
  private unregisterClose?: () => void;
  private loading = 0;
  private gen = 1;
  /** The desktop: the user's file, open as a container */
  private base: Container | null = null;
  /** The working copy */
  private work: Container | null = null;
  /**
   * The desktop: the file the working copy belongs to ("" for a document with no file yet). The
   * host names a working copy by the document's id and its file: a copy of a file has
   * the same id and a working copy of its own. Kept apart from the store's path, which Save As
   * changes before the old file's working copy goes
   */
  private workOwner = '';
  /**
   * The web: the open document's slot (web-storage.ts, "slots"): its file's working
   * copy and handle, never a copy's of the same id. "" until a document is shown: the id's
   */
  private slot = '';
  /** The web: the slot's changes as last recorded */
  private slotDirty: boolean | null = null;
  /** Which container holds each entry (engine doc id) */
  private homes = new Map<string, string>();
  /** By container, the size and CRC of its entries: its file's name may lead to another one now */
  private readonly marks = new Map<string, Map<string, string>>();
  readonly checks = new EntryChecks({
    client: () => this.client(),
    homeOf: entry => this.homeOf(entry),
    readAgain: (source, damaged) => this.readAgain(source, damaged),
  });
  /** The example it came from: the session names it until something is written for the document */
  private example: string | null = null;
  /** The manifest read or last written: what the app doesn't show is kept from it */
  private manifest: ManifestDoc = createManifest();
  private openedChains: ManifestDoc['chains'];
  private historyArchive: { container: Container; owner: string } | null = null;
  /** VS Code: the steps reported to the extension, and the requests it forwards */
  private readonly vsHistoryGlue = new VsHistory({
    send: edit => void vs.request({ op: 'edit', ...edit }).catch(error => this.fail(error)),
    state: () => {
      const doc = useDocStore.getState();
      if (this.hostOff || this.retired) return 'never';
      // A save leaves the history usable: an undo during it is applied at once, in the order the
      // user made it with the edits beside it
      const working = doc.busy !== null && doc.busy !== 'saving';
      return working || doc.reopen !== null || this.loading > 0 ? 'busy' : 'free';
    },
    apply: (direction, step) => applyHistoryStep(direction, step),
    dirty: () => historyDirty(),
    refused: (direction, step, outcome) => this.historyRefused(direction, step, outcome),
  });
  /** A load that leaves the history and what its steps kept in place (a revert) */
  private keepHistory = false;
  /** What was taken out has to be gone from the file: the next Save writes it anew */
  private saveAnew = false;
  /** The secrets' block that the last save wrote */
  private savedSecrets: ReturnType<typeof secretsBlock> = null;
  /** Replies that came and went, as no step tells of one, and how many the last save knew of */
  private repliesChanged = 0;
  private savedReplies = 0;
  /** The names in it that the user was told no Secret uses */
  private toldLeftovers = '';
  private pending = new Map<string, PendingEmbed>();
  /** The web: the user's file's handle (Chromium) */
  private fileHandle: FileSystemFileHandle | null = null;
  /**
   * What the document's file was when it was last read or written, for a Save to know another
   * program's change (FileMark.h; file-mark.ts on the web). The desktop's note and the web's slot
   * keep it for the next start. Null when that isn't known
   */
  private fileWas: string | null = null;
  /** The desktop: what the file was when `base` was read from it */
  private readAs: string | null = null;
  /** The desktop: what the note of the working copy opened last says that its file was */
  private noted: string | null = null;
  private webSourceStamp?: string;
  /** The session whose file didn't reopen at start: kept until the user decides (doc-store) */
  private reopenSession: Session | null = null;
  /**
   * The session's record is another window's (lastInUse), until this one writes its own: a new
   * document in the place of one nobody touched leaves the record to it
   */
  private sessionIsOthers = false;
  /**
   * The session's document couldn't be read (the engine didn't start): what the sheet shows says
   * nothing about its changes. Until a document is shown
   */
  private unread = false;
  /** The last Save or Save As, its dialog included; never rejects */
  private saving: Promise<void> = Promise.resolve();
  /** The user's Save under way: pressed again meanwhile, it asks nothing twice */
  private userSave: Promise<void> | null = null;
  /** The user's file's dead space after the last Save, and whether the next writes it anew */
  private deadSpace: { dead: number; size: number; due: boolean } | null = null;

  /** VS Code (VSCODE.md): what the extension said at the start */
  private vsInit: BmInit | null = null;
  /**
   * VS Code: the document isn't open (not yet, or it can't be read), so nothing of the sheet is
   * reported or written for it
   */
  private vsWaits = isVSCode;
  /** VS Code: the document's file the base copy is of (a backup names it, to be restored) */
  private vsBase: BmFileStamp | null = null;
  /** VS Code: the base copy's and the working copy's files in the editor's folder */
  private vsBaseName = '';
  private vsWorkName = '';
  /** VS Code: the working copy's generation (one per working copy) and size: what a backup mirrors */
  private vsWorkGen = '';
  /** VS Code's list keeps the steps up to this one, which no undo brings back any more */
  private vsLostStep = 0;
  private vsWorkSize = 0;
  /** VS Code: working copies that others took the place of, until no backup can be reading them */
  private readonly vsOldWork: string[] = [];
  /** VS Code: a save is between its two asks (`save`, then `saved`) */
  private vsSavedWait: ((a: Extract<BmAsk, { op: 'saved' }>) => void) | null = null;
  /** VS Code: names of files in the editor's folder are numbered */
  private vsN = 0;
  /**
   * The sidebar's pins of this session, by sheet (set by the sidebar). VS Code's Save As opens the
   * saved file in an editor of its own, so its answer carries them for the extension to store
   */
  sessionPins: () => Record<string, string[]> = () => ({});
  /**
   * VS Code: a Save As carried the sidebar's pins to the saved file's own editor. This page is the
   * old editor's, whose map owner is no longer the document's, so it stores no more pins
   */
  pinsHandedOff = false;

  readonly host: 'desktop' | 'web' | 'vscode' = hasDesktopHost(globalThis)
    ? 'desktop'
    : isVSCode
      ? 'vscode'
      : 'web';

  get docId(): string {
    return this.manifest.id;
  }

  /** Engine document ids are per generation, so an old one is never confused with a new one */
  private nextId(kind: string): string {
    return `${kind}-${this.gen++}`;
  }

  private client(): Promise<BmClient> {
    return runtime.ensureClient();
  }

  private run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  /**
   * The sheet shows before the start's document is in place, and that one takes its place: what is
   * added meanwhile waits for it. Null once it's there
   */
  untilPlaced(): Promise<void> | null {
    return loadMarked('doc-restored') ? null : this.run(() => Promise.resolve());
  }

  // ---- the session ---------------------------------------------------------------------------

  private readSession(): Session | null {
    return readBmSession(hostStorage);
  }

  /**
   * Gives the id of the untitled document whose unsaved work the record led to until now, kept for a
   * later start; `discarded`: the document that the user gave up
   */
  private writeSession(discarded: string | null = null): string | null {
    // In VS Code the document is VS Code's (its file, its backups): no session of the app's
    if (this.reopenSession || this.host === 'vscode' || bmPlace.isCleared()) return null;
    const d = useDocStore.getState();
    // `work`: whether there's a working copy, so the launch can tell a document to reopen from a new
    // one nothing was written for
    const s: Session = {
      docId: this.docId,
      name: d.name,
      path: d.path,
      dirty: d.dirty,
      work: this.work !== null,
      ...(d.isNew ? { isNew: true } : {}),
      ...(this.example && d.isNew && !this.work ? { example: this.example } : {}),
      ...(this.host === 'web' ? { slot: this.webSlot() } : {}),
    };
    // The web: whether the slot's working copy has changes its file doesn't, for an Open of that
    // file later (another tab's, after this one is closed)
    if (this.host === 'web' && this.work && this.slotDirty !== d.dirty) {
      this.slotDirty = d.dirty;
      void web.setSlotDirty(this.webSlot(), d.dirty);
    }
    this.sessionIsOthers = false;
    try {
      const left = this.host === 'desktop' ? leaveOtherRecord([this.docId, discarded]) : null;
      bmPlace.write(JSON.stringify(s));
      if (this.host === 'desktop') bmPlace.forgetLeft(this.docId);
      forgetAside(s);
      return left;
    } catch (error) {
      console.error('bitsmixer: the session was not kept', error);
      return null;
    }
  }

  // ---- start, and changes ----------------------------------------------------------------------

  /** The desktop: the history archives that windows which ended left */
  private async sweepArchives(): Promise<void> {
    const of = (id: string) => ({ doc: id, docPath: '' });
    await sweepHistoryArchives(
      hostStorage,
      {
        state: async id => {
          try {
            const { file } = await docFile(globalThis, { op: 'work', ...of(id), create: false });
            await (await this.client()).closeFile(String(file));
            return 'free';
          } catch (error) {
            if (error instanceof BmError && error.reason === 'not-found') return 'gone';
            if (isInUse(error)) return 'held';
            throw error;
          }
        },
        remove: async id => {
          await docFile(globalThis, { op: 'workRemove', ...of(id), keepMeta: false });
        },
      },
      // A document's working copy has the same kind of name
      id => id === this.historyArchive?.owner || isInSessions(id)
    );
  }

  /** At the tool's first mount: the session's document again, or a new one */
  start(): void {
    if (this.started || this.retired) return;
    this.started = true;
    // One document per page: an older one in this page retires
    claimPage(this);
    if (this.host === 'desktop') {
      window.addEventListener('pagehide', () => {
        void this.releaseHistoryArchive().catch(() => undefined);
      });
      this.unregisterClose = registerBeforeClose(
        async () => {
          flushShownSheet();
          await this.flush(true);
          await flushHostStorage();
        },
        // The changes made during a save are written once it ends
        () => useDocStore.getState().busy === 'saving'
      );
    } else if (this.host === 'web') {
      // Local storage can keep a clean file's view synchronously when the page goes away.
      const onPageHide = () => {
        if (this.loading || this.reopenSession || this.hostOff) return;
        const key = this.sessionViewFile();
        if (!key) return;
        flushShownSheet();
        if (this.viewTimer === null) return;
        this.cancelViewWrite();
        this.keepSessionView(key);
      };
      window.addEventListener('pagehide', onPageHide);
      this.unregisterClose = () => window.removeEventListener('pagehide', onPageHide);
    }
    // Real changes mark the document. Looking around only updates its view and offers Save.
    useSheetStore.subscribe((state, previous) => {
      if (!isOpen() && state.viewport !== previous.viewport && state.loads === previous.loads)
        this.viewChanged();
    });
    useSheetsStore.subscribe((state, previous) => {
      if (state.activeId !== previous.activeId) this.viewChanged();
    });
    if (this.host !== 'vscode') onPutAside(() => this.flush(true));
    onBeforeSwitch(flushInputs);
    onInputFlush(commitPendingTyping, typingWaits);
    onChainViewChanged(() => this.viewChanged());
    useSourceStore.subscribe((state, previous) => {
      if (state.sources !== previous.sources && !this.retired) void this.checks.compare();
    });
    useEngineStore.subscribe((state, previous) => {
      if (state.synced !== previous.synced && !this.retired) this.checks.again();
    });
    onHistoryChange((step, restored) => {
      if (this.retired || this.loading || this.waits || this.hostOff) return;
      if (restored) {
        this.revalue();
        void resolveAll();
      }
      if (step && this.host === 'vscode') {
        // A step that is open will change the document, whatever it shows now
        this.vsHistoryGlue.report({
          step: step.id,
          label: historyActionLabel(step.name).slice(0, 2048),
          dirty: isHistoryStepOpen(step) || historyDirty(),
        });
      }
      this.changed(historyDirty());
    });
    installFocusChecks(async () => {
      await Promise.all([checkLinkedDocuments(), checkSecretsFile(), checkDeviceSecrets()]);
    });
    onDocumentSecrets(isOldGone => this.changedForGood(isOldGone));
    onWritten(() => this.run(() => Promise.resolve()));
    useReplies.subscribe(({ byNode }, { byNode: before }) => {
      if (byNode !== before && !this.loading) this.replyChanged(before);
    });
    if (this.host === 'desktop') watchWordsLinks(() => this.loading > 0 || this.retired);
    if (this.host === 'vscode') {
      let tokens: string[] = [];
      useSourceStore.subscribe((state, previous) => {
        if (this.retired || state.sources === previous.sources) return;
        const next = Object.values(state.sources).flatMap(source =>
          source.vscodeFile && source.value && 'file' in source.value ? [source.vscodeFile] : []
        );
        if (next.length === tokens.length && next.every((token, i) => token === tokens[i])) return;
        tokens = next;
        void vs.request({ op: 'liveSources', tokens }).catch(error => {
          console.warn('bitsmixer: the source files could not be reported', error);
        });
      });
      void this.run(async () => {
        markLoad('doc-restore');
        try {
          await this.startVscode();
        } catch (error) {
          // The engine didn't start: the start's loader says so, with Retry, before the start ends
          if (engineIsGone(error)) reportStartFailure(error.message, isEngineOffline(error));
          throw error;
        } finally {
          // The start ends whatever the restore did: its failure says itself (the toolbar, the sheet)
          markLoad('doc-restored');
          markToolPainted();
        }
      });
      return;
    }
    // Asked now: the tool takes what waits before the restore runs
    const replaced = newDocumentWaits();
    const startFile = startFileWaits();
    void this.run(async () => {
      // A desktop host whose bindings aren't this page's (a debug build and a newer or older dev
      // server's page): its document files aren't used at all, and the sheet says why
      const match = await hostMatch(globalThis);
      if (match !== 'same') {
        this.hostOff = true;
        useDocStore.getState().set({ hostMatch: match });
        return;
      }
      // The desktop: what a page before this one held goes first (a reload left its documents
      // open in the engine; HOST.md, "A page's start"). An older host doesn't know the op
      if (this.host === 'desktop') {
        await docFile(globalThis, { op: 'page' }).catch(() => undefined);
      }
      markLoad('doc-restore');
      try {
        if (startFile === null || startFile === this.readSession()?.path)
          await this.restore(replaced);
        else await this.waitForFile(startFile);
      } catch (error) {
        this.unread = true;
        // The engine didn't start: the start's loader says so, with Retry, before the start ends
        if (engineIsGone(error)) {
          reportStartFailure(error.message, isEngineOffline(error));
          throw error;
        }
        this.fail(error);
      } finally {
        // The start ends whatever the restore did: its failure says itself (the toolbar, the sheet)
        markLoad('doc-restored');
        markToolPainted();
      }
      const { message, reopen } = useDocStore.getState();
      if (!message && !reopen) useDocStore.getState().set({ message: this.asideMessage() });
      // After `page`, which closes what a page before this one held
      if (this.host === 'desktop')
        void this.sweepArchives().catch(error =>
          console.warn('bitsmixer: the history archive sweep', error)
        );
    });
  }

  /** Never writes again: another document started in this page */
  retire(): void {
    this.retired = true;
    this.checks.stop();
    void this.releaseHistoryArchive().catch(() => undefined);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.cancelViewWrite();
    this.unregisterClose?.();
  }

  /** The session's document couldn't be read, and no other is shown yet */
  get restoreFailed(): boolean {
    return this.unread;
  }

  /** No document is open: the sheet says why (reopen-notice.tsx), or it's still being read */
  private get waits(): boolean {
    return this.reopenSession !== null || this.vsWaits;
  }

  /** Whether another document in this page replaced this one */
  get isRetired(): boolean {
    return this.retired;
  }

  /** The sheet or a source changed: written to the working copy shortly */
  changed(dirty = true): void {
    if (this.retired) return;
    // Nothing is written while the session's file waits for the user (its working copy is theirs),
    // nor to a host whose bindings aren't this page's
    if (this.loading || this.waits || this.hostOff) return;
    const doc = useDocStore.getState();
    if (doc.dirty !== dirty) doc.set({ dirty, viewChanged: doc.viewChanged });
    this.writeSoon();
  }

  /**
   * The delayed write. It closes the step under way, so while a key is held it waits as long again:
   * `timer` stays set meanwhile, for what writes at once
   */
  private writeSoon(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (isHistoryHeld()) return this.writeSoon();
      this.timer = null;
      this.writeAgain(() => this.persistRested());
    }, PERSIST_DELAY_MS);
  }

  /** A delayed write whose turn came: a key can be held by now */
  private async persistRested(): Promise<void> {
    if (!isHistoryHeld()) return this.persist();
    if (!this.timer) this.writeSoon();
  }

  /**
   * A write in its turn, made again when its engine stopped: a Cancel the web's engine can't take up
   * replaces it, or the sheet's work ends it, and a write waiting behind that work goes with it. Twice:
   * after the second stop the engine is given none of the sheet's work. A document that took this one's
   * place meanwhile isn't written
   */
  private writeAgain(write: () => Promise<void>): void {
    let doc = '';
    const again = (error: unknown) => {
      if (!(error instanceof BmError) || error.code !== 'engine-gone') throw error;
      return this.run(async () => {
        if (this.docId === doc && !this.retired) await this.persistRested();
      });
    };
    void this.run(() => {
      doc = this.docId;
      return write();
    })
      .catch(again)
      .catch(again)
      .catch(error => this.fail(error));
  }

  /**
   * The document changed in a way that no step undoes: what it keeps of its secrets is another one
   * now, or an Input became a secret. `isOldGone`: something that it had before must not stay in it
   */
  changedForGood(isOldGone: boolean): void {
    if (this.retired || this.waits || this.hostOff) return;
    markHistorySaved(undefined);
    this.changed();
    if (this.host === 'vscode') void vs.request({ op: 'unsaved' }).catch(error => this.fail(error));
    if (isOldGone) void this.leaveNothingOld();
  }

  /** A reply came for the document to keep, or one that it has is replaced or removed */
  private replyChanged(before: ReturnType<typeof useReplies.getState>['byNode']): void {
    if (this.retired || this.waits || this.hostOff) return;
    const isOn = (node: string) =>
      allSheets().some(({ nodes }) =>
        nodes.some(one => one.id === node && one.kind === 'request.http' && isSavedFor(one))
      );
    const { byNode } = useReplies.getState();
    const isOther = (node: string) => {
      const [was, is] = [before[node], byNode[node]];
      const isNew = is?.kept !== was?.kept && !!is?.kept?.toStore && !is.saved;
      return isNew || (!!was?.saved && is?.saved?.source !== was.saved.source);
    };
    const nodes = Object.keys({ ...before, ...byNode }).filter(node => isOther(node) && isOn(node));
    for (const node of nodes) this.pending.delete(before[node]?.saved?.source ?? '');
    if (!nodes.length) return;
    this.repliesChanged++;
    this.changedForGood(false);
  }

  /** *Remove the reply*: it leaves the file with the next Save. An undo's values stay as they are */
  removeReply(node: string): void {
    if (factsOf(node).saved && this.host !== 'vscode') this.saveAnew = true;
    forgetReply(node);
  }

  /** What came back may have what is a secret from now on: no file gets it, and the document's no more */
  neverSaveReply(node: string): void {
    if (factsOf(node).saved && this.host !== 'vscode') this.saveAnew = true;
    neverSave(node);
  }

  /** An Input became a secret, and every step before it is gone */
  stepsGone(): void {
    this.vsLostStep = historySequence();
  }

  /**
   * The block of the document's secrets as the nodes have them now. No other work may come between
   * this and `current()`: hence the loop at each, and not a wait for this alone
   */
  private async renewSecrets(): Promise<void> {
    if (await renewBlock()) this.saveAnew = true;
  }

  /** Looking around offers Save and keeps the view once it settles. */
  viewChanged(): void {
    if (this.retired) return;
    if (this.loading || this.reopenSession || this.hostOff || this.host === 'vscode') return;
    useDocStore.getState().set({ viewChanged: true });
    if (this.work || this.base) this.writeViewSoon();
  }

  private writeViewSoon(): void {
    this.cancelViewWrite();
    const timer = setTimeout(() => {
      this.writeAgain(async () => {
        if (this.viewTimer !== timer) return;
        if (isHistoryHeld()) this.writeViewSoon();
        else await this.persistView();
      });
    }, VIEW_PERSIST_DELAY_MS);
    this.viewTimer = timer;
  }

  private cancelViewWrite(): void {
    if (this.viewTimer !== null) clearTimeout(this.viewTimer);
    this.viewTimer = null;
  }

  private async persistView(): Promise<void> {
    if (this.viewTimer === null) return;
    this.cancelViewWrite();
    if (this.retired || this.reopenSession) return;
    const key = this.sessionViewFile();
    if (!key) {
      if (this.work) await this.persist();
      return;
    }
    this.keepSessionView(key);
  }

  private keepSessionView(key: SessionViewFile): void {
    if (bmPlace.isCleared()) return;
    try {
      const current = captureSessionView(
        key,
        this.manifest,
        useSheetsStore.getState().activeId,
        allSheets(),
        useChainsStore.getState().versions
      );
      if (current === hostStorage.getItem(bmPlace.beside)) return;
      if (current === null) this.dropSessionView();
      else hostStorage.setItem(bmPlace.beside, current);
      this.writeSession();
    } catch (error) {
      console.warn('bitsmixer: the session view was not kept', error);
    }
  }

  private sessionViewFile(): SessionViewFile | null {
    const doc = useDocStore.getState();
    if (doc.dirty) return null;
    if (this.host === 'desktop' && this.base && !this.work && doc.path) return { owner: doc.path };
    // The browser's clean copy is the cached file. Leave it intact so its manifest can identify
    // the revision the view belongs to. An unsaved copy already carries the view in its manifest.
    if (this.host === 'web' && this.work)
      return { owner: this.webSlot(), sourceStamp: this.webSourceStamp };
    return null;
  }

  private dropSessionView(): void {
    if (this.host === 'vscode') return;
    try {
      hostStorage.removeItem(bmPlace.beside);
    } catch (error) {
      console.warn('bitsmixer: the session view was not removed', error);
    }
  }

  private restoreSessionView(file: ManifestDoc, key: SessionViewFile): ManifestDoc {
    try {
      const raw = hostStorage.getItem(bmPlace.beside);
      if (raw === null) return file;
      const shown = applySessionView(key, file, raw);
      if (shown !== file) {
        return shown.chains === file.chains
          ? shown
          : resolveManifestChains(shown, { isEffectOp: op => specOf(op)?.purity === 'effect' });
      }
    } catch {
      // Bad session data can't prevent the file from opening.
    }
    this.dropSessionView();
    return file;
  }

  /**
   * Whether leaving now would lose changes: what an editor waits to commit is committed first (a
   * sheet's Input, a constant typed in a chain's definition), then a change not written yet counts
   * as one written. What the prompts before New and Open ask
   */
  unsavedChanges(): boolean {
    flushInputs();
    flushHistory();
    return useDocStore.getState().dirty;
  }

  /** Writes what's waiting now. Closing also completes pending history before checking for edits. */
  flush(closing = false): Promise<void> {
    flushInputs();
    if (closing) flushHistory();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      return this.run(() => this.persist());
    }
    return this.run(() => this.persistView());
  }

  private fail(error: unknown): void {
    console.error('bitsmixer: the document', error);
    useDocStore
      .getState()
      .set({ busy: null, progress: null, message: { kind: 'error', text: docErrorText(error) } });
  }

  // ---- loading a document into the sheet --------------------------------------------------------

  private noteMarks(
    entries: readonly Pick<BmDocEntry, 'name' | 'size' | 'crc'>[],
    doc: string
  ): void {
    const marks = this.marks.get(doc) ?? new Map<string, string>();
    for (const { name, size, crc } of entries) marks.set(name, `${size}/${crc}`);
    this.marks.set(doc, marks);
  }

  /** The entries are read from this container now; `over`: also those read from another */
  private homed(
    entries: readonly Pick<BmDocEntry, 'name' | 'size' | 'crc'>[],
    doc: string,
    over = true
  ): void {
    for (const { name } of entries) if (over || !this.homes.has(name)) this.homes.set(name, doc);
    this.noteMarks(entries, doc);
  }

  /** The engine's document that has the entry now; none once another one is shown */
  homeOf(entry: string): string | undefined {
    return this.homes.get(entry);
  }

  private embeddedValue(src: EmbeddedSourceDoc): BmInputValue | null {
    const doc = this.homes.get(src.entry);
    return doc ? embeddedValue(src, doc) : null;
  }

  /** A source's runtime from its reference: embedded and inline ones are ready (or damaged) */
  runtimeOf(ref: SourceDoc): SourceRuntime {
    if (!isKnownSourceDoc(ref)) {
      return { ref, state: 'unsupported-here', value: null, size: null, detail: 'newer' };
    }
    if (ref.kind === 'data' && ref.mode === 'inline') {
      return inlineRuntime(ref);
    }
    if (ref.mode === 'embedded') {
      const value = this.embeddedValue(ref);
      if (!value) {
        // The entry isn't in the file: damaged, or an antivirus took it (8.2)
        return { ref, state: 'error', value: null, size: ref.size, detail: 'entryMissing' };
      }
      return { ref, state: 'ready', value, size: ref.size };
    }
    return linkedRuntime(ref);
  }

  private async showOpened(manifest: ManifestDoc, viewFile?: SessionViewFile) {
    await loadChainTexts(definitionsOf(manifest));
    await this.pruneSaveDestinations(manifest);
    // A Report can be moved into a chain as soon as the document opens. Its embedded entry
    // has to be available as a portable chain source even if the Report view was never shown.
    const images = new Set(
      manifest.sheets.flatMap(sheet =>
        sheet.nodes.flatMap(node =>
          sourceReferences(node).flatMap(ref => (ref.kind === 'monitor.report' ? [ref.source] : []))
        )
      )
    );
    if (images.size) {
      const client = await this.client();
      for (const ref of manifest.sources) {
        if (images.has(ref.id) && isEmbedded(ref) && ref.size <= REPORT_IMAGE_MAX)
          await captureSource(client, this.runtimeOf(ref), ref.size).catch(() => null);
      }
    }
    this.show(manifest, true, viewFile);
  }

  private async pruneSaveDestinations(manifest: ManifestDoc) {
    const nodes = saveNodeIds(manifest);
    const pins = pinnableMonitors(manifest);
    const secrets = secretNamesOf(manifest);
    const kept = secrets.length ? [...nodes, SECRETS_KEY] : nodes;
    const doc = manifest.id;
    try {
      if (this.host === 'desktop') {
        await docFile(globalThis, {
          op: 'savePrune',
          doc,
          docPath: this.docPathNow(),
          nodes: kept,
          pins,
          secrets,
        });
      } else if (this.host === 'vscode') {
        await vs.request({ op: 'saveNodePrune', doc, nodes, pins, secrets });
      } else if (this.fileHandle && (await web.hasWebSaveDestinations(doc))) {
        const owner = await web.saveDestinationOwner(doc, this.webSlot(), this.fileHandle);
        await web.pruneWebSaveDestinations(doc, owner, kept, pins);
      }
    } catch (error) {
      console.warn('bitsmixer: the save destinations could not be pruned', error);
    }
  }

  private secretsFileHost(): SecretsFileHost {
    if (this.host === 'desktop') return onDesktop(this.docId, this.docPathNow());
    if (this.host === 'vscode') return inVscode(this.docId);
    return onWeb(() => this.saveNodeScope());
  }

  /** The document shown takes its secrets from where this host has them for it */
  private openSecrets(hasSecrets: boolean): void {
    openSecretsFile(this.secretsFileHost(), hasSecrets);
    openDeviceSecrets(this.docId, this.docPathNow(), hasSecrets);
  }

  /** Shows the sheet and its sources. Only the displayed manifest needs to open links. */
  private show(m: ManifestDoc, resolve = true, viewFile?: SessionViewFile): void {
    this.cancelViewWrite();
    sheetFit.cancel();
    this.loading++;
    try {
      this.manifest = m;
      this.unread = false;
      const shown = viewFile ? this.restoreSessionView(m, viewFile) : m;
      this.openedChains = shown.chains;
      if (!this.keepHistory) {
        clearSecrets();
        clearReplies();
        clearOwn();
        coverAllViews();
        void this.releaseHistoryArchive().catch(error => console.warn(error));
      }
      showDocumentSecrets(m.secrets, this.keepHistory);
      const whole = fromManifest(shown);
      const taken = takeReplies(whole);
      const read = { ...whole, sheets: taken.sheets, sources: taken.sources };
      const sources: Record<string, SourceRuntime> = {};
      for (const ref of read.sources) sources[ref.id] = this.runtimeOf(ref);
      // Nodes that name a source the manifest doesn't hold, or one whose entry isn't in the file:
      // they say so, and are written as read
      this.absentAtOpen = new Set(
        read.sheets
          .flatMap(sh => sourcesNamed(sh.nodes))
          .map(n => n.source)
          .filter(id => !sources[id] || sources[id].detail === 'entryMissing')
      );
      this.absentEntries = new Set(
        read.sources.flatMap(ref =>
          isEmbedded(ref) && sources[ref.id].detail === 'entryMissing' ? ref.entry : []
        )
      );
      this.checks.begin(whole.sources.filter(isEmbedded), this.keepHistory);
      useSourceStore.getState().replaceAll(sources);
      useChainsStore.getState().loadRead(read.chains);
      setVariables(read.variables);
      useSheetsStore.getState().loadAll(read.sheets, read.activeSheet);
      this.showReplies(taken);
      if (!this.keepHistory) {
        this.openSecrets(secretNamesOf(shown).length > 0);
      }
      if (shown !== m) useDocStore.getState().set({ viewChanged: true });
      if (useDocStore.getState().dirty) markHistorySaved(undefined);
      this.pending.clear();
    } finally {
      this.loading--;
    }
    if (resolve) void resolveAll();
    followWordsLinks(this.host === 'desktop');
  }

  /** The replies of the document that was read, in the place of those its Requests had */
  private showReplies({ sheets, replies }: TakenReplies<DocSheet>): void {
    for (const node of sheets.flatMap(({ nodes }) => nodes)) {
      if (node.kind !== 'request.http') continue;
      const reply = replies.get(node.id);
      const { sending, error, saved, kept } = factsOf(node.id);
      if (!reply && !saved && !kept) continue;
      setFacts(node.id, {
        ...(sending && { sending }),
        ...(error && { error }),
        ...(reply && { saved: savedReply(reply, ref => this.runtimeOf(ref)) }),
      });
    }
    // In its turn, as a write moves the entries
    if (replies.size)
      void this.run(() => readReplies(() => this.client())).catch((error: unknown) =>
        console.warn('bitsmixer: the replies', error)
      );
  }

  /** The embedded sources read from the containers they are in now */
  private revalue(): void {
    const store = useSourceStore.getState();
    for (const [id, s] of Object.entries(store.sources)) {
      if (!isEmbedded(s.ref) || this.pending.has(id)) continue;
      // One that no container has yet still holds its own bytes
      const own = s.value && !('entry' in s.value) ? s.value : null;
      const value = this.embeddedValue(s.ref) ?? own;
      if (JSON.stringify(value) !== JSON.stringify(s.value)) {
        store.patch(
          id,
          value
            ? { value, state: 'ready' }
            : { value: null, state: 'error', detail: 'entryMissing' }
        );
      }
    }
    for (const { node, source, runtime } of allReplies()) {
      const { ref, value } = runtime;
      if (!isEmbedded(ref) || this.pending.has(source)) continue;
      const own = value && !('entry' in value) ? value : null;
      const now = this.embeddedValue(ref) ?? own;
      if (JSON.stringify(now) !== JSON.stringify(value))
        this.withoutEdits(() => putReply(node, { ...this.runtimeOf(ref), value: now }));
    }
  }

  /**
   * Closes a container and its file, unless `keepFile` is that file: the desktop's host answers a
   * second open of a file it holds with the same file id, so the container that replaces this one
   * may read the same file (an Open of the document already open). `leaving`: another document is
   * shown, so what the engine still has of this one's sheet lets go of the file as well
   */
  private async closeContainer(
    c: Container | null,
    keepFile?: string,
    leaving = false
  ): Promise<void> {
    if (!c) return;
    try {
      const client = await this.client();
      try {
        await client.docClose(c.doc, leaving);
      } finally {
        // Left open, the browser would refuse the file to every later open of this page
        if (c.file !== keepFile) await client.closeFile(c.file);
      }
    } catch (error) {
      console.warn('bitsmixer: closing a container', error);
    }
    for (const [entry, doc] of [...this.homes]) if (doc === c.doc) this.homes.delete(entry);
    this.marks.delete(c.doc);
  }

  // ---- the working copy ------------------------------------------------------------------------

  /** The web: the open document's slot (its id's own until a file gave it another) */
  private webSlot(): string {
    return this.slot || this.docId;
  }

  saveNodeScope() {
    return {
      doc: this.docId,
      path: this.docPathNow(),
      slot: this.webSlot(),
      file: this.fileHandle,
    };
  }

  /** The desktop: the open document's file ("" when it has none yet) */
  private docPathNow(): string {
    return useDocStore.getState().path ?? '';
  }

  /**
   * Opens a writable file for a container: the desktop's host, or an OPFS handle on the web. The
   * desktop's is the working copy of `owner`'s file (the open document's by default)
   */
  private async workFile(create: boolean, owner = this.docPathNow()): Promise<string | null> {
    const client = await this.client();
    if (this.host === 'vscode') {
      // A working copy of its own per generation: a backup in flight reads the old one's bytes
      if (create) {
        this.vsWorkGen = randomSeed().slice(0, 16);
        this.vsWorkName = `work-${this.vsWorkGen}${BITSMIXER_EXTENSION}`;
      }
      if (!this.vsWorkName) return null;
      const h = await web.editorHandle(this.vsWorkName, create);
      if (!h) return null;
      return (await client.openFile(h, { writable: true })).file;
    }
    if (this.host === 'desktop') {
      this.noted = null;
      try {
        const r = await docFile(globalThis, {
          op: 'work',
          doc: this.docId,
          docPath: owner,
          create,
        });
        this.workOwner = owner;
        if (!create) this.noted = typeof r.mark === 'string' ? r.mark : null;
        return String(r.file);
      } catch (error) {
        if (!create && error instanceof BmError && error.reason === 'not-found') return null;
        throw error;
      }
    }
    const h = await web.workHandle(this.webSlot(), create);
    if (!h) return null;
    return (await client.openFile(h, { writable: true })).file;
  }

  /** `isWriting`: its file is being written, and nobody knows yet as what */
  private async noteWork(isWriting = false): Promise<void> {
    if (this.host !== 'desktop') return;
    const d = useDocStore.getState();
    await docFile(globalThis, {
      op: 'workMeta',
      doc: this.docId,
      meta: {
        name: d.name,
        ...(d.path ? { path: d.path } : {}),
        ...(d.path && this.fileWas && !isWriting ? { mark: this.fileWas } : {}),
      },
    });
  }

  /** The working copy goes (its file's only, never a copy's); `keepNote`: the desktop's note */
  private async removeWork(keepNote: boolean): Promise<void> {
    const w = this.work;
    this.work = null;
    await this.closeContainer(w);
    await this.removeWorkFile(
      { doc: this.docId, owner: w ? this.workOwner : this.docPathNow(), slot: this.webSlot() },
      keepNote
    );
    if (this.host === 'web') this.slotDirty = false;
  }

  /** `of`: whose working copy, by the desktop's name for it and the web's */
  private async removeWorkFile(
    of: { doc: string; owner: string; slot: string },
    keepNote: boolean
  ): Promise<void> {
    if (this.host === 'desktop') {
      if (!of.owner) bmPlace.forgetLeft(of.doc);
      await docFile(globalThis, {
        op: 'workRemove',
        doc: of.doc,
        docPath: of.owner,
        keepMeta: keepNote,
      });
    } else if (this.host === 'vscode') {
      if (this.vsWorkName) {
        vs.unserve(this.vsWorkName);
        await web.removeEditorEntry(this.vsWorkName);
      }
      this.vsWorkName = '';
      this.vsWorkSize = 0;
      await this.vsDropOldWork();
    } else {
      // The slot's working copy only; its handle stays, so its file's next Open takes this slot.
      // Marked first: one that can't be removed holds nothing to be shown again
      await web.setSlotDirty(of.slot, false);
      await web.removeEntry(web.workName(of.slot));
    }
  }

  // ---- another document in the place of the open one ------------------------------------------

  private hold(): HeldDocument {
    const { base, work, workOwner, slot, slotDirty, fileHandle, webSourceStamp } = this;
    const { manifest, openedChains, example, reopenSession, unread, saveAnew } = this;
    const { absentAtOpen, absentEntries, fileWas, readAs } = this;
    const shown: Partial<DocState> = { ...useDocStore.getState() };
    delete shown.set;
    return {
      fields: {
        ...{ base, work, workOwner, slot, slotDirty, fileHandle, webSourceStamp },
        ...{ manifest, openedChains, example, reopenSession, unread, saveAnew },
        ...{ absentAtOpen, absentEntries, fileWas, readAs },
      },
      homes: [...this.homes],
      checks: this.checks.held(),
      shown,
    };
  }

  /**
   * Shows another document in the place of the open one: `change` sets it and shows it. When that
   * fails, the open one is as it was, its containers open. The one that was open, for `letGo` once
   * the other is shown
   */
  private async inPlace(change: () => Promise<void> | void): Promise<HeldDocument> {
    const before = this.hold();
    this.base = null;
    this.work = null;
    this.saveAnew = false;
    this.fileWas = null;
    this.readAs = null;
    this.homes.clear();
    try {
      await change();
    } catch (error) {
      Object.assign(this, before.fields);
      this.homes.clear();
      for (const [entry, doc] of before.homes) this.homes.set(entry, doc);
      this.checks.restore(before.checks);
      useDocStore.getState().set(before.shown);
      // What waited to be written waits again
      if (before.shown.dirty) this.changed();
      throw error;
    }
    return before;
  }

  /**
   * The document that was open before the one shown now: its containers close, and with `discard`
   * its working copy goes. A document left without a question (a file handed over: the command
   * line, a double-click, Words' Open) keeps its working copy: its file's next open shows the
   * changes again (the desktop's openPath; the web's openFile by its slot). Nothing here fails the
   * open: the other document is shown already. `file`: the one that the document shown reads too;
   * `sameFile`: the document shown is this one's file again, in a slot of its own
   */
  private async letGo(
    { fields, shown }: HeldDocument,
    o: { discard: boolean; file?: string; sameFile?: boolean }
  ): Promise<void> {
    const { work, base, manifest, workOwner } = fields;
    await this.closeContainer(work, o.file, true);
    await this.closeContainer(base, o.file, true);
    if (!work || !(o.discard || this.host === 'vscode')) return;
    const slot = fields.slot || manifest.id;
    try {
      await this.removeWorkFile({ doc: manifest.id, owner: workOwner, slot }, !!shown.path);
      if (this.host === 'web' && o.sameFile) await web.forgetSlot(slot);
    } catch (error) {
      console.warn('bitsmixer: the working copy of the document that was open', error);
    }
  }

  /** What waits to be written of a document whose changes the user discarded isn't written */
  private dropWaiting(): void {
    flushInputs();
    flushHistory();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.cancelViewWrite();
  }

  /**
   * The manifest of what's on screen now, and the entries it still needs written. `fold`: which
   * patches are written applied into a new entry, those due (`foldDue`) or all (a save)
   */
  private current(
    fold: 'due' | 'all' = 'due',
    target: 'save' | 'work' = 'work',
    path = useDocStore.getState().path
  ): { manifest: ManifestDoc; add: BmDocAdd[] } {
    const sources = useSourceStore.getState().sources;
    const guarded = this.guard(target);
    this.withoutEdits(() => nameReplies(id => this.nextEntry(id), this.maskEmbedded()));
    const replies = [...repliesOf(guarded)].flatMap(([id, runtime]) =>
      runtime ? [[id, runtime] as const] : []
    );
    const sheets = withReplies(withNumbersNow(guarded, path));
    if (target === 'save') markNumbersSaved();
    const add: BmDocAdd[] = [];
    const refs: SourceDoc[] = [];
    const { activeId } = useSheetsStore.getState();
    // What no node uses stays in the page, for undo, and out of the file
    const isUsed =
      target === 'save' ? sourceUse(toManifest(this.manifest, sheets, activeId, [])) : () => true;
    for (const [id, s] of [...Object.entries(sources), ...replies]) {
      // An open chain definition's own constants are its own, never the document's
      if (isScopedSource(id) || (isKnownSourceDoc(s.ref) && !isUsed(id))) continue;
      let ref = s.ref;
      if (isEmbedded(ref) && !this.homes.has(ref.entry) && s.value) {
        // A source's own patch is folded later; a reply's has what the file lacks of its entry
        const more = 'file' in s.value && !patchOfRef(ref).length && s.value.patch;
        const from =
          'file' in s.value
            ? { file: s.value.file, ...(more && { patch: more }) }
            : 'hex' in s.value
              ? { hex: s.value.hex }
              : null;
        if (from && this.pending.get(id)?.entry !== ref.entry)
          this.pending.set(id, {
            entry: ref.entry,
            from,
            mask: ref.masking?.seed ?? null,
          });
      }
      // Typed bytes past 4 KiB go into an entry (bitsmixer-nodes.md 2.3)
      const typed =
        isKnownSourceDoc(ref) &&
        ref.kind === 'data' &&
        ref.mode === 'inline' &&
        (s.size ?? 0) > INLINE_MAX_BYTES
          ? { ref, bytes: inlineBytes(ref) }
          : null;
      // One that can't be read now stays the text it is
      if (typed?.bytes) {
        const entry = this.nextEntry(id);
        const seed = this.maskEmbedded() ? randomSeed() : null;
        this.pending.set(id, {
          entry,
          from: { hex: bytesToHex(typed.bytes) },
          mask: seed,
          before: s.ref,
        });
        ref = typedInEntry(typed.ref, {
          size: s.size ?? 0,
          entry,
          masking: seed ? { seed } : null,
        });
      }
      // A patch over an entry, written applied into a new one (the fold)
      const patch = patchOfRef(ref);
      if (patch.length && (fold === 'all' || foldDue(patch))) {
        ref = this.fold(id, s, ref, patch) ?? ref;
      }
      refs.push(ref);
      const p = this.pending.get(id);
      const isWaiting = p && (p.before === s.ref || (isEmbedded(ref) && p.entry === ref.entry));
      // The source of a copied node names the entry of the one it was copied from
      if (isWaiting && !add.some(entry => entry.name === p.entry))
        add.push({ name: p.entry, from: p.from, mask: p.mask });
    }
    const manifest = toManifest(this.manifest, sheets, activeId, refs);
    const chains = chainsForManifest(this.openedChains);
    if (chains) manifest.chains = chains;
    else delete manifest.chains;
    putVariables(manifest);
    withSecrets(manifest);
    if (target === 'save') {
      this.savedSecrets = secretsBlock();
      this.savedReplies = this.repliesChanged;
    }
    return { manifest, add };
  }

  /**
   * What a save made now would hold, for a reader outside the page (an agent's server): nothing is
   * written, folded or made for it. A source that no node uses is in it too: an agent's change
   * comes back as the whole document, and what isn't there would go from the page. The entries are
   * read where they are, in the containers open here or in the file one is still to be copied from;
   * `files`: the engine's ids of those
   */
  copyNow(): { content: string; entries: Record<string, EntryPlace>; files: string[] } {
    const containers = new Map(
      [this.base, this.work, this.historyArchive?.container].flatMap(one =>
        one ? [[one.doc, one.file] as const] : []
      )
    );
    const entries: Record<string, EntryPlace> = {};
    const refs: SourceDoc[] = [];
    // One that isn't in a container yet is in the next copy
    const replies = new Map(
      [...repliesOf(allSheets())].filter(
        ([, runtime]) => !runtime || !isEmbedded(runtime.ref) || this.homes.has(runtime.ref.entry)
      )
    );
    const sources = [...Object.entries(useSourceStore.getState().sources), ...replies];
    for (const [id, runtime] of sources) {
      if (!runtime || isScopedSource(id)) continue;
      const { ref, value } = runtime;
      refs.push(ref);
      if (!isEmbedded(ref)) continue;
      const home = this.homes.get(ref.entry);
      const container = containers.get(home ?? '');
      const mark = this.marks.get(home ?? '')?.get(ref.entry);
      if (container) entries[ref.entry] = { container, ...(mark ? { mark } : {}) };
      else if (value && 'file' in value) entries[ref.entry] = { file: value.file };
      else if (value && 'hex' in value) entries[ref.entry] = { hex: value.hex };
      // Between two containers, as in a save: named by its old one, which the host knows no file of,
      // so the copy is asked for again rather than read without the entry
      else if (home) entries[ref.entry] = { container: home };
    }
    const manifest = toManifest(
      this.manifest,
      withReplies(withNumbersNow(allSheets(), useDocStore.getState().path), id => replies.has(id)),
      useSheetsStore.getState().activeId,
      refs
    );
    const chains = chainsForManifest(this.openedChains);
    if (chains) manifest.chains = chains;
    else delete manifest.chains;
    putVariables(manifest);
    withSecrets(manifest);
    const files = Object.values(entries).flatMap(place =>
      'container' in place ? [place.container] : 'file' in place ? [place.file] : []
    );
    return { content: serializeManifest(manifest), entries, files: [...new Set(files)] };
  }

  /**
   * The fold of a source's patch (DOCUMENT.md, "The patch"): the engine writes the base with the
   * patch applied into a new entry, which the source then names with no patch. The engine takes at
   * most 1 MiB of a patch's bytes at once, so a larger patch is folded in steps: its first MiB now,
   * the rest kept as a patch over the new entry for the next write. The base is what the engine
   * reads now: the entry, or the picked file it isn't copied from yet.
   */
  private fold(
    id: string,
    s: SourceRuntime,
    ref: SourceDoc,
    patch: PatchPiece[]
  ): SourceDoc | null {
    const v = s.value;
    let base: { doc: string; entry: string; mask: string | null } | { file: string } | null = null;
    if (v && 'entry' in v)
      base = { doc: v.entry.doc, entry: v.entry.name, mask: v.entry.mask ?? null };
    else if (v && 'file' in v) base = { file: v.file };
    if (!base || !isEmbedded(ref)) return null;
    const { first, rest } = splitPatch(patch, PATCH_MAX_BYTES);
    const entry = this.nextEntry(id);
    const seed = this.maskEmbedded() ? randomSeed() : null;
    const { content: _content, ...kept } = ref as EmbeddedSourceDoc & { content?: unknown };
    void _content;
    const next = refWithPatch(
      { ...kept, entry, masking: seed ? { seed } : null } as SourceDoc,
      rest,
      ref.size
    );
    this.pending.set(id, { entry, from: { ...base, patch: first }, mask: seed, before: s.ref });
    return next;
  }

  /**
   * The save's guard: no node of any sheet may name a source the document doesn't
   * hold (but those that did when it was opened), so a fault never reaches the working copy or the
   * file. The sheets, as they are now
   */
  private guard(target: 'save' | 'work'): DocSheet[] {
    const sheets = allSheets();
    const held = new Set(Object.keys(useSourceStore.getState().sources));
    const lost = [
      ...lostValues(sheets, held, this.absentAtOpen),
      ...lostChainValues(
        useChainsStore.getState().edited
          ? chainReadOf(useChainsStore.getState().versions)
          : chainsOf(this.openedChains)
      ),
    ];
    if (lost.length) throw new LostValueError(lost, target);
    return sheets;
  }

  /** Whether any source still has a patch (a save folds them all first) */
  private hasPatches(): boolean {
    return Object.values(useSourceStore.getState().sources).some(s => patchOfRef(s.ref).length > 0);
  }

  /**
   * Before a save: the editors' waiting edits committed, and every patch folded into an entry of
   * the working copy (in steps for one past 1 MiB), so the saved file has none
   */
  private async foldAll(): Promise<void> {
    flushInputs();
    await this.checks.compare();
    const patches = () =>
      JSON.stringify(Object.values(useSourceStore.getState().sources).map(s => patchOfRef(s.ref)));
    for (let k = 0; k < 64 && this.hasPatches(); k++) {
      const before = patches();
      await this.persist('all');
      // Nothing written (no working copy here, the session waiting on the user): no use again
      if (patches() === before) break;
    }
  }

  /** Every patch folded now: Save the data as a file reads an entry whole */
  foldPatches(): Promise<void> {
    return this.run(() => this.foldAll());
  }

  /**
   * A new entry's name for a source: `sources/<id>/<n>.bin`, n past every entry of it the
   * containers or the pending writes have, or that the document's file had: what was found out of
   * those is kept by their names. An entry is written once: a re-embed is a new one.
   */
  private nextEntry(sourceId: string): string {
    const re = new RegExp(`^sources/${sourceId.replace(/[.]/g, '\\.')}/(\\d+)\\.bin$`);
    let n = 0;
    const names = [
      ...this.homes.keys(),
      ...historyEntries(),
      ...this.checks.names(),
      ...[...this.pending.values()].map(p => p.entry),
    ];
    for (const s of this.manifest.sources) if (isEmbedded(s)) names.push(s.entry);
    for (const name of names) {
      const m = re.exec(name);
      if (m) n = Math.max(n, Number(m[1]));
    }
    return `sources/${sourceId}/${n + 1}.bin`;
  }

  maskEmbedded(): boolean {
    return this.manifest.masking?.embedded !== false;
  }

  /** Writes the sheet and new entries into the working copy (made at the first change) */
  private async persist(fold: 'due' | 'all' = 'due'): Promise<void> {
    if (this.waits || this.retired) return;
    // An Input's edit waiting on its delay goes in first: a fold reads the patch it makes
    flushInputs();
    flushHistory();
    // The guard before anything is made: a refused write leaves no empty working copy behind
    this.guard('work');
    const client = await this.client();
    if (!this.work) {
      const file = await this.workFile(true);
      if (!file) return;
      const doc = this.nextId('work');
      try {
        await client.docCreate(doc, file);
      } catch (error) {
        // Left open, it would refuse the next write's open of the same file
        await client.closeFile(file).catch(() => undefined);
        throw error;
      }
      this.work = { doc, file, writable: true };
      await this.noteWork();
    }
    // This write takes the latest view along with the edits.
    this.cancelViewWrite();
    await this.checks.compare();
    while (isBlockOld()) await this.renewSecrets();
    const { manifest, add } = this.current(fold);
    const archive = this.historyArchive?.container.doc;
    if (archive) {
      for (const source of manifest.sources.filter(isEmbedded)) {
        if (
          this.homes.get(source.entry) === archive &&
          !add.some(entry => entry.name === source.entry)
        )
          add.push({ name: source.entry, from: { doc: archive, entry: source.entry } });
      }
    }
    const t0 = performance.now();
    const written = serializeManifest(this.workManifest(manifest));
    const r = await client.docSave(this.work.doc, { manifest: written, add });
    this.manifest = manifest;
    this.dropSessionView();
    for (const a of add) this.homes.set(a.name, this.work.doc);
    this.noteMarks(r.entries, this.work.doc);
    if (this.host === 'vscode') this.vsServeWork(r.fileSize);
    this.applyWritten(add, r.entries);
    useDocStore.getState().set({
      lastWrite: {
        to: 'work',
        bytes: r.written,
        ms: Math.round((performance.now() - t0) * 10) / 10,
      },
    });
    this.writeSession();
    // A patch past 1 MiB is folded in steps: what's left of it, still due, goes at the next write
    const folded = add.some(a => 'patch' in a.from);
    if (
      folded &&
      Object.values(useSourceStore.getState().sources).some(s => foldDue(patchOfRef(s.ref)))
    ) {
      this.changed(historyDirty());
    }
  }

  private workManifest(manifest: ManifestDoc): ManifestDoc {
    // VS Code: the working copy is the backup, so it names the file its other entries are in
    // (VSCODE.md, "Backups"); the field never reaches the user's file (`current()` drops it)
    if (this.host === 'vscode') return { ...manifest, vscodeBase: this.vsBase } as ManifestDoc;
    const work: WorkManifest = this.saveAnew ? { ...manifest, saveAnew: true } : manifest;
    return work;
  }

  /** A working copy's manifest as the document has it, once it's the open one's */
  private fromWork(manifest: ManifestDoc): ManifestDoc {
    const { saveAnew, ...rest }: WorkManifest = manifest;
    this.saveAnew = saveAnew === true;
    // The window may have ended before the working copy was written anew
    if (this.saveAnew) void this.leaveNothingOld();
    return rest;
  }

  /**
   * What was taken out of the sheet is to be nowhere any more: it leaves the working copy now, and
   * the file with the next Save. The sheet, its sources and its history no longer have it. What
   * goes wrong is said here. On the web the working copy has it until that Save, which makes another
   */
  leaveNothingOld(): Promise<void> {
    return this.run(async () => {
      if (this.waits || this.retired) return;
      // VS Code's files are written whole at each Save
      this.saveAnew = this.host !== 'vscode';
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      await this.persist();
      if (this.host === 'web') return;
      await this.releaseHistoryArchive();
      const anew = this.host === 'vscode' ? this.vsWorkAnew() : this.workAnew();
      await anew.catch((error: unknown) =>
        console.warn('bitsmixer: the working copy goes with the next Save only', error)
      );
    }).catch((error: unknown) => this.fail(error));
  }

  /**
   * The working copy written anew, without what nothing uses any more. It is replaced in one step,
   * and what replaces it has all changes: a window that ends at any moment loses none
   */
  private async workAnew(): Promise<void> {
    const { work, workOwner: docPath } = this;
    if (!work) return;
    const client = await this.client();
    const of = { op: 'work', doc: this.docId, docPath };
    const names = (await client.docInfo(work.doc)).entries.map(({ name }) => name);
    const manifest = serializeManifest(this.workManifest(this.manifest));
    const drop = unreferencedEntries(names, this.manifest);
    const out = this.nextId('out');
    await fillOwn(of, work.file, async (_, file) => {
      await client.docCompact(work.doc, out, file, { manifest, drop });
      await client.docClose(out);
    });
    const file = String((await this.openWritten({ ...of, create: false })).file);
    const doc = this.nextId('work');
    const { entries } = await client.docOpen(doc, file, true);
    this.work = { doc, file, writable: true };
    this.homed(entries, doc);
    this.revalue();
    await this.closeContainer(work);
  }

  /** A backup reads the working copy as it's there, which has `size` bytes now */
  private vsServeWork(size: number): void {
    this.vsWorkSize = size;
    const name = this.vsWorkName;
    vs.serve(name, async () => {
      const h = await web.editorHandle(name, false);
      if (!h) throw new Error(`${name} is gone`);
      return h.getFile();
    });
  }

  /**
   * VS Code: another working copy in the place of this one, without what nothing uses any more. The
   * next backup is of another generation, so it starts a file of its own, and the one before goes
   */
  private async vsWorkAnew(): Promise<void> {
    const { work, vsWorkName: name, vsWorkGen: gen } = this;
    if (!work) return;
    const client = await this.client();
    const names = (await client.docInfo(work.doc)).entries.map(entry => entry.name);
    const into: Container = { doc: this.nextId('work'), file: '', writable: true };
    try {
      into.file = (await this.workFile(true)) ?? '';
      const { entries, fileSize } = await client.docCompact(work.doc, into.doc, into.file, {
        manifest: serializeManifest(this.workManifest(this.manifest)),
        drop: unreferencedEntries(names, this.manifest),
      });
      this.work = into;
      this.homed(entries, into.doc);
      this.revalue();
      this.vsServeWork(fileSize);
    } catch (error) {
      const made = this.vsWorkName;
      Object.assign(this, { vsWorkName: name, vsWorkGen: gen });
      if (into.file) await client.closeFile(into.file).catch(() => undefined);
      if (made !== name) await web.removeEditorEntry(made);
      throw error;
    }
    await this.closeContainer(work);
    // One that is on its way to a backup is read to its end
    this.vsOldWork.push(name);
  }

  private async vsDropOldWork(): Promise<void> {
    for (const name of this.vsOldWork.splice(0)) {
      vs.unserve(name);
      await web.removeEditorEntry(name);
    }
  }

  /**
   * The web's working copy, which stays after a Save, written anew in its place once the user's file
   * has everything
   */
  private async webWorkAnew(): Promise<void> {
    if (!this.saveAnew || !this.work) return;
    this.saveAnew = false;
    await this.persist();
    const { work } = this;
    const client = await this.client();
    const names = (await client.docInfo(work.doc)).entries.map(({ name }) => name);
    const manifest = serializeManifest(this.manifest);
    const drop = unreferencedEntries(names, this.manifest);
    const scratch = `${this.docId}.save.${Date.now()}.bitsmixer.bineye`;
    const through: Container = { doc: this.nextId('out'), file: '', writable: true };
    try {
      const h = await web.scratchHandle(scratch);
      through.file = (await client.openFile(h, { writable: true })).file;
      await client.docCompact(work.doc, through.doc, through.file, { manifest, drop });
      this.homed((await client.docInfo(through.doc)).entries, through.doc);
      this.revalue();
      this.work = through;
      await this.closeContainer(work, work.file);
      const again: Container = { doc: this.nextId('work'), file: work.file, writable: true };
      await client.docCompact(through.doc, again.doc, again.file, { manifest });
      this.homed((await client.docInfo(again.doc)).entries, again.doc);
      this.revalue();
      this.work = again;
      await this.closeContainer(through);
    } finally {
      // Still the working copy where the second step failed
      if (this.work !== through) await web.removeEntry(scratch);
    }
  }

  /** What a Save on the web leaves in the browser */
  private async tidyWebWork(): Promise<void> {
    await this.webWorkAnew().catch((error: unknown) => {
      this.saveAnew = true;
      console.warn('bitsmixer: the browser’s copy is not written anew', error);
    });
  }

  /** Sources whose bytes just went into an entry: they read from it now, with their hash */
  private applyWritten(add: BmDocAdd[], written: { name: string; blake3?: string }[]): void {
    const store = useSourceStore.getState();
    const replies = new Map(allReplies().map(reply => [reply.source, reply]));
    for (const [id, p] of [...this.pending]) {
      if (!add.some(a => a.name === p.entry)) continue;
      this.pending.delete(id);
      const reply = replies.get(id);
      const s = reply?.runtime ?? store.sources[id];
      if (!s) continue;
      const w = written.find(e => e.name === p.entry);
      let ref: SourceDoc;
      if (isEmbedded(s.ref) && s.ref.entry === p.entry) {
        // The source names the entry already (a file embedded): its own reference, with the edits
        // made since
        ref = s.ref;
      } else if (p.before === undefined || s.ref === p.before) {
        // Moved into the entry by this write (typed bytes past 4 KiB, a fold)
        ref = this.manifest.sources.find(x => x.id === id) ?? s.ref;
      } else {
        // Changed while it was written (an edit): it keeps its own, the next write sees to it
        continue;
      }
      const withHash = w?.blake3 && isEmbedded(ref) ? { ...ref, content: w.blake3 } : ref;
      if (withHash !== ref) {
        this.manifest = {
          ...this.manifest,
          sources: this.manifest.sources.map(x => (x.id === id ? withHash : x)),
        };
      }
      const value = isEmbedded(withHash) ? this.embeddedValue(withHash) : s.value;
      const next: SourceRuntime = { ...s, ref: withHash, value, state: value ? 'ready' : s.state };
      rewriteHistorySource(s.ref, next);
      this.loading++;
      try {
        if (reply) putReply(reply.node, next);
        else store.put(id, next);
      } finally {
        this.loading--;
      }
      // The picked file it was copied from stays open for the session: the client's replay
      // after an engine restart sends the edits since the graph's load, and the first of them
      // still name it (UI.md, "The client's lifetime")
    }
  }

  /** The source's value is this damaged one of the file's (entry-checks.ts) */
  private readAgain({ ref }: SourceRuntime, damaged: EmbeddedSourceDoc): void {
    const store = useSourceStore.getState();
    if (store.sources[ref.id]?.ref !== ref || !isKnownSourceDoc(ref) || ref.kind !== 'data') return;
    const { entry, size, masking, content } = damaged;
    const stored = { entry, size, masking, ...(content !== undefined && { content }) };
    const { content: _new, ...own } = isEmbedded(ref) ? ref : typedInEntry(ref, stored);
    void _new;
    const next = this.runtimeOf(refWithPatch({ ...own, ...stored }, [], size));
    this.pending.delete(ref.id);
    rewriteHistorySource(ref, next);
    this.withoutEdits(() => store.put(ref.id, next));
    this.changed(historyDirty());
  }

  // ---- embedding a picked file -------------------------------------------------------------------

  /**
   * A file the engine has open (`file`) becomes an embedded source of the document: its bytes go
   * into the working copy at the next write, by the engine. Until then it reads from the file.
   */
  embedFile(
    sourceId: string,
    file: string,
    name: string,
    size: number,
    kind: 'file' | 'data'
  ): SourceRuntime {
    const seed = this.maskEmbedded() ? randomSeed() : null;
    const entry = this.nextEntry(sourceId);
    this.pending.set(sourceId, { entry, from: { file }, mask: seed });
    const ref: SourceDoc =
      kind === 'file'
        ? {
            id: sourceId,
            kind: 'file',
            kindVersion: 1,
            mode: 'embedded',
            name,
            size,
            entry,
            masking: seed ? { seed } : null,
          }
        : {
            id: sourceId,
            kind: 'data',
            kindVersion: 1,
            mode: 'embedded',
            name,
            size,
            entry,
            masking: seed ? { seed } : null,
          };
    return { ref, state: 'ready', value: { file }, size, file };
  }

  /** Received bytes use the same embedded entry and masking rules as a picked file. */
  embedBytes(id: string, name: string, bytes: Uint8Array): SourceRuntime {
    const seed = this.maskEmbedded() ? randomSeed() : null;
    const entry = this.nextEntry(id);
    const hex = bytesToHex(bytes);
    const size = bytes.length;
    const ref: SourceDoc = {
      id,
      kind: 'data',
      kindVersion: 1,
      mode: 'embedded',
      name,
      size,
      entry,
      masking: seed ? { seed } : null,
    };
    return { ref, state: 'ready', value: { hex }, size };
  }

  /** Drops a waiting embed (the source was replaced before it was written) */
  forget(sourceId: string): void {
    this.pending.delete(sourceId);
  }

  // ---- restore, new, open ------------------------------------------------------------------------

  /**
   * The command line's file comes next. The session's document isn't opened for it: another window
   * may be opening that one at this moment, and only one of them gets it. Nothing is written until
   * the file is there
   */
  private async waitForFile(path: string): Promise<void> {
    const session = this.readSession();
    useStartStore.getState().setDocumentName(baseName(path));
    await this.reset(createManifest(), false);
    this.reopenSession = session;
    // One that doesn't start is the start's failure, with its Retry
    await this.client();
  }

  /** `replaced`: a new document or an example takes the place of what this opens at once */
  private async restore(replaced = false): Promise<void> {
    const session = this.readSession();
    try {
      await this.restoreSession(session, replaced);
    } catch (error) {
      if (!session) throw error;
      // It stays the session's, and nothing is written, until the user decides
      await this.reopenFailed(session, error, session.dirty !== false);
      if (engineIsGone(error)) throw error;
      console.error('bitsmixer: the document', error);
    }
  }

  private async restoreSession(session: Session | null, replaced: boolean): Promise<void> {
    this.reopenSession = null;
    useDocStore.getState().set({ reopen: null });
    // A large Input's edits are a patch over its entry. Development builds wrote them into files
    // of the origin's (`edit-*.bin`): this sweep removes any left in a user's origin, and goes
    // with BitsMixer's first release (no released build ever wrote them)
    if (this.host === 'web') await web.sweepEdits().catch(() => undefined);
    if (this.host === 'web') await web.sweepExports().catch(() => undefined);
    if (this.host === 'web') await web.sweepPicked().catch(() => undefined);
    if (!session) {
      await this.reset(createManifest());
      return;
    }
    useDocStore.getState().set({ isNew: session.isNew === true });
    // The start's loader: "Opening <document>"
    useStartStore.getState().setDocumentName(session.name);
    useDocStore.getState().set({ busy: 'opening' });
    try {
      this.manifest = { ...createManifest(session.docId) };
      // The web: the session's slot, its file's; a record from before names none
      this.slot = this.host === 'web' ? (session.slot ?? session.docId) : '';
      this.slotDirty = null;
      const client = await this.client();
      // The session's file's own working copy: never one of a copy of it (the same id)
      let workFile: string | null;
      try {
        workFile = await this.workFile(false, session.path ?? '');
      } catch (error) {
        // Another BinEye window (or tab) has the document open, and holds its working copy: a
        // new sheet here, never the other's working copy
        if (isInUse(error)) return await this.lastInUse(error, 'work');
        // Anything else: the session waits for the user, its working copy kept
        if (this.host === 'desktop' && session.path) {
          await this.reopenFailed(session, keptUnread(error), true);
          return;
        }
        throw session.dirty === false ? error : keptUnread(error);
      }
      let shown = false;
      if (workFile) {
        const doc = this.nextId('work');
        try {
          const r = await client.docOpen(doc, workFile, true);
          const parsed = parseManifest(r.manifest);
          if (parsed.success) {
            this.work = { doc, file: workFile, writable: true };
            this.homed(r.entries, doc);
            if (this.host === 'desktop' && session.path) {
              const base = await this.openBase(session.path, true);
              if (!base.ok) {
                if (isInUse(base.error)) return await this.lastInUse(base.error, 'document');
                // The file didn't reopen: the edits stay in the working copy, for the user
                await this.reopenFailed(session, base.error, true);
                return;
              }
            }
            if (this.host === 'web') {
              this.fileHandle = await web.getHandle(this.webSlot(), web.DOC_HANDLE);
              this.fileWas = await web.slotMark(this.webSlot());
              this.webSourceStamp = undefined;
              if (session.dirty === false && this.fileHandle) {
                try {
                  this.webSourceStamp = webFileStamp(await this.fileHandle.getFile());
                } catch {
                  // A cached copy can reopen even when the browser no longer grants file access.
                }
              }
            }
            useDocStore.getState().set({
              docId: session.docId,
              name: session.name,
              path: session.path ?? null,
              hasFile: this.host === 'desktop' ? !!this.base?.writable : !!this.fileHandle,
              savedFileBytes: null,
              // The desktop keeps a working copy only while there are changes; the web always
              // has one, and the session says whether the file has them all. One that wasn't there
              // when the session was written has changes of another window's
              dirty: session.dirty !== false || (this.host === 'desktop' && session.work === false),
              message: r.truncated
                ? { kind: 'info', text: i18n.t('tools.bitsmixer.document.recovered') }
                : null,
            });
            const viewFile = this.sessionViewFile();
            await this.showOpened(this.fromWork(parsed.manifest), viewFile ?? undefined);
            if (!viewFile) this.dropSessionView();
            shown = true;
          } else {
            await this.closeContainer({ doc, file: workFile, writable: true });
            if (parsed.error.code === 'newerVersion') throw new KeptUnread(parsed.error, true);
          }
        } catch (error) {
          console.warn('bitsmixer: the working copy', error);
          this.work = null;
          await client.closeFile(workFile).catch(() => undefined);
          // An empty working copy (a crash before its first save) or a damaged one: the file. One
          // that couldn't be read now may hold changes that nothing else has
          if (!isDamaged(error)) {
            if (this.host !== 'desktop' || !session.path)
              throw session.dirty === false ? error : keptUnread(error);
            await this.reopenFailed(session, keptUnread(error), true);
            return;
          }
        }
      }
      if (!shown && this.host === 'desktop' && session.path) {
        const base = await this.openBase(session.path, false);
        if (!base.ok) {
          if (isInUse(base.error)) return await this.lastInUse(base.error, 'document');
          // Never a new Untitled over the session: the user decides
          await this.reopenFailed(session, base.error, false);
          return;
        }
        shown = true;
      }
      if (!shown && this.host === 'web') {
        this.fileHandle = await web.getHandle(this.webSlot(), web.DOC_HANDLE);
      }
      if (!shown) {
        // Nothing to keep in an example nobody changed: drawing and running it would only delay
        // the one that replaces it
        const again = replaced ? undefined : session.example;
        const example = again ? await this.readExample(again) : null;
        await this.reset(example ?? createManifest(), true, example && again);
        // Its working copy is damaged or gone: a later start would find no more
        if (this.host === 'desktop') bmPlace.forgetLeft(session.docId);
      }
    } finally {
      useDocStore.getState().set({ busy: null });
    }
    this.writeSession();
  }

  /**
   * The session's document is open in another BinEye window (the desktop: another instance holds
   * its working copy or its file; the web: another tab's engine holds its working copy): a new,
   * untitled sheet here, said once in words. Nothing of the other's is opened, and
   * the session's record stays the other's (it isn't written until this sheet has something)
   */
  private async lastInUse(error: unknown, file: InUseFile): Promise<void> {
    await this.reset(createManifest(), false);
    this.sessionIsOthers = true;
    useDocStore.getState().set({
      message: {
        kind: 'info',
        // Windows' refusal of the document file itself may be another program's
        text: i18n.t(inUseKey(error, file, this.host === 'web' ? 'web' : 'desktop', 'last')),
      },
    });
  }

  /**
   * The desktop: the session's file again, through the host's note beside the working copy (the
   * note of that file: a copy of it has its own)
   */
  private async openBase(
    sessionPath: string,
    withWork: boolean
  ): Promise<{ ok: true } | { ok: false; error: unknown }> {
    const client = await this.client();
    let r;
    try {
      r = await docFile(globalThis, { op: 'base', doc: this.docId, docPath: sessionPath });
    } catch (error) {
      // The user's document file (the words of a refusal)
      return { ok: false, error: markDocumentFile(error) };
    }
    const doc = this.nextId('base');
    const path = typeof r.path === 'string' ? r.path : '';
    try {
      const mark = await markOf(String(r.file), path);
      const opened = await client.docOpen(doc, String(r.file), r.writable === true);
      const parsed = parseManifest(opened.manifest);
      if (!parsed.success) throw new SaidError(readError(parsed.error));
      if (parsed.manifest.id !== this.docId) {
        this.dropSessionView();
        throw new OtherDocument(path);
      }
      this.base = { doc, file: String(r.file), writable: r.writable === true };
      this.readAs = mark;
      // The unsaved changes were made over what the file was then
      this.fileWas = (withWork && this.noted) || mark;
      this.homed(opened.entries, doc, false);
      if (!withWork) {
        useDocStore.getState().set({
          docId: parsed.manifest.id,
          name: baseName(path),
          path,
          hasFile: this.base.writable,
          savedFileBytes: opened.fileSize,
          dirty: false,
        });
        await this.showOpened(parsed.manifest, { owner: sessionPath });
      }
      return { ok: true };
    } catch (error) {
      console.warn('bitsmixer: the document file', error);
      await client.docClose(doc).catch(() => undefined);
      await client.closeFile(String(r.file)).catch(() => undefined);
      return { ok: false, error };
    }
  }

  /**
   * The session's file didn't reopen, or on the web and for a document with no file its working
   * copy: the sheet says why and waits for the user
   * (Retry, Locate…, the unsaved edits, or a new sheet). The session's record and the working copy
   * stay; nothing is written meanwhile.
   */
  private async reopenFailed(session: Session, error: unknown, work: boolean): Promise<void> {
    // Changes that only a newer BinEye reads aren't asked about here, so they never go
    const hasWork = work && !(error instanceof KeptUnread && error.isNewer);
    await this.closeContainer(this.work);
    await this.closeContainer(this.base);
    this.work = null;
    this.base = null;
    this.homes.clear();
    this.reopenSession = session;
    const why = reopenReason(error, docErrorText);
    useDocStore.getState().set({
      docId: session.docId,
      name: session.name,
      path: session.path ?? null,
      hasFile: false,
      // So leaving it (New, Open) asks first when edits would go
      dirty: hasWork,
      message: null,
      reopen: {
        name: session.name,
        path: session.path ?? '',
        hasWork,
        ...why,
      },
    });
    this.show(createManifest(session.docId));
  }

  /** Retry: the session's document again (its file, and its working copy) */
  retryReopen(): Promise<void> {
    return this.run(() => (this.host === 'vscode' ? this.startVscode() : this.restore()));
  }

  /**
   * Locate…: the session's file where the user picked it (the open dialog approved it); its
   * working copy goes with it. A file that holds another document leaves the record as it was.
   */
  async locateReopen(): Promise<void> {
    const w = globalThis as unknown as Partial<DesktopBindings>;
    if (!w.showOpenDialog || !this.reopenSession) return;
    const r = await w.showOpenDialog(
      i18n.t('tools.bitsmixer.document.fileType'),
      `*${BITSMIXER_EXTENSION}`,
      // It was only taken from the app's sight, and is most likely still there
      isSandboxed && this.reopenSession.path ? folderOf(this.reopenSession.path) : undefined
    );
    if (!r.success || !r.path) return;
    const picked = r.path;
    return this.run(async () => {
      const before = this.reopenSession;
      if (!before) return;
      const moved: Session = { ...before, name: baseName(picked), path: picked };
      const mark = this.noted;
      const record = async (s: Session, from: Session) => {
        bmPlace.write(JSON.stringify(s));
        // The working copy is named by its file: it goes with the record to the file
        // picked, and back when that file holds another document
        await docFile(globalThis, {
          op: 'workMove',
          doc: s.docId,
          docPath: from.path ?? '',
          to: s.path ?? '',
        }).catch(error => console.warn('bitsmixer: the working copy did not follow', error));
        await docFile(globalThis, {
          op: 'workMeta',
          doc: s.docId,
          meta: {
            name: s.name,
            ...(s.path ? { path: s.path } : {}),
            ...(mark ? { mark } : {}),
          },
        });
      };
      await record(moved, before);
      await this.restore();
      const f = useDocStore.getState().reopen;
      if (f?.reason === 'otherDocument') {
        await record(before, moved);
        useDocStore.getState().set({
          name: before.name,
          path: before.path ?? null,
          reopen: { ...f, name: before.name, path: before.path ?? '' },
        });
      }
      if (!f) noteRecent('bitsmixer', picked);
    });
  }

  /** The unsaved edits, from the working copy, without the file: a document to save elsewhere */
  openReopenEdits(): Promise<void> {
    return this.run(async () => {
      const session = this.reopenSession;
      if (!session || !useDocStore.getState().reopen?.hasWork) return;
      const client = await this.client();
      // Without the file, the edits are a document with no file: their working copy takes the
      // id's name, so the next start finds it by the session that names no file
      let owner = session.path ?? '';
      if (this.host === 'desktop' && owner) {
        try {
          await docFile(globalThis, { op: 'workMove', doc: session.docId, docPath: owner, to: '' });
          owner = '';
        } catch (error) {
          console.warn('bitsmixer: the working copy kept its file name', error);
        }
      }
      const wf = await this.workFile(false, owner);
      if (!wf) throw new SaidError(i18n.t('tools.bitsmixer.document.reopen.noEdits'));
      const doc = this.nextId('work');
      let r;
      try {
        r = await client.docOpen(doc, wf, true);
      } catch (error) {
        await client.closeFile(wf).catch(() => undefined);
        throw error;
      }
      const parsed = parseManifest(r.manifest);
      if (!parsed.success) {
        await client.docClose(doc).catch(() => undefined);
        await client.closeFile(wf).catch(() => undefined);
        throw new SaidError(readError(parsed.error));
      }
      this.work = { doc, file: wf, writable: true };
      this.homed(r.entries, doc);
      this.reopenSession = null;
      useDocStore.getState().set({ isNew: false });
      useDocStore.getState().set({
        reopen: null,
        docId: session.docId,
        name: session.name,
        path: null,
        hasFile: false,
        dirty: true,
        message: null,
      });
      await this.showOpened(parsed.manifest);
      await this.noteWork().catch(() => undefined);
      this.writeSession();
    });
  }

  /** The document that waits, now (`waitingRecord`); the user gave up the open one's changes */
  openWaiting(waiting: string): Promise<void> {
    return this.run(async () => {
      const record = waitingRecord(waiting);
      // Another window has it by now
      if (record === null) {
        const text = i18n.t('tools.bitsmixer.document.failed.inUse');
        return useDocStore.getState().set({ message: { kind: 'error', text } });
      }
      this.dropWaiting();
      await this.reset(createManifest(), true, null, true);
      bmPlace.write(record);
      forgetAside(JSON.parse(record) as Session);
      await this.restore();
    });
  }

  /** The work put aside goes, but never its file; the user was asked */
  discardWaiting(waiting: string): Promise<void> {
    return this.run(async () => {
      const record = waitingRecord(waiting);
      // Null: another window has opened it by now
      if (record !== null) {
        const s = JSON.parse(record) as Session;
        const of = { doc: s.docId, owner: s.path ?? '', slot: s.slot ?? s.docId };
        await this.removeWorkFile(of, !!s.path);
        forgetAside(s);
      }
      useDocStore.getState().set({ message: this.asideMessage() });
    });
  }

  /** The session's file without its unsaved changes, which can't be read; the user was asked */
  async openWithoutKept(): Promise<void> {
    if (this.host === 'vscode') return this.run(() => this.startVscode(true));
    const session = this.reopenSession;
    if (!session?.path) return;
    // The host opens a file of an earlier start's only once it was asked for by the document's note
    await docFile(globalThis, { op: 'base', doc: session.docId, docPath: session.path }).catch(
      (error: unknown) => console.warn('bitsmixer: the file of the last session', error)
    );
    await this.openPath(session.path, true, { withoutKept: true });
  }

  /**
   * The user left the document that didn't reopen (New, Open): its record goes, and its working copy
   * when the user was asked (a file handed over keeps it, as `letGo` does)
   */
  private async dropReopen(session: Session | null, reopen: DocState['reopen'], asked: boolean) {
    // The question is about edits the sheet knows of. A working copy that couldn't be read wasn't
    // in it, so it stays: its file's next open looks for it again
    if (!session || !asked || !reopen?.hasWork) return;
    if (this.host === 'web')
      return web.forgetSlot(session.slot ?? session.docId).catch(() => undefined);
    if (!session.path) bmPlace.forgetLeft(session.docId);
    await docFile(globalThis, {
      op: 'workRemove',
      doc: session.docId,
      docPath: session.path ?? '',
      keepMeta: false,
    }).catch(() => undefined);
  }

  /**
   * A document with no file in place of the open one (its file closed; its working copy too, kept
   * unless `discard`). `session`: written to the session's record (not while another window has the
   * record's). `example`: the one it came from, shown whole whatever the window's size
   */
  private async reset(
    m: ManifestDoc,
    session = true,
    example: string | null = null,
    discard = false
  ): Promise<void> {
    const loading = loadChainTexts(definitionsOf(m));
    if (loading) await loading;
    const left = await this.inPlace(() => {
      this.fileHandle = null;
      this.webSourceStamp = undefined;
      this.slot = '';
      this.slotDirty = null;
      this.reopenSession = null;
      this.example = example;
      useDocStore.getState().set({
        isNew: true,
        docId: m.id,
        name: UNTITLED,
        path: null,
        hasFile: false,
        dirty: false,
        savedFileBytes: null,
        message: example ? null : this.asideMessage(),
        reopen: null,
      });
      this.show(m);
      if (example) this.withoutEdits(showExampleReplies);
    });
    if (example) {
      const { tabs, activeId } = useSheetsStore.getState();
      sheetFit.request(tabs.map(tab => tab.id).filter(id => id !== activeId));
    }
    if (session) {
      this.dropSessionView();
      this.writeSession();
    }
    await this.letGo(left, { discard });
    await this.dropReopen(left.fields.reopenSession, left.shown.reopen ?? null, discard);
  }

  /** New: an empty, untitled document (the toolbar asked first when there were changes) */
  newDocument(sheet?: string): Promise<void> {
    return this.run(async () => {
      this.dropWaiting();
      const manifest = createManifest();
      if (sheet) manifest.sheets[0].displayName = sheet;
      await this.reset(manifest, !this.sessionIsOthers, null, true);
    });
  }

  /** What says that unsaved work was put aside when a page stopped, and opens or discards it */
  private asideMessage(): DocState['message'] {
    const aside = this.host === 'vscode' ? null : asideWork();
    if (!aside) return null;
    const text = i18n.t('tools.bitsmixer.document.asideKept', { name: aside.name });
    return { kind: 'info', text, waiting: aside.key, discards: aside.name };
  }

  /** An example, as a document of its own: untitled, and with no changes until one is made */
  openExample(id: string, document: unknown): Promise<void> {
    return this.run(async () => {
      const m = this.exampleManifest(document);
      this.dropWaiting();
      await this.reset(m, true, id, true);
    });
  }

  /** An example's manifest with an id of its own: a working copy is kept by the document's id */
  private exampleManifest(document: unknown): ManifestDoc {
    const parsed = parseManifest(document);
    if (!parsed.success) throw new SaidError(readError(parsed.error));
    return { ...parsed.manifest, id: newDocumentId() };
  }

  /** The session's example again, or null when this build doesn't have it */
  private async readExample(id: string): Promise<ManifestDoc | null> {
    try {
      const document = await readExampleDocument(id);
      return document === null ? null : this.exampleManifest(document);
    } catch (error) {
      console.warn('bitsmixer: the example did not open again', error);
      return null;
    }
  }

  private async persistNow(): Promise<void> {
    // What waits to be committed goes in first: it marks the document, and this writes it
    flushInputs();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      await this.persist();
    } else if (this.work && this.viewTimer !== null && !this.sessionViewFile()) {
      await this.persistView();
    }
    // A Save As takes what the host has of the document along
    await tellOwn().catch(error => console.warn(error));
  }

  /**
   * The desktop: the opened file's own working copy, kept from before (another instance's, a
   * document left without a question, a crash): the changes shown over the file, as the session's
   * restore does. Never a copy's: the host names working copies by the file. With one that another
   * instance writes, or a damaged one, the file alone is shown. One that couldn't be read for
   * another reason fails the open: the first change made over the file alone would replace it.
   * Its manifest when it was opened.
   */
  private async openOwnWork(path: string): Promise<ManifestDoc | null | 'inUse'> {
    const client = await this.client();
    let wf: string | null;
    try {
      wf = await this.workFile(false, path);
    } catch (error) {
      if (!isInUse(error)) throw keptUnread(error);
      console.warn('bitsmixer: the working copy of the file', error);
      // Another BinEye window holds it: the file alone, and the words for why
      return 'inUse';
    }
    if (!wf) return null;
    const doc = this.nextId('work');
    let kept: Awaited<ReturnType<Documents['openKept']>> = null;
    try {
      kept = await this.openKept(doc, wf, this.docId);
    } finally {
      if (!kept) await client.closeFile(wf).catch(() => undefined);
    }
    if (!kept) return null;
    this.work = { doc, file: wf, writable: true };
    // Its entries are newer than the file's
    this.homed(kept.entries, doc);
    return this.fromWork(kept.manifest);
  }

  /**
   * The unsaved changes a working copy keeps; null when it's damaged, or another document's. Any
   * other failure is thrown (`KeptUnread`): it may hold changes that nothing else has
   */
  private async openKept(
    doc: string,
    file: string,
    id: string
  ): Promise<{ manifest: ManifestDoc; entries: BmDocEntry[] } | null> {
    const client = await this.client();
    let why: unknown;
    try {
      const { manifest, entries } = await client.docOpen(doc, file, true);
      const parsed = parseManifest(manifest);
      if (parsed.success && parsed.manifest.id === id)
        return { manifest: parsed.manifest, entries };
      why = parsed.success ? 'another document' : readError(parsed.error);
      if (!parsed.success && parsed.error.code === 'newerVersion')
        throw new KeptUnread(parsed.error, true);
    } catch (error) {
      if (!isDamaged(error)) {
        await client.docClose(doc).catch(() => undefined);
        throw keptUnread(error);
      }
      why = error;
    }
    console.warn('bitsmixer: the working copy; the file instead', why);
    await client.docClose(doc).catch(() => undefined);
    return null;
  }

  /**
   * The desktop: opens the document at a path the user picked (its host approved it). `asked`: the
   * toolbar asked first about the open document's changes (Discard); a file handed over (the command
   * line, a double-click, Words' Open) wasn't, and the open document's working copy is kept.
   * `withoutKept`: the user gave up the unsaved changes kept of this file, which can't be read
   */
  openPath(
    path: string,
    asked = false,
    {
      atStartup = false,
      isFree = () => true,
      withoutKept = false,
    }: {
      atStartup?: boolean;
      isFree?: () => boolean;
      withoutKept?: boolean;
    } = {}
  ): Promise<void> {
    return this.run(async () => {
      // The command line can name the file the startup restore just opened.
      if (atStartup && this.base && useDocStore.getState().path === path) {
        noteRecent('bitsmixer', path);
        return;
      }
      const client = await this.client();
      useDocStore.getState().set({ busy: 'opening', message: null });
      try {
        const r = await docFile(globalThis, { op: 'open', path }).catch((error: unknown) => {
          throw markDocumentFile(error);
        });
        const file = String(r.file);
        // The host gives the file it has open again: the open document's own
        const isOpen = this.base?.file === file;
        const base: Container = { doc: this.nextId('base'), file, writable: r.writable === true };
        const close = async () => {
          await client.docClose(base.doc).catch(() => undefined);
          if (!isOpen)
            await docFile(globalThis, { op: 'close', file }).catch((error: unknown) =>
              console.warn('bitsmixer: closing a file that did not open', error)
            );
        };
        let left: HeldDocument;
        // The open document again, though another program may have put its own version there since
        let sameFile = isOpen;
        let isOthers = false;
        try {
          const mark = await markOf(file, path);
          const opened = await client.docOpen(base.doc, file, base.writable);
          const parsed = parseManifest(opened.manifest);
          if (!parsed.success) throw new SaidError(readError(parsed.error));
          const { path: shown } = useDocStore.getState();
          if (!isOpen && this.base && shown && parsed.manifest.id === this.docId)
            sameFile = (await fileAt(file, shown)).at === 'same';
          if (!asked) await this.persistNow();
          if (!isFree()) throw new PlaceTaken();
          // Handed over again with changes nobody asked about: it is what's shown
          if (sameFile && !asked && useDocStore.getState().dirty) {
            await close();
            noteRecent('bitsmixer', path);
            return;
          }
          if (asked) this.dropWaiting();
          await this.dropReopen(this.reopenSession, useDocStore.getState().reopen, asked);
          left = await this.inPlace(async () => {
            this.reopenSession = null;
            this.base = base;
            this.readAs = mark;
            this.homed(opened.entries, base.doc);
            this.manifest = parsed.manifest;
            // This file's own working copy, if one was kept: never a copy's, whose working copy has
            // the same id but another file's path. The open document's own is the one it leaves
            const found = sameFile || withoutKept ? null : await this.openOwnWork(path);
            const own = found === 'inUse' ? null : found;
            isOthers = found === 'inUse';
            this.fileWas = (own && this.noted) || mark;
            useDocStore.getState().set({
              isNew: false,
              docId: parsed.manifest.id,
              name: baseName(path),
              path,
              hasFile: base.writable,
              savedFileBytes: opened.fileSize,
              dirty: own !== null,
              reopen: null,
              message:
                found === 'inUse'
                  ? { kind: 'error', text: i18n.t('tools.bitsmixer.document.failed.inUse') }
                  : opened.truncated
                    ? { kind: 'info', text: i18n.t('tools.bitsmixer.document.recovered') }
                    : null,
            });
            try {
              await this.showOpened(own ?? parsed.manifest);
            } catch (error) {
              await this.closeContainer(this.work);
              throw error;
            }
          });
        } catch (error) {
          await close();
          throw error;
        }
        await this.letGo(left, { discard: asked || sameFile, file });
        if (withoutKept)
          await this.removeWorkFile({ doc: this.docId, owner: path, slot: '' }, true).catch(
            (error: unknown) => console.warn('bitsmixer: the unsaved changes given up', error)
          );
        this.dropSessionView();
        // Another window's working copy keeps its note, which says what the file was for it
        if (!isOthers) await this.noteWork().catch(() => undefined);
        const before = left.fields.reopenSession?.docId ?? left.fields.manifest.id;
        const wasAsked = asked && left.shown.reopen?.hasWork !== false;
        const kept = this.writeSession(wasAsked ? before : null);
        if (kept === before && useDocStore.getState().message === null)
          useDocStore.getState().set({
            message: {
              kind: 'info',
              text: i18n.t('tools.bitsmixer.document.untitledKept'),
              waiting: kept,
            },
          });
        noteRecent('bitsmixer', path);
      } catch (error) {
        // `waitForFile`: with no file to show, the last document after all
        if (atStartup && this.reopenSession && !useDocStore.getState().reopen) await this.restore();
        throw error;
      } finally {
        useDocStore.getState().set({ busy: null });
      }
    });
  }

  /**
   * The web: opens a document from a File (and its handle, where the browser gives one). The
   * document's working copy is its file's slot (web-storage.ts, "slots"): the one
   * whose kept handle is the same file, else a free one, so a copy of a file (the same id) never
   * takes the original's. A slot that keeps changes the file doesn't shows them, as the session's
   * restore does; any other gets the file compacted into it. The slot's working copy is taken
   * first: another tab that has it open refuses here, before this one leaves anything. The open
   * document's own file gets a slot of its own again, as the sheet shown reads the one it has. `asked`:
   * the toolbar asked about the open document's changes first (else they're kept, as `letGo` says).
   * `withoutKept` as `openPath`'s
   */
  openFile(
    file: File,
    handle: FileSystemFileHandle | null,
    asked = false,
    withoutKept = false
  ): Promise<void> {
    return this.run(async () => {
      const client = await this.client();
      useDocStore.getState().set({ busy: 'opening', message: null });
      const imp = this.nextId('import');
      const doc = this.nextId('work');
      let picked: string | null = null;
      let wf: string | null = null;
      // A slot made for this open, which goes when it fails
      let made: string | null = null;
      try {
        picked = (await client.openFile(file)).file;
        const opened = await client.docOpen(imp, picked, false);
        const parsed = parseManifest(opened.manifest);
        if (!parsed.success) throw new SaidError(readError(parsed.error));
        const { id } = parsed.manifest;
        if (!asked) await this.persistNow();
        await this.dropReopen(this.reopenSession, useDocStore.getState().reopen, asked);
        const own = this.work && this.docId === id ? this.webSlot() : null;
        const sameFile = own !== null && (await web.isSameFile(this.fileHandle, handle));
        // Handed over again with changes nobody asked about: it is what's shown
        if (sameFile && !asked && useDocStore.getState().dirty) return;
        const { slot, others } = await web.slotFor(id, handle, {
          leaving: own,
          discarded: asked || sameFile,
        });
        const h = await web.workHandle(slot.slot, true);
        if (!h) throw new Error('the working copy');
        if (!slot.work) made = slot.slot;
        wf = (await client.openFile(h, { writable: true })).file;
        const t0 = performance.now();
        const homes: BmDocEntry[] = [];
        let kept: ManifestDoc | null = null;
        // Its changes are kept: another tab's, or a document left with no question
        if (web.keepsChanges(slot) && !withoutKept) {
          const found = await this.openKept(doc, wf, id);
          if (found) {
            homes.push(...found.entries);
            kept = found.manifest;
          }
        }
        if (!kept) {
          // The working copy: everything, compacted from the File (it can't be read after a reload)
          await client.docCompact(imp, doc, wf, { manifest: opened.manifest });
          homes.push(...opened.entries);
        }
        const ms = Math.round(performance.now() - t0);
        const mark = handle && (await fileMark(markedBlob(file)));
        const fileWas = (kept && handle && (await web.slotMark(slot.slot))) || mark;
        if (asked) this.dropWaiting();
        const work: Container = { doc, file: wf, writable: true };
        const left = await this.inPlace(async () => {
          this.reopenSession = null;
          this.work = work;
          this.homed(homes, doc);
          this.manifest = parsed.manifest;
          this.slot = slot.slot;
          this.slotDirty = null;
          this.fileHandle = handle;
          this.fileWas = fileWas;
          this.webSourceStamp = handle ? webFileStamp(file) : undefined;
          useDocStore.getState().set({
            isNew: false,
            docId: id,
            name: file.name,
            path: null,
            hasFile: !!handle,
            savedFileBytes: opened.fileSize,
            dirty: kept !== null,
            reopen: null,
            // Another file of this document keeps its unsaved changes (its own slot): said, never
            // asked; its file's next Open shows them
            message: others
              ? { kind: 'info', text: i18n.t('tools.bitsmixer.document.otherKept') }
              : null,
            lastWrite: { to: 'work', bytes: opened.fileSize, ms },
          });
          await this.showOpened(kept ? this.fromWork(kept) : parsed.manifest);
        });
        wf = null;
        made = null;
        if (handle) await web.putHandle(slot.slot, web.DOC_HANDLE, handle);
        await web.setSlotMark(slot.slot, fileWas);
        this.dropSessionView();
        this.writeSession();
        await this.letGo(left, { discard: asked || sameFile, sameFile });
      } finally {
        await client.docClose(imp).catch(() => undefined);
        if (picked) await client.closeFile(picked).catch(() => undefined);
        if (wf) {
          await client.docClose(doc).catch(() => undefined);
          await client.closeFile(wf).catch(() => undefined);
        }
        if (made) await web.forgetSlot(made).catch(() => undefined);
        useDocStore.getState().set({ busy: null });
      }
    });
  }

  // ---- save ---------------------------------------------------------------------------------------

  private async releaseHistoryArchive(): Promise<void> {
    const archive = this.historyArchive;
    this.historyArchive = null;
    if (!archive) return;
    await this.closeContainer(archive.container);
    if (this.host === 'desktop') {
      await docFile(globalThis, {
        op: 'workRemove',
        doc: archive.owner,
        docPath: '',
        keepMeta: false,
      });
      forgetHistoryArchive(hostStorage, archive.owner);
    } else {
      await web.removeEditorEntry(archive.owner);
    }
  }

  private async preserveHistoryEntries(manifest: ManifestDoc): Promise<void> {
    if (this.host === 'web') return;
    const live = new Set(manifest.sources.filter(isEmbedded).map(source => source.entry));
    const retained = historyEntries();
    for (const entry of copiedEntries()) retained.add(entry);
    // A source that no node uses is in the page, and the next step made names it
    for (const { ref } of Object.values(useSourceStore.getState().sources))
      if (isEmbedded(ref)) retained.add(ref.entry);
    for (const { runtime } of allReplies())
      if (isEmbedded(runtime.ref)) retained.add(runtime.ref.entry);
    const previous = this.historyArchive?.container.doc;
    const add: BmDocAdd[] = [];
    for (const entry of retained) {
      const home = this.homes.get(entry);
      if (home && home !== previous && !live.has(entry))
        add.push({ name: entry, from: { doc: home, entry } });
    }
    if (!add.length) return;
    const client = await this.client();
    if (!this.historyArchive) {
      const id = createManifest().id;
      const owner = this.host === 'desktop' ? id : `history-${id}.bitsmixer.bineye`;
      let file: string;
      if (this.host === 'desktop') {
        const opened = await docFile(globalThis, {
          op: 'work',
          doc: owner,
          docPath: '',
          create: true,
        });
        file = String(opened.file);
      } else {
        const handle = await web.editorHandle(owner, true);
        if (!handle) throw new Error('Cannot create the document history container');
        file = (await client.openFile(handle, { writable: true })).file;
      }
      this.historyArchive = {
        owner,
        container: { doc: this.nextId('history'), file, writable: true },
      };
      try {
        await client.docCreate(this.historyArchive.container.doc, file);
        // Recorded once the engine holds it open, so a sweep never takes one still being made
        if (this.host === 'desktop') recordHistoryArchive(hostStorage, owner);
      } catch (error) {
        await this.releaseHistoryArchive().catch(() => undefined);
        throw error;
      }
    }
    const { doc } = this.historyArchive.container;
    const names = new Set((await client.docInfo(doc)).entries.map(entry => entry.name));
    const drop = [...names].filter(name => !retained.has(name));
    const r = await client.docSave(doc, {
      manifest: serializeManifest(createManifest()),
      add: add.filter(entry => !names.has(entry.name)),
      drop,
    });
    for (const { name } of add) this.homes.set(name, doc);
    this.noteMarks(r.entries, doc);
    for (const name of drop) if (this.homes.get(name) === doc) this.homes.delete(name);
  }

  private recordSave(snapshot: HistorySnapshot): Partial<DocState> {
    this.sayUnsaved();
    this.sayLeftovers();
    // Kept in the document, or taken out, while the save wrote
    const isAll = this.savedSecrets === secretsBlock() && this.savedReplies === this.repliesChanged;
    markHistorySaved(isAll ? snapshot : undefined);
    flushHistory();
    return { dirty: historyDirty(), ...(isNumberNewer() && { viewChanged: true }) };
  }

  /**
   * The nodes whose value isn't in the file just written, since its entry is in nothing that is open
   * any more. The rest is saved: refusing it would keep the user from saving anything. One that came
   * while the save wrote still has its value from elsewhere, and waits for the next
   */
  private sayUnsaved(): void {
    const { sources } = useSourceStore.getState();
    const isThere = (entry: string) => this.homes.has(entry) || this.absentEntries.has(entry);
    const isLost = ({ ref, value }: SourceRuntime) =>
      isEmbedded(ref) && !isThere(ref.entry) && (!value || 'entry' in value);
    const written = Object.values(sources).flatMap(s => (isLost(s) ? [] : s.ref.id));
    const lost = lostValues(allSheets(), new Set(written), this.absentAtOpen);
    if (lost.length)
      useDocStore
        .getState()
        .set({ message: { kind: 'error', text: lostValueText(lost, 'saved') } });
  }

  /** What a locked document keeps for no Secret any more, said once for the names */
  private sayLeftovers(): void {
    const names = lockedLeftovers();
    const told = JSON.stringify([this.docId, names]);
    if (!names.length || told === this.toldLeftovers || useDocStore.getState().message) return;
    this.toldLeftovers = told;
    const text = i18n.t('tools.bitsmixer.document.secretsLeft', {
      count: names.length,
      names: names.join(', '),
    });
    useDocStore.getState().set({ message: { kind: 'info', text, unlocks: true } });
  }

  /** Resolves once a save under way has ended, whether it wrote the file or not */
  settled(): Promise<void> {
    return this.saving;
  }

  private runSave(fn: () => Promise<void>): Promise<void> {
    const saved = this.run(fn);
    this.saving = saved.catch(() => undefined);
    return saved;
  }

  /** The user's own save: one they cancel isn't a failure */
  private runUserSave(fn: () => Promise<void>): Promise<void> {
    return this.runSave(fn).catch((error: unknown) => {
      if (!(error instanceof SaveStopped)) throw error;
    });
  }

  private async beforeSave(): Promise<void> {
    this.guard('save');
    // What is switched off is to be gone from the file too
    const isInFile = (entry: string) => !!this.base && this.homes.get(entry) === this.base.doc;
    if (this.host === 'desktop' && switchedOffEntries().some(isInFile)) this.saveAnew = true;
    await this.persistNow();
    // Edits applied to bytes that aren't the document's any more would look like a whole value
    if (!(await this.isBaseLost())) await this.foldAll();
  }

  save(): Promise<void> {
    return (this.userSave ??= this.saveAsked().finally(() => (this.userSave = null)));
  }

  private saveAsked(): Promise<void> {
    return this.runUserSave(async () => {
      // VS Code saves through its own commands (answerVscode)
      if (this.reopenSession || this.retired || this.host === 'vscode') return;
      await this.beforeSave();
      if (this.host === 'desktop') {
        if (!this.base?.writable) return this.saveAsDesktop();
        return this.saveOwn(askAboutChanged);
      }
      if (!this.fileHandle || !web.hasFilePickers()) return this.saveAsWeb();
      return this.saveOwnWeb(this.fileHandle);
    });
  }

  saveAs(): Promise<void> {
    return this.runUserSave(async () => {
      if (this.reopenSession || this.retired || this.host === 'vscode') return;
      await this.beforeSave();
      return this.host === 'desktop' ? this.saveAsDesktop() : this.saveAsWeb();
    });
  }

  /**
   * The desktop's Save with no dialog: over the document's own file, or into another (`path`). Its own
   * is left alone when another program has changed it: nobody is there to ask
   */
  saveTo(path: string | null): Promise<void> {
    return this.runSave(async () => {
      await this.beforeSave();
      if (path !== null && !(await this.isOwnFile(path))) return this.saveCopy(path);
      return this.saveOwn(name => {
        throw new ChangedOutside(name);
      });
    });
  }

  /**
   * The desktop's Save. Another program may have removed the file since, or changed it, or put its own
   * in its place: `ask` says what becomes of that one. The host looks once more as the file is
   * replaced, and what came in between is asked about too
   */
  private async saveOwn(ask: (name: string) => Promise<ChangedAnswer>): Promise<void> {
    /** The other program's version that is to be replaced */
    let replaced: string | null = null;
    for (;;) {
      const { path, name } = useDocStore.getState();
      if (!path || !this.base) return this.saveDesktop(null);
      const was = replaced ?? this.fileWas;
      const { at, mark = null, changed } = await fileAt(this.base.file, path, was);
      if (at === 'missing') return this.saveCopy(path);
      if (at === 'unknown')
        throw new BmError('document', 'the file’s folder', { reason: 'ioError' });
      // Another file, of which nothing is known to compare with
      if (changed || (at === 'other' && !was)) {
        const answer = await ask(name);
        if (answer !== 'replace') return answer === 'saveAs' ? this.saveAsDesktop() : undefined;
        replaced = mark;
      }
      try {
        // The open file is the one before, which nobody would find
        if (at === 'other') return await this.saveCopy(path, replaced ?? was);
        return await this.saveDesktop(replaced ?? was, replaced !== null);
      } catch (error) {
        if (!isFileChanged(error)) throw error;
        replaced = null;
      }
    }
  }

  /**
   * Another program has written into the very file that the document's values are read from, as it
   * can where an open file isn't locked
   */
  private async isBaseLost(): Promise<boolean> {
    const { path } = useDocStore.getState();
    if (this.host !== 'desktop' || !path || !this.base) return false;
    const { at, changed } = await fileAt(this.base.file, path, this.readAs);
    return at === 'same' && changed === true;
  }

  /**
   * The values whose bytes another program has written over are nowhere any more: no file gets what
   * is there now in their place, and the save says which they are
   */
  private async dropLostValues(from: Container): Promise<Set<string>> {
    const lost = new Set<string>();
    if (from !== this.base || !(await this.isBaseLost())) return lost;
    const client = await this.client();
    for (const [entry, doc] of this.homes)
      if (doc === from.doc && (await isEntryLost(client, doc, entry))) lost.add(entry);
    for (const entry of lost) this.homes.delete(entry);
    this.revalue();
    return lost;
  }

  /**
   * What a save writes: what waits, and the entries that the file hasn't got. Each once, as the
   * sources of copied nodes share one: a file with an entry twice doesn't open
   */
  private withEntries(
    waiting: readonly BmDocAdd[],
    manifest: ManifestDoc,
    inFile: ReadonlySet<string>
  ): BmDocAdd[] {
    const add = [...waiting];
    const names = new Set([...inFile, ...waiting.map(({ name }) => name)]);
    for (const { entry } of manifest.sources.filter(isEmbedded)) {
      const home = this.homes.get(entry);
      if (names.has(entry) || !home) continue;
      names.add(entry);
      add.push({ name: entry, from: { doc: home, entry } });
    }
    return add;
  }

  /**
   * The desktop's Save. The file is written anew when something has to be gone from it, as another
   * program's version (`isAnew`), or when it has too much that nothing uses; else what's new is
   * appended, as also where it can't be replaced. `was`: what the file is to be until then
   */
  private async saveDesktop(was: string | null, isAnew = false): Promise<void> {
    const base = this.base as Container;
    useDocStore.getState().set({ busy: 'saving', message: null });
    try {
      await this.writing(async () => {
        const isDue = isAnew || (await this.isAnewDue(base));
        if (isDue && (await this.saveOver(base, was))) return;
        await this.append(base, was);
        if (this.saveAnew && !useDocStore.getState().message)
          useDocStore.getState().set({
            message: { kind: 'info', text: i18n.t('tools.bitsmixer.document.oldLeft') },
          });
      });
      await this.removeWork(true);
      await this.noteWork();
      this.dropSessionView();
      this.writeSession();
      const { path } = useDocStore.getState();
      if (path) noteRecent('bitsmixer', path);
    } finally {
      useDocStore.getState().set({ busy: null, progress: null });
    }
  }

  /**
   * A save into the document's own file. Where BinEye ends half way, the next start finds unsaved
   * changes beside a file that may have them already: their note says of no other then
   */
  private async writing(write: () => Promise<void>): Promise<void> {
    if (this.work) await this.noteWork(true);
    try {
      await write();
    } catch (error) {
      if (this.work) await this.noteWork().catch(() => undefined);
      throw error;
    }
  }

  /** Whether the file would have too much in it that nothing uses, after a save appended to it */
  private async isAnewDue(base: Container): Promise<boolean> {
    if (isBlockOld()) await this.renewSecrets();
    if (this.saveAnew) return true;
    const { entries, dead, fileSize } = await (await this.client()).docInfo(base.doc);
    const names = entries.map(({ name }) => name);
    const gone = new Set(unreferencedEntries(names, this.current('all', 'save').manifest));
    const old = entries.filter(({ name }) => name === 'manifest.json' || gone.has(name));
    const unused = old.reduce((sum, { size }) => sum + size, dead);
    return unused > DEAD_MIN && isWasteful(unused, fileSize);
  }

  /**
   * The whole document in the place of its own file. False when it couldn't be, and the file is as
   * it was: a Save doesn't fail for that
   */
  private async saveOver(base: Container, was: string | null): Promise<boolean> {
    const { path, name } = useDocStore.getState();
    if (!path) return false;
    try {
      await this.compactDesktop(path, was, base.file);
      return true;
    } catch (error) {
      if (error instanceof SaveStopped || error instanceof SavedNotOpened || isFileChanged(error))
        throw error;
      const { at } = await fileAt(base.file, path);
      // Appended to a file that has lost its name, the save would be lost
      if (at === 'other') throw new ChangedOutside(name);
      // Nor does anything go after what another program wrote over the document
      if (at !== 'same' || (await this.isBaseLost())) throw error;
      console.warn('bitsmixer: the file is not written anew', error);
      return false;
    }
  }

  /** What's new appended to the user's file, the working copy's entries copied in */
  private async append(base: Container, was: string | null): Promise<void> {
    const client = await this.client();
    while (isBlockOld()) await this.renewSecrets();
    const checkpoint = historySnapshot();
    const { manifest, add: waiting } = this.current('all', 'save');
    await this.preserveHistoryEntries(manifest);
    const info = await client.docInfo(base.doc);
    const inBase = new Set(info.entries.map(e => e.name));
    const add = this.withEntries(waiting, manifest, inBase);
    const t0 = performance.now();
    const { path } = useDocStore.getState();
    if (path) {
      const { at, changed } = await fileAt(base.file, path, was);
      if (at !== 'same' || changed)
        throw new BmError('refused', 'another program changed the file', {
          reason: 'file-changed',
        });
    }
    const r = await client
      .docSave(base.doc, {
        manifest: serializeManifest(manifest),
        add,
        drop: unreferencedEntries([...inBase], manifest),
      })
      // One that failed half way left no other program's change either
      .finally(() => this.noteFile(base.file, path));
    this.manifest = manifest;
    // Every entry the file has is read from it from now on (the working copy goes below)
    this.homed((await client.docInfo(base.doc)).entries, base.doc);
    this.applyWritten(add, r.entries);
    this.revalue();
    useDocStore.getState().set({
      ...this.recordSave(checkpoint),
      savedFileBytes: r.fileSize,
      lastWrite: {
        to: 'file',
        bytes: r.written,
        ms: Math.round((performance.now() - t0) * 10) / 10,
      },
    });
    const { dead, fileSize: size } = r;
    this.deadSpace = { dead, size, due: isWasteful(dead, size) };
  }

  /** The desktop's Save As (and compaction): every live entry into a new file, the old ones closed */
  private async saveAsDesktop(): Promise<void> {
    const w = globalThis as unknown as Partial<DesktopBindings>;
    if (!w.showSaveDialog) return;
    const d = useDocStore.getState();
    const r = await w.showSaveDialog(
      d.name,
      i18n.t('tools.bitsmixer.document.fileType'),
      `*${BITSMIXER_EXTENSION}`,
      BITSMIXER_EXTENSION.slice(1),
      // A sheet that has a file starts in its own folder
      d.path ? folderOf(d.path) : undefined
    );
    if (r.success && r.path) await this.saveInto(r.path);
  }

  /** What the file is from now on, once the document was written into it, or read from it */
  private async noteFile(file: string, path: string | null): Promise<void> {
    // Nothing is known of it where the host can't say: a save that is done doesn't fail for that
    this.fileWas = path && (await markOf(file, path).catch(() => null));
    this.readAs = this.fileWas;
  }

  private async saveInto(path: string): Promise<void> {
    // The user chose the file in a dialog that asked about it
    if (await this.isOwnFile(path)) return this.saveOwn(() => Promise.resolve('replace'));
    return this.saveCopy(path);
  }

  /** The whole document into a file, its own from then on. `was`: as `fillStaged`'s */
  private async saveCopy(path: string, was: string | null = null): Promise<void> {
    // The file the approvals belong to until now (none: the working copy's)
    const fromPath = useDocStore.getState().path ?? '';
    useDocStore.getState().set({ busy: 'saving', message: null });
    try {
      const write = () => this.compactDesktop(path, was);
      await (path === fromPath ? this.writing(write) : write());
      // The user's own save: the document's link approvals follow it to the new file (an Open
      // never does this, so a copy of a sheet asks again)
      if (path !== fromPath)
        await docFile(globalThis, {
          op: 'approvalsCopy',
          doc: this.docId,
          docPath: fromPath,
          to: path,
        }).catch(error =>
          useDocStore.getState().set({ message: { kind: 'error', text: docErrorText(error) } })
        );
      moveSecretsFile(this.secretsFileHost());
      moveDeviceSecrets(path);
      // The working copy this session wrote goes (the old file's name, or the id's for a document
      // with no file yet); the note follows the new file (noteWork). The old file's
      // note stays, as it is that file's; a document with no file had only this session's
      await this.removeWork(fromPath !== '');
      await this.noteWork();
      this.dropSessionView();
      this.writeSession();
      noteRecent('bitsmixer', path);
    } finally {
      useDocStore.getState().set({ busy: null, progress: null });
    }
  }

  /** Whether `path` is the file this document is open from. Read-only, it's refused: a save there
      would empty the file it's read from */
  private async isOwnFile(path: string): Promise<boolean> {
    if (!this.base) return false;
    const isOpen = (await fileAt(this.base.file, path)).at === 'same';
    if (isOpen && !this.base.writable)
      throw new BmError('refused', 'the document’s own file', { reason: 'file-read-only' });
    // Another program may have put its own there
    return isOpen || path === this.docPathNow();
  }

  /** `own`: the host's id of the document's file, which is at `path` and is replaced whole */
  private async compactDesktop(path: string, was: string | null, own?: string): Promise<void> {
    const from = this.base ?? this.work;
    if (!from) {
      // Nothing written yet: a working copy first, then compacted from it
      await this.persist();
      return this.compactDesktop(path, was, own);
    }
    const { sources } = useSourceStore.getState();
    const { base } = this;
    const relinked = new Map<string, SourceDoc>();
    try {
      await this.compactInto(path, was, from, relinked, own);
    } catch (error) {
      if (this.base === base) this.relinkBack(relinked, sources);
      // What is there now is this document, which the next Save may replace
      if (error instanceof SavedNotOpened && base && path === this.docPathNow()) {
        this.fileWas = (await fileAt(base.file, path).catch(() => null))?.mark ?? null;
      }
      if (!(error instanceof SaveFailed)) throw error;
      if (error.partial === 'kept' && !error.left)
        throw new PartWritten(error.reason, baseName(path));
      throw error.reason;
    }
  }

  /**
   * A save didn't get into its file: the links it made relative to that one's folder (`made`) are as
   * they were `before`. What was changed since keeps its change
   */
  private relinkBack(made: Map<string, SourceDoc>, before: Record<string, SourceRuntime>): void {
    const pathOf = (ref: SourceDoc) => (ref as Partial<LinkedFileDoc>).path;
    this.withoutEdits(() => {
      for (const [id, ref] of made) {
        const now = useSourceStore.getState().sources[id];
        const old = before[id].ref;
        if (!now || (now.ref !== ref && (!pathOf(ref) || pathOf(now.ref) !== pathOf(ref))))
          continue;
        // A copy: the steps already lead from the old reference to this one, and back to the
        // same one would be a circle
        const back = now.ref === ref ? { ...old } : { ...now.ref, path: pathOf(old) };
        useSourceStore.getState().patch(id, { ref: back as SourceDoc });
        rewriteHistorySource(now.ref, useSourceStore.getState().sources[id]);
      }
    });
  }

  /** Changes of the stores that aren't the user's */
  withoutEdits(change: () => void): void {
    this.loading++;
    try {
      change();
    } finally {
      this.loading--;
    }
  }

  /**
   * Into a file beside the chosen one, which replaces it when whole; then opened from there.
   * `relinked` gets the links that are led to the new folder before
   */
  private async compactInto(
    path: string,
    was: string | null,
    from: Container,
    relinked: Map<string, SourceDoc>,
    own?: string
  ): Promise<void> {
    const client = await this.client();
    while (isBlockOld()) await this.renewSecrets();
    const lost = await this.dropLostValues(from);
    // Links relative to the new folder, before the manifest is written (2.2)
    this.withoutEdits(() => {
      const sources = useSourceStore.getState().sources;
      relink(path);
      for (const [id, source] of Object.entries(useSourceStore.getState().sources)) {
        if (!sources[id] || sources[id].ref === source.ref) continue;
        relinked.set(id, source.ref);
        rewriteHistorySource(sources[id].ref, source);
      }
    });
    const checkpoint = historySnapshot();
    const { manifest, add: waiting } = this.current('all', 'save', path);
    await this.preserveHistoryEntries(manifest);
    const into = this.nextId('base');
    const out = this.nextId('out');
    const fromInfo = await client.docInfo(from.doc);
    const inFrom = new Set(fromInfo.entries.map(e => e.name).filter(name => !lost.has(name)));
    const add = this.withEntries(waiting, manifest, inFrom);
    const t0 = performance.now();
    let saved: BmDocSaved | undefined;
    const watch = watchSave();
    const fill = async (_: unknown, file: string) => {
      const drop = [...unreferencedEntries([...inFrom], manifest), ...lost];
      const spec = { manifest: serializeManifest(manifest), add, drop };
      saved = await client.docCompact(from.doc, out, file, spec, watch);
      await client.docClose(out);
      // The host puts the file in its place next, which nothing cancels
      useDocStore.getState().set({ progress: null });
    };
    const request = { op: 'open', path, create: true, target: 'save' };
    if (own) await fillOwn(request, own, fill, watch.signal, was);
    else await fillChosen(path, fill, watch.signal, was);
    const res = saved as unknown as BmDocSaved;
    // The document's own working copy goes at the end of the save
    if (!own)
      await this.dropReplaced(path).catch((error: unknown) =>
        console.warn('bitsmixer: the unsaved changes of the file that was replaced', error)
      );
    const opened = await this.openWritten({ op: 'open', path }).catch((error: unknown) => {
      throw new SavedNotOpened(markDocumentFile(error), baseName(path));
    });
    const file = String(opened.file);
    const mark = await markOf(file, path).catch(() => null);
    let entries: BmDocEntry[];
    try {
      ({ entries } = await client.docOpen(into, file, opened.writable === true));
    } catch (error) {
      await docFile(globalThis, { op: 'close', file }).catch(() => undefined);
      throw new SavedNotOpened(error, baseName(path));
    }
    this.manifest = manifest;
    this.saveAnew = false;
    this.deadSpace = { dead: 0, size: res.fileSize, due: false };
    const oldBase = this.base;
    this.fileWas = mark;
    this.readAs = mark;
    this.base = { doc: into, file, writable: opened.writable === true };
    this.homed(entries, into);
    this.applyWritten(add, res.entries);
    this.revalue();
    useDocStore.getState().set({
      isNew: false,
      name: baseName(path),
      path,
      hasFile: true,
      ...this.recordSave(checkpoint),
      savedFileBytes: res.fileSize,
      lastWrite: {
        to: 'file',
        bytes: res.written,
        ms: Math.round((performance.now() - t0) * 10) / 10,
      },
    });
    // The document is the new file's by now, whatever becomes of the old one
    if (oldBase)
      await this.closeContainer(oldBase).catch((error: unknown) =>
        console.warn('bitsmixer: closing the file before a Save As', error)
      );
  }

  /** The file a save has just put in place. Another program may look at a new file for a moment */
  private async openWritten(request: Record<string, unknown>) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await docFile(globalThis, request);
      } catch (error) {
        if (attempt === 9 || !isInUse(error)) throw error;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
  }

  /**
   * The desktop: the unsaved changes kept of the file that a Save As has just replaced go. At its
   * next open they would be shown in the place of what was saved. A working copy that another window
   * has open is refused here, and stays that window's
   */
  private async dropReplaced(path: string): Promise<void> {
    const of = { doc: this.docId, docPath: path };
    let file: string;
    try {
      file = String((await docFile(globalThis, { op: 'work', ...of, create: false })).file);
    } catch (error) {
      if (error instanceof BmError && error.reason === 'not-found') return;
      throw error;
    }
    // The open document's own (its edits opened without their file, saved there again) goes later
    if (file === this.work?.file) return;
    await (await this.client()).closeFile(file);
    await docFile(globalThis, { op: 'workRemove', ...of, keepMeta: true });
  }

  /** The web: the working copy compacted into a scratch file in OPFS, as a File */
  private async compactedFile(watch: DocSaveWatch): Promise<CompactedFile> {
    const client = await this.client();
    if (!this.work) await this.persist();
    const work = this.work as Container;
    const scratch = `${this.docId}.save.${Date.now()}.bitsmixer.bineye`;
    const out = this.nextId('out');
    let file: string | null = null;
    try {
      const h = await web.scratchHandle(scratch);
      ({ file } = await client.openFile(h, { writable: true }));
      while (isBlockOld()) await this.renewSecrets();
      // A patch made since the folds before the save is folded into the saved copy only: the
      // working copy keeps it (its pending writes are this copy's, not the working copy's)
      const checkpoint = historySnapshot();
      const waiting = new Map(this.pending);
      const { manifest, add } = this.current('all', 'save');
      this.pending = waiting;
      const info = await client.docInfo(work.doc);
      const inWork = info.entries.map(e => e.name);
      const drop = unreferencedEntries(inWork, manifest);
      const spec = { manifest: serializeManifest(manifest), add, drop };
      await client.docCompact(work.doc, out, file, spec, watch);
      await client.docClose(out);
      await client.closeFile(file);
      return { file: await h.getFile(), scratch, checkpoint };
    } catch (error) {
      await client.docClose(out).catch(() => undefined);
      if (file) await client.closeFile(file).catch(() => undefined);
      await web.removeEntry(scratch).catch(() => undefined);
      throw error;
    }
  }

  private async cacheSavedWebView(): Promise<void> {
    // The browser reopens from its cached copy. Once Save succeeds, that copy needs the view too.
    if (this.sessionViewFile() && useDocStore.getState().viewChanged) await this.persist();
  }

  /** The browser lets the file be written, once the user has allowed it */
  private async isAllowed(handle: FileSystemFileHandle): Promise<boolean> {
    const mode = { mode: 'readwrite' };
    const perm = handle as FileSystemFileHandle & {
      queryPermission?(o: { mode: string }): Promise<PermissionState>;
      requestPermission?(o: { mode: string }): Promise<PermissionState>;
    };
    if (!perm.queryPermission || (await perm.queryPermission(mode)) === 'granted') return true;
    return (await perm.requestPermission?.(mode)) === 'granted';
  }

  /** Chromium's Save over the document's file, which another program may have changed since */
  private async saveOwnWeb(handle: FileSystemFileHandle): Promise<void> {
    if (!(await this.isAllowed(handle))) return;
    let replaced: string | null = null;
    for (;;) {
      const was: string | null = replaced ?? this.fileWas;
      const now = await handleMark(handle, was);
      if (isOtherFile(was, now)) {
        const answer = await askAboutChanged(useDocStore.getState().name);
        if (answer !== 'replace') return answer === 'saveAs' ? this.saveAsWeb() : undefined;
        replaced = now;
      }
      try {
        return await this.saveWeb(handle, null, watchSave(), replaced ?? was);
      } catch (error) {
        if (!isFileChanged(error)) throw error;
        replaced = null;
      }
    }
  }

  /**
   * Chromium: written into the user's file through its handle, with progress. `copy`: a Save As,
   * whose file was just chosen, and what goes into it. `was`: what the file is to be until then
   */
  private async saveWeb(
    handle: FileSystemFileHandle,
    copy: Promise<CompactedFile> | null = null,
    watch = watchSave(),
    was: string | null = null
  ): Promise<void> {
    const slot = this.webSlot();
    useDocStore.getState().set({ busy: 'saving', message: null });
    const t0 = performance.now();
    try {
      if (copy && !(await this.isAllowed(handle)))
        throw new DOMException('no permission to write the file', 'NotAllowedError');
      const { file, scratch, checkpoint } = await (copy ?? this.compactedFile(stepOf(watch, 0, 2)));
      try {
        const total = file.size;
        const { signal, progress } = stepOf(watch, 1, 2);
        let done = 0;
        const count = new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, ctl) {
            done += chunk.byteLength;
            progress(done, total);
            ctl.enqueue(chunk);
          },
          // The browser puts the file in its place next, which nothing cancels
          flush: () => useDocStore.getState().set({ progress: null }),
        });
        signal.throwIfAborted();
        const writable = await handle.createWritable();
        await file.stream().pipeThrough(count).pipeTo(writable, { signal, preventClose: true });
        if (isOtherFile(was, was && (await handleMark(handle, was)))) {
          await writable.abort();
          throw new BmError('refused', 'another program changed the file', {
            reason: 'file-changed',
          });
        }
        // Ended half way, the next start can't say whose the file is
        await web.setSlotMark(slot, null);
        await writable.close();
        const mark = await handleMark(handle).catch(() => null);
        const note = () => {
          this.fileWas = mark;
          return web.setSlotMark(slot, mark);
        };
        if (!copy) await note();
        await this.cacheSavedWebView();
        try {
          if (copy && (await web.hasWebSaveDestinations(this.docId))) {
            const from = await web.saveDestinationOwner(
              this.docId,
              this.webSlot(),
              this.fileHandle
            );
            const to = await web.saveDestinationOwner(this.docId, this.webSlot(), handle);
            await web.copyWebSaveDestinations(this.docId, from, to);
          }
        } catch (error) {
          console.warn('bitsmixer: the save destinations could not be updated', error);
        }
        if (copy) {
          this.fileHandle = handle;
          await note();
          await web.putHandle(this.webSlot(), web.DOC_HANDLE, handle);
          await web
            .forgetReplaced(this.docId, this.webSlot(), handle)
            .catch((error: unknown) =>
              console.warn('bitsmixer: the unsaved changes of the file that was replaced', error)
            );
        }
        const saved = await handle.getFile();
        this.webSourceStamp = webFileStamp(saved);
        useDocStore.getState().set({ isNew: false });
        useDocStore.getState().set({
          ...this.recordSave(checkpoint),
          hasFile: true,
          name: saved.name,
          savedFileBytes: total,
          lastWrite: { to: 'file', bytes: total, ms: Math.round(performance.now() - t0) },
        });
        this.dropSessionView();
        this.writeSession();
        await this.tidyWebWork();
      } finally {
        await web.removeEntry(scratch);
      }
    } catch (error) {
      await web.setSlotMark(slot, this.fileWas);
      if (!copy) throw error;
      // The document's own file, chosen again, stays though it's empty: Save writes it again
      if (await web.isSameFile(this.fileHandle, handle)) {
        if ((await handle.getFile().catch(() => null))?.size === 0) {
          markHistorySaved(undefined);
          useDocStore.getState().set({ dirty: true });
          this.fileWas = await handleMark(handle);
          await web.setSlotMark(slot, this.fileWas);
          this.writeSession();
          if (error instanceof SaveStopped) throw new OwnFileEmptied(handle.name);
        }
        throw error;
      }
      if ((await removePicked(handle)) !== 'removed') throw error;
      throw new ChosenFileRemoved(error, handle.name);
    } finally {
      useDocStore.getState().set({ busy: null, progress: null });
    }
  }

  private async saveAsWeb(): Promise<void> {
    const d = useDocStore.getState();
    const name = d.name.endsWith(BITSMIXER_EXTENSION) ? d.name : `${d.name}${BITSMIXER_EXTENSION}`;
    if (web.hasFilePickers()) {
      // Counted from the choice on: a save that is quick doesn't show its progress for a moment
      const watch = watchSave(false);
      const copy = this.compactedFile(stepOf(watch, 0, 2));
      const dropCopy = () =>
        copy.then(({ scratch }) => web.removeEntry(scratch)).catch(() => undefined);
      useDocStore.getState().set({ busy: 'saving', message: null });
      let handle: FileSystemFileHandle;
      try {
        await Promise.race([copy, new Promise(r => setTimeout(r, SAVE_COPY_WAIT_MS))]);
        handle = await window.showSaveFilePicker({
          suggestedName: name,
          types: [
            {
              description: i18n.t('tools.bitsmixer.document.fileType'),
              accept: { [BITSMIXER_MIMETYPE]: ['.bineye'] },
            },
          ],
        });
      } catch (error) {
        watch.cancel();
        await dropCopy();
        useDocStore.getState().set({ busy: null, progress: null });
        if (error instanceof DOMException && error.name === 'AbortError') return; // cancelled
        throw error;
      }
      watch.begin();
      return this.saveWeb(handle, copy, watch).finally(dropCopy);
    }
    // Firefox and Safari: a download of the compacted copy, streamed from OPFS
    useDocStore.getState().set({ busy: 'saving', message: null });
    try {
      const t0 = performance.now();
      const { file, scratch, checkpoint } = await this.compactedFile(watchSave());
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      await this.cacheSavedWebView();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        void web.removeEntry(scratch);
      }, 60_000);
      useDocStore.getState().set({ isNew: false });
      useDocStore.getState().set({
        ...this.recordSave(checkpoint),
        savedFileBytes: file.size,
        lastWrite: { to: 'file', bytes: file.size, ms: Math.round(performance.now() - t0) },
      });
      this.dropSessionView();
      this.writeSession();
      await this.tidyWebWork();
    } finally {
      useDocStore.getState().set({ busy: null, progress: null });
    }
  }

  // ---- VS Code (VSCODE.md) -----------------------------------------------------------------------
  //
  // The extension owns the document: its file, dirty state, Save, Revert and backups. The page
  // keeps, in its editor's folder of the private file system:
  // - the base: a copy of the document's file, read in place by the engine (its embedded inputs);
  // - the working copy: the manifest and what was embedded since the last save, appended to on
  //   every change, which is also the backup VS Code asks for;
  // - a save on its way out: everything compacted, pulled by the extension, then the new base.

  private vsName(kind: string): string {
    return `${kind}-${++this.vsN}${BITSMIXER_EXTENSION}`;
  }

  /**
   * Opens the editor's document, at the start and at each Retry. What can't be opened is said over
   * the sheet; the engine that is gone is the caller's to say too. `withoutKept`: without its unsaved
   * changes, which the user gave up
   */
  private async startVscode(withoutKept = false): Promise<void> {
    this.vsWaits = true;
    useDocStore.getState().set({ busy: 'opening' });
    try {
      const init = await vs.connect();
      const { name, path, trusted } = init;
      useDocStore.getState().set({ name, path, isTrusted: trusted });
      if (!this.vsInit) this.listenVscode();
      this.vsInit = init;
      // Leftovers of editors that closed or crashed (VSCODE.md, "OPFS")
      await web.sweepEditors().catch(error => console.warn('bitsmixer: the sweep', error));
      if (init.backup && !withoutKept) await this.vsRestore(init);
      else await this.vsOpen(init);
    } catch (error) {
      await this.vsFailed(error);
      if (engineIsGone(error)) throw error;
    } finally {
      useDocStore.getState().set({ busy: null, progress: null });
    }
  }

  private listenVscode(): void {
    askExtensionForDevice();
    vs.onAsk(a => this.answerVscode(a));
    vs.onEvent(e => {
      if (e.event === 'trust') {
        // Trusting the folder lifts Restricted Mode at once: links and secrets are read again
        useDocStore.getState().set({ isTrusted: e.trusted });
        void resolveAll({ again: true });
        this.openSecrets(secretNamesInUse().size > 0);
      } else if (e.event === 'focus') {
        void focusCheck();
        void checkSecretsFile();
        void checkDeviceSecrets();
      } else if (e.event === 'secrets') void checkDeviceSecrets();
      else if (e.event === 'command') runPageCommand(e.command);
      else if (e.event === 'sweep') {
        // Another editor closed: its folder once its page and worker are gone
        setTimeout(() => void web.sweepEditors().catch(() => undefined), SWEEP_DELAY_MS);
      }
    });
  }

  /** The document is shown: the extension takes its edits and saves from now on */
  private async vsOpened(said: Extract<BmRequest, { op: 'opened' }>): Promise<void> {
    await vs.request(said);
    this.vsWaits = false;
    useDocStore.getState().set({ reopen: null });
  }

  /**
   * The document can't be opened: the sheet is covered and says why (reopen-notice.tsx). The file
   * and the backup stay as they are
   */
  private async vsFailed(error: unknown): Promise<void> {
    this.vsWaits = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const { base } = this;
    this.base = null;
    await this.closeContainer(base);
    try {
      if (base) await web.removeEditorEntry(this.vsBaseName);
      await this.removeWork(false);
    } catch (failed) {
      console.warn('bitsmixer: the copies of a document that did not open', failed);
    }
    this.homes.clear();
    const doc = useDocStore.getState();
    doc.set({
      hasFile: false,
      dirty: false,
      message: null,
      reopen: {
        name: doc.name,
        path: doc.path ?? '',
        hasWork: !!this.vsInit?.backup,
        ...reopenReason(error, docErrorText),
      },
    });
    this.show(createManifest());
  }

  /** A copy of a file the extension opened, in this editor's folder, with the copy's progress */
  private async vsCopy(
    what: 'document' | 'backup',
    name: string
  ): Promise<{ handle: FileSystemFileHandle } & BmFileStamp> {
    const o: BmFileStamp & { token: string } = await vs.request({
      op: 'open',
      what,
    });
    try {
      const h = (await web.editorHandle(name, true)) as FileSystemFileHandle;
      const long = o.size > LONG_SAVE_BYTES;
      if (long) useDocStore.getState().set({ progress: { done: 0, total: o.size } });
      await vs.copyIn(o.token, o.size, h, done => {
        if (long) useDocStore.getState().set({ progress: { done, total: o.size } });
      });
      return { handle: h, size: o.size, mtime: o.mtime, mark: o.mark };
    } finally {
      useDocStore.getState().set({ progress: null });
      void vs.request({ op: 'close', token: o.token }).catch(() => undefined);
    }
  }

  /** Opens the copy of the document's file as the base; its manifest, or null */
  private async vsOpenBase(
    copy: { handle: FileSystemFileHandle } & BmFileStamp,
    name: string
  ): Promise<ManifestDoc> {
    const client = await this.client();
    const f = await client.openFile(copy.handle);
    const doc = this.nextId('base');
    let opened;
    try {
      opened = await client.docOpen(doc, f.file, false);
    } catch (error) {
      await client.closeFile(f.file).catch(() => undefined);
      await web.removeEditorEntry(name);
      throw error;
    }
    const parsed = parseManifest(opened.manifest);
    if (!parsed.success) {
      await client.docClose(doc).catch(() => undefined);
      await client.closeFile(f.file).catch(() => undefined);
      await web.removeEditorEntry(name);
      throw new SaidError(readError(parsed.error));
    }
    this.base = { doc, file: f.file, writable: false };
    this.vsBaseName = name;
    this.vsBase = { size: copy.size, mtime: copy.mtime, mark: copy.mark };
    this.homed(opened.entries, doc, false);
    return parsed.manifest;
  }

  /**
   * Opening: the document's file copied in as the base. An empty file is a new sheet, and so is an
   * untitled document, which can start as an example
   */
  private async vsOpen(init: BmInit): Promise<void> {
    const name = this.vsName('base');
    const copy = init.untitled ? null : await this.vsCopy('document', name);
    if (!copy || copy.size === 0) {
      if (copy) await web.removeEditorEntry(name);
      const { start } = init;
      const example = start === undefined ? null : this.exampleManifest(JSON.parse(start));
      await this.reset(example ?? createManifest(), true, example && init.name);
      useDocStore.getState().set({ name: init.name, path: init.path, dirty: !!example });
      await this.vsOpened({ op: 'opened', from: 'new' });
      // VS Code keeps what an untitled document holds only while it counts as changed
      if (example) void vs.request({ op: 'unsaved' }).catch(error => this.fail(error));
      return;
    }
    const manifest = await this.vsOpenBase(copy, name);
    useDocStore.getState().set({
      docId: manifest.id,
      name: init.name,
      path: init.path,
      hasFile: true,
      dirty: false,
      message: null,
    });
    await this.showOpened(manifest);
    await this.vsOpened({ op: 'opened', from: 'file' });
  }

  /**
   * A restore (a window reload, hot exit): the backup is the working copy as it was; the document's
   * file is its base again only when it's still the file the backup was made from (its size, and its
   * time or its contents). Otherwise its entries are refused, and the sheet names the embedded inputs
   * that are lost.
   */
  private async vsRestore(init: BmInit): Promise<void> {
    const client = await this.client();
    // The same working copy, continued: the next backup appends to the side file it came from
    this.vsWorkGen = init.backup?.gen ?? randomSeed().slice(0, 16);
    this.vsWorkName = `work-${this.vsWorkGen}${BITSMIXER_EXTENSION}`;
    const doc = this.nextId('work');
    const { opened, found } = await this.vsOpenBackup(client, doc).catch((error: unknown) => {
      throw keptUnread(error);
    });
    const { vscodeBase, ...rest } = found as ManifestDoc & {
      vscodeBase?: BmFileStamp | null;
    };
    const manifest = rest as ManifestDoc;
    this.vsWorkSize = opened.fileSize;
    this.homed(opened.entries, doc);
    let refused = false;
    let fileManifest: ManifestDoc | undefined;
    if (vscodeBase && !init.untitled) {
      const isSame = ({ size, mtime, mark }: BmFileStamp) =>
        size === vscodeBase.size &&
        (mtime === vscodeBase.mtime ||
          (!!mark && !!vscodeBase.mark && !isOtherFile(vscodeBase.mark, mark)));
      // Its contents are known once it is open
      if (init.file?.size === vscodeBase.size && (isSame(init.file) || vscodeBase.mark)) {
        const name = this.vsName('base');
        const baseCopy = await this.vsCopy('document', name);
        if (isSame(baseCopy)) {
          fileManifest = await this.vsOpenBase(baseCopy, name);
        } else {
          await web.removeEditorEntry(name);
          refused = true;
        }
      } else refused = true;
    } else {
      // Made over an empty file, which may have something in it by now
      refused = !!init.file?.size;
    }
    // The working copy names the base it was made against: kept, so the next backup says it too
    if (!refused) this.vsBase = vscodeBase ?? null;
    const lost = manifest.sources
      .filter(isEmbedded)
      .filter(s => !this.homes.has(s.entry))
      .map(s => (s as { name?: string | null }).name ?? s.id);
    useDocStore.getState().set({
      docId: manifest.id,
      name: init.name,
      path: init.path,
      hasFile: !init.untitled,
      dirty: true,
      // Embedded inputs whose entries aren't here: the file changed since the backup, now or at
      // an earlier restore
      message: lost.length
        ? {
            kind: 'error',
            text: i18n.t('tools.bitsmixer.document.backupLost', { names: lost.join(', ') }),
          }
        : refused
          ? { kind: 'info', text: i18n.t('tools.bitsmixer.document.backupOlder') }
          : null,
    });
    // The file's own content, when it is known, so that undoing the restore leaves it
    await this.pruneSaveDestinations(manifest);
    await loadChainTexts([manifest, fileManifest ?? {}].flatMap(definitionsOf));
    let fileContent: HistorySnapshot | undefined;
    if (!refused) {
      this.show(fileManifest ?? createManifest(), false);
      fileContent = historySnapshot();
    }
    this.show(manifest);
    this.vsServeWork(this.vsWorkSize);
    await this.vsOpened({ op: 'opened', from: 'backup', over: vscodeBase ?? null });
    if (fileContent) recordRestoreStep(fileContent);
    else void vs.request({ op: 'unsaved' }).catch(error => this.fail(error));
  }

  /** The backup copied in and opened as the working copy, and its manifest */
  private async vsOpenBackup(client: BmClient, doc: string) {
    const { handle } = await this.vsCopy('backup', this.vsWorkName);
    const { file } = await client.openFile(handle, { writable: true });
    this.work = { doc, file, writable: true };
    const opened = await client.docOpen(doc, file, true);
    const parsed = parseManifest(opened.manifest);
    if (!parsed.success)
      throw new KeptUnread(
        new SaidError(readError(parsed.error)),
        parsed.error.code === 'newerVersion'
      );
    return { opened, found: parsed.manifest };
  }

  private answerVscode(a: BmAsk): Promise<Record<string, unknown>> {
    switch (a.op) {
      case 'save':
        return this.vsSave(a.saveAs);
      case 'saved':
        this.vsSavedWait?.(a);
        this.vsSavedWait = null;
        return Promise.resolve({});
      case 'backup':
        return this.run(() => this.vsBackup(a.have));
      case 'history':
        return this.vsHistory(a.direction, a.step);
      case 'revert':
        return this.run(async () => {
          await this.vsRevert();
          return { standing: historyStanding().standing };
        });
      case 'release':
        // A file saved as data (links.ts) or a save that went out: gone from the folder
        if (a.src.startsWith('export-')) void web.removeEditorEntry(`${a.src}.bin`);
        return Promise.resolve({});
      default:
        return Promise.reject(new vs.VscodeHostError('bad-ask', a.op));
    }
  }

  /**
   * VS Code asks for a step of its own list. The answer says whether the page did it and whether the
   * document differs from its file now, so the extension never leaves it showing clean with other
   * content.
   */
  private vsHistory(direction: 'undo' | 'redo', step: number): Promise<Record<string, unknown>> {
    return this.vsHistoryGlue.request(direction, step);
  }

  private historyRefused(direction: string, step: number, outcome: string): void {
    console.warn(`bitsmixer: VS Code asked to ${direction} step ${step}: ${outcome}`);
    const isGone = step <= this.vsLostStep;
    useDocStore.getState().set({
      message: {
        kind: isGone ? 'info' : 'error',
        text: i18n.t(`tools.bitsmixer.history.${isGone ? 'beforeSecret' : 'notRestored'}`),
      },
    });
  }

  /**
   * Save and Save As: the sheet compacted into a file the extension pulls. The queue is held until
   * the extension says `saved`, so no change lands in a working copy the save is about to drop.
   */
  private vsSave(saveAs: boolean): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      void this.run(async () => {
        let prepared: Awaited<ReturnType<Documents['vsPrepareSave']>>;
        try {
          this.vsNeedsOpen();
          useDocStore.getState().set({ busy: 'saving', message: null });
          prepared = await this.vsPrepareSave();
        } catch (error) {
          useDocStore.getState().set({ busy: null });
          reject(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        const saved = new Promise<Extract<BmAsk, { op: 'saved' }>>(r => (this.vsSavedWait = r));
        resolve({
          src: prepared.src,
          size: prepared.size,
          docId: this.docId,
          saveAs,
          ...(saveAs ? { pins: this.sessionPins() } : {}),
          standing: prepared.cover.standing,
          next: prepared.cover.next,
          issued: prepared.cover.issued,
        });
        try {
          await this.vsFinishSave(prepared, await saved);
        } finally {
          useDocStore.getState().set({ busy: null });
        }
      });
    });
  }

  private vsNeedsOpen(): void {
    if (this.vsWaits) throw new vs.VscodeHostError('not-opened', 'the document is not open');
  }

  private async vsPrepareSave(): Promise<{
    src: string;
    size: number;
    into: Container;
    handle: FileSystemFileHandle;
    manifest: ManifestDoc;
    checkpoint: HistorySnapshot;
    cover: { standing: number; next: number | null; issued: number };
    add: BmDocAdd[];
    entries: { name: string; blake3?: string }[];
    t0: number;
  }> {
    const t0 = performance.now();
    await this.persistNow();
    await this.foldAll();
    const client = await this.client();
    if (!this.base && !this.work) await this.persist();
    while (isBlockOld()) await this.renewSecrets();
    const checkpoint = historySnapshot();
    const cover = historyStanding();
    const { manifest, add: waiting } = this.current('all', 'save');
    await this.preserveHistoryEntries(manifest);
    const from = (this.base ?? this.work) as Container;
    const fromInfo = await client.docInfo(from.doc);
    const inFrom = new Set(fromInfo.entries.map(e => e.name));
    const add = this.withEntries(waiting, manifest, inFrom);
    const name = this.vsName('save');
    const handle = (await web.editorHandle(name, true)) as FileSystemFileHandle;
    const f = await client.openFile(handle, { writable: true });
    const into = this.nextId('base');
    const res = await client.docCompact(from.doc, into, f.file, {
      manifest: serializeManifest(manifest),
      add,
      drop: unreferencedEntries([...inFrom], manifest),
    });
    vs.serve(name, () => handle.getFile());
    return {
      src: name,
      size: res.fileSize,
      into: { doc: into, file: f.file, writable: true },
      handle,
      manifest,
      checkpoint,
      cover,
      add,
      entries: res.entries,
      t0,
    };
  }

  /** The bytes are in the file (or failed): the saved copy is the new base, the working copy goes */
  private async vsFinishSave(
    p: Awaited<ReturnType<Documents['vsPrepareSave']>>,
    a: Extract<BmAsk, { op: 'saved' }>
  ): Promise<void> {
    const client = await this.client();
    vs.unserve(p.src);
    if (!a.ok) {
      await client.docClose(p.into.doc).catch(() => undefined);
      await client.closeFile(p.into.file).catch(() => undefined);
      await web.removeEditorEntry(p.src);
      useDocStore.getState().set({
        message: {
          kind: 'error',
          text: a.error ?? i18n.t('tools.bitsmixer.document.container.ioError'),
        },
      });
      return;
    }
    this.manifest = p.manifest;
    const oldBase = this.base;
    const oldBaseName = this.vsBaseName;
    this.base = p.into;
    this.vsBaseName = p.src;
    this.homed((await client.docInfo(p.into.doc)).entries, p.into.doc);
    this.applyWritten(p.add, p.entries);
    this.revalue();
    if (oldBase) {
      await this.closeContainer(oldBase);
      await web.removeEditorEntry(oldBaseName);
    }
    await this.removeWork(false);
    this.vsBase = { size: Number(a.size ?? 0), mtime: String(a.mtime ?? ''), mark: a.mark };
    if (a.saveAs) this.pinsHandedOff = true;
    useDocStore.getState().set({
      ...(a.name ? { name: a.name } : {}),
      ...(a.path ? { path: a.path } : {}),
      hasFile: true,
      ...this.recordSave(p.checkpoint),
      lastWrite: {
        to: 'file',
        bytes: Number(a.size ?? 0),
        ms: Math.round((performance.now() - p.t0) * 10) / 10,
      },
    });
  }

  /**
   * A backup: the working copy's bytes from where the last backup of the same working copy ended
   * (`have`); a working copy is appended to and never rewritten, so its first bytes stay as they
   * were (DOCUMENT.md, "The container")
   */
  private async vsBackup(
    have: { gen: string; size: number } | null
  ): Promise<Record<string, unknown>> {
    this.vsNeedsOpen();
    // The extension asks for one backup at a time
    await this.vsDropOldWork();
    await this.persistNow();
    if (!this.work) await this.persist();
    const size = this.vsWorkSize;
    const from = have && have.gen === this.vsWorkGen && have.size <= size ? have.size : 0;
    return { src: this.vsWorkName, gen: this.vsWorkGen, size, from };
  }

  /**
   * Revert: the document from its file again; the working copy and the base go. VS Code keeps the
   * steps up to its save point, so the history does too: they still find their entries in the
   * archive of what the steps kept.
   */
  private async vsRevert(): Promise<void> {
    this.vsWaits = true;
    try {
      await this.vsReadAgain();
    } catch (error) {
      await this.vsFailed(error);
      throw error;
    }
  }

  private async vsReadAgain(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    await this.removeWork(false);
    const base = this.base;
    this.base = null;
    if (base) {
      await this.closeContainer(base);
      await web.removeEditorEntry(this.vsBaseName);
    }
    const archive = this.historyArchive?.container.doc;
    const archived = [...this.homes].filter(([, home]) => home === archive).map(([name]) => name);
    this.homes.clear();
    this.vsBase = null;
    this.keepHistory = true;
    try {
      await this.vsHistoryGlue.revert(() =>
        loadKeepingSavedSteps(() => this.vsOpen(this.vsInit as BmInit))
      );
    } finally {
      this.keepHistory = false;
    }
    if (archive) {
      for (const name of archived) if (!this.homes.has(name)) this.homes.set(name, archive);
      this.checks.add(archived);
    }
  }

  // ---- for the links (links.ts) and the task's checks ---------------------------------------------

  /** The document's folder, for relative links (the desktop) */
  get path(): string | null {
    return useDocStore.getState().path;
  }

  /** The containers now (the task's checks) */
  describe(): Record<string, unknown> {
    return {
      docId: this.docId,
      base: this.base,
      work: this.work,
      homes: Object.fromEntries(this.homes),
      pending: Object.fromEntries(this.pending),
      deadSpace: this.deadSpace,
    };
  }
}

export const documents = new Documents();
