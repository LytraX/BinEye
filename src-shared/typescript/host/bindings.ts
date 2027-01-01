/**
 * The desktop host's surface (docs/en/architecture/HOST.md): the bindings the C++ host adds to
 * `window` (`src-bin/infrastructure/*Bindings.cpp`, `HostStorage.cpp`, `WindowClose.cpp`), their
 * results and error codes, and the `window.bineye` object its init scripts set.
 *
 * Arguments are passed by the webview as a JSON array and parsed by hand in C++; results are
 * `{ success, ... }` objects. The error codes are the strings in the C++ headers
 * (`FileSystemBindings.h`); a test checks that the two lists match.
 */

import type { Tool } from '../domain/tools';
import type { AppRequest } from '../mcp/app/messages';

/** Error codes of the desktop bindings: the only values of a result's `error` */
export const HostErrorCodes = {
  UserCancelled: 'user-cancelled',
  InvalidArguments: 'invalid-arguments',
  FileNotFound: 'file-not-found',
  FileReadFailed: 'file-read-failed',
  FileWriteFailed: 'file-write-failed',
  FileReadOnly: 'file-read-only',
  FolderReadOnly: 'folder-read-only',
  SaveFileOpen: 'save-file-open',
  DiskFull: 'disk-full',
  SaveStageKept: 'save-stage-kept',
  FileChanged: 'file-changed',
  UnsupportedPlatform: 'unsupported-platform',
  Offline: 'offline',
  Timeout: 'timeout',
  Http: 'http',
  Invalid: 'invalid',
  WouldReplace: 'would-replace',
  Refused: 'refused',
} as const;

export type HostErrorCode = (typeof HostErrorCodes)[keyof typeof HostErrorCodes];

/** A binding's result; `error` is set when `success` is false */
export interface HostResult<E extends HostErrorCode = HostErrorCode> {
  success: boolean;
  error?: E;
}

export interface DialogResult extends HostResult<'user-cancelled' | 'unsupported-platform'> {
  /** The chosen file (UTF-8), when `success` */
  path?: string;
  /** Every chosen file, `path` the first, when several could be chosen */
  paths?: string[];
}

export interface LookedForFile
  extends HostResult<'file-not-found' | 'file-read-failed' | 'invalid-arguments'> {
  /** Where the path leads, when `success` */
  path?: string;
}

export interface ReadFileResult
  extends HostResult<'file-not-found' | 'file-read-failed' | 'invalid-arguments'> {
  /** The file's content, when `success` */
  data?: string;
  /** What the file was (FileMark.h), for the document's next save */
  mark?: string;
}

export interface WriteResult
  extends HostResult<
    | 'file-write-failed'
    | 'file-read-only'
    | 'folder-read-only'
    | 'save-file-open'
    | 'disk-full'
    | 'save-stage-kept'
    | 'file-changed'
    | 'invalid-arguments'
  > {
  /**
   * The only file with all of it, for `save-stage-kept`; after a success, the temporary file beside
   * the written one that couldn't be removed
   */
  path?: string;
  /** What the file is now, after a success and for `file-changed` */
  mark?: string;
}

/**
 * What the update check found. `offline`: no server was reached; the others: a request went out.
 * `http`: an answer with another status than 200, in `status`
 */
export interface UpdateCheckResult extends HostResult<'offline' | 'timeout' | 'http' | 'invalid'> {
  /** The newest released version, `x.y.z`, when `success` */
  version?: string;
  status?: number;
}

/** What the applications menu has of BinEye (`State` in MenuEntry.h) */
export const MenuEntryStates = {
  /** Nothing can be added: the AppImage's files or the data folder can't be told */
  Unavailable: 'unavailable',
  None: 'none',
  /** Our entry, and it starts this AppImage */
  Added: 'added',
  /** Our entry, and it starts another file, in `path` */
  OtherVersion: 'other-version',
  /** An entry of BinEye's name that BinEye didn't write */
  Foreign: 'foreign',
  /** Another program's entry starts this AppImage */
  Elsewhere: 'elsewhere',
} as const;

export type MenuEntryState = (typeof MenuEntryStates)[keyof typeof MenuEntryStates];

/** `state`: how it is after the call, whether it did what it was asked or not */
export interface MenuEntryResult
  extends HostResult<'would-replace' | 'file-write-failed' | 'refused'> {
  state: MenuEntryState;
  path?: string;
}

/** What an agent's client starts BinEye's own server with */
export interface AgentsSetup {
  success: boolean;
  program: string;
  args: string[];
  /** Variables it needs that a client may not pass on */
  env: Record<string, string>;
  translocated: boolean;
}

/** How the desktop app was installed; null for a build that is none of these */
export const InstallKinds = {
  WindowsInstaller: 'windows-installer',
  WindowsPortable: 'windows-portable',
  MacOS: 'macos',
  AppImage: 'appimage',
  MicrosoftStore: 'microsoft-store',
  Snap: 'snap',
  Flatpak: 'flatpak',
} as const;

export type InstallKind = (typeof InstallKinds)[keyof typeof InstallKinds];

export const OsPlatforms = {
  Windows: 'windows',
  MacOS: 'macos',
  Linux: 'linux',
  Android: 'android',
  iOS: 'ios',
  Unknown: 'unknown',
} as const;

export type OsPlatform = (typeof OsPlatforms)[keyof typeof OsPlatforms];

export const PlatformArchitectures = {
  X64: 'x64',
  X86: 'x86',
  Arm64: 'arm64',
  Arm: 'arm',
  Riscv64: 'riscv64',
  Riscv32: 'riscv32',
  Unknown: 'unknown',
} as const;

export type PlatformArchitecture =
  (typeof PlatformArchitectures)[keyof typeof PlatformArchitectures];

/**
 * What the system's clipboard has, by its formats alone (HOST.md, "Paste"). `both`: a text and a
 * picture; `nodes`: a sheet's, copied in BinEye; `none`: nothing of these; `unknown`: the host can't tell
 */
export const CLIPBOARD_KINDS = [
  'unknown',
  'none',
  'files',
  'picture',
  'text',
  'both',
  'nodes',
] as const;
export type ClipboardKind = (typeof CLIPBOARD_KINDS)[number];

/** The storage file's content: string values by key (what the browser keeps in localStorage) */
export type HostStorageValues = Record<string, string>;

/**
 * The storage file read again (`readStorage`): `changed` with its content and change stamp;
 * `unchanged` while it keeps the stamp asked about (nothing read); `none` when there is nothing to
 * take in (no file, an unreadable one kept aside, a failed read): the page keeps what it holds.
 */
export type HostStorageRead =
  | { status: 'changed'; storage: HostStorageValues; stamp: string }
  | { status: 'unchanged' }
  | { status: 'none' };

/** A write of the storage file: when it succeeded, `data` is the file's new change stamp */
export type StorageWriteResult = HostResult<
  'file-write-failed' | 'invalid-arguments' | 'file-changed'
> & { data?: string };

/** An agent's server that the user let in, by its session */
export interface ConnectedAgent {
  session: string;
  /** What the client calls itself: plain text, bounded */
  name: string;
}

/** What an agent's server asks this window (src-shared/typescript/mcp/app/messages.ts) */
export interface AgentQuestion extends ConnectedAgent {
  /** The host's number of it, for `agentsAnswer` */
  id: number;
  request: AppRequest | null;
}

export type AgentsEvent =
  | { type: 'question'; question: AgentQuestion }
  /** Its server waits for it no longer, and may ask again: a change not made yet isn't made */
  | { type: 'off'; id: number }
  /** Nobody waits for that question's answer any more */
  | { type: 'gone'; id: number }
  /** The agents connected now, when they change */
  | { type: 'agents'; agents: ConnectedAgent[] };

/**
 * `window.bineye`, set by the desktop host's init scripts before the page's scripts run. In the
 * browser, the PWA and VS Code it is absent.
 */
export interface BinEyeHostGlobals {
  os?: {
    platform: OsPlatform;
    arch: PlatformArchitecture;
  };
  backend?: {
    implementation: 'cpp';
    /** The MSIX package's full name, or null when the app isn't packaged */
    msPackageName: string | null;
    installKind: InstallKind | null;
  };
  /** The command line: a file to open, or why the arguments were refused */
  args?: {
    error: string | null;
    filePath: string | null;
    /**
     * The window's id, when an agent's server started it (`--fresh`): the last session's documents
     * stay away
     */
    fresh?: string | null;
  };
  /**
   * The storage file, read when the document was created (every load and reload). null when the
   * host couldn't read it: nothing must be written over it then.
   */
  storage?: HostStorageValues | null;
  /** The name of the unreadable storage file the host kept aside at this load, or null */
  storageUnreadable?: string | null;
  /** The file's change stamp (size and modification time) at load; null when it couldn't be read */
  storageStamp?: string | null;
  /**
   * Reads the storage file again, now (synchronously, as at load), unless it still has the stamp
   * `since`. Another window's writes are taken in this way: when the window gets the focus, and
   * before each write of the file, so a write never puts back an old copy of them.
   */
  readStorage?: (since?: string | null) => HostStorageRead;
  /** The ids of the other BinEye windows that run now, `args.fresh` of an agent's among them */
  otherWindows?: () => string[] | null;
  /**
   * Set by the app: called by the host when the window is asked to close; the window closes when
   * the returned promise settles, or after a timeout, unless the page says that it asks the user
   * (`closeAsks`). It stays open when the promise gives false.
   */
  beforeClose?: () => Promise<boolean | undefined> | undefined;
  /**
   * Set by the app: called by the host to open a document the OS handed to the running app
   * (macOS); the app asks about unsaved changes first, like the toolbar's Open does.
   */
  openFile?: (path: string) => void;
  /** Set by the app: the clipboard has another kind of content now (`clipboardKind`) */
  clipboard?: (kind: ClipboardKind) => void;
  /** Set by the app: what the agents' servers ask, and which are connected (HOST.md, "Agents") */
  agents?: (event: AgentsEvent) => void;
}

/** The desktop bindings: functions on `window`, only in the desktop app */
export interface DesktopBindings {
  __bmHistoryMenu?(editing: boolean, undo: boolean, redo: boolean): Promise<void>;
  /** macOS: whether the menu's *Settings…* and *Close* can act in the page (`src-app/ui/app-menu.ts`) */
  __appMenu?(settings: boolean, close: boolean): Promise<void>;
  /**
   * Args `[filterName, filterExtensions, folder]`, for example `['BinEye Files',
   * '*.words.bineye;*.bineye']`. `folder`: where the dialog starts; one that isn't
   * a folder is passed over. The app gives the remembered one (utils/dialog-folders.ts).
   * `many`: several files may be chosen
   */
  showOpenDialog(
    filterName?: string,
    filterExtensions?: string,
    folder?: string,
    many?: boolean
  ): Promise<DialogResult>;
  /** The system's dialog that chooses a folder; `folder`: where it starts, as the open dialog's */
  showFolderDialog?(folder?: string): Promise<DialogResult>;
  /**
   * `defaultExt` without the dot (`words.bineye`): the path given has it, unless another ending was
   * typed; the dialog asks before replacing that file. `folder`: where it starts, as the open
   * dialog's
   */
  showSaveDialog(
    suggestedName?: string,
    filterName?: string,
    filterExtensions?: string,
    defaultExt?: string,
    folder?: string
  ): Promise<DialogResult>;
  /** The file's bytes as a string (no newline translation) */
  readFile(path: string): Promise<ReadFileResult>;
  /** Writes the string's bytes (binary mode: no newline translation) */
  writeFile(path: string, content: string, was?: string): Promise<WriteResult>;
  /** Standard base64 (padding required, no line breaks); invalid input is `invalid-arguments` */
  writeBinaryFile(path: string, base64: string): Promise<WriteResult>;
  /**
   * http(s) and mailto URLs only. Rejects with `{ error: string }` on a refused URL or a failed
   * open (the host never throws across the binding boundary, HOST.md#bindings); the app catches
   * it in `src-app/ui/markdown-links.tsx`.
   */
  openExternalUrl(url: string): Promise<null>;
  /**
   * Replaces the storage file with `json` (a JSON object of string values; anything else is
   * `invalid-arguments`), atomically. With `since`, only while the file has that change stamp:
   * `file-changed` when another window wrote it since
   */
  writeStorage(json: string, since?: string): Promise<StorageWriteResult>;
  /**
   * Whether a file is there, and where its path leads in the file system's own spelling (`path`).
   * `file-not-found` only when the system says so; `file-read-failed` when it can't tell. It may
   * take as long as a network folder that sleeps
   */
  lookForFile?(path: string): Promise<LookedForFile>;
  /** Lets BitsMixer open a file the user chose in an earlier session: one of the recent documents */
  approveRecent?(path: string): Promise<HostResult<'invalid-arguments'>>;
  /**
   * The page asks the user about the close that `beforeClose` was called for: the window is brought
   * to the front and waits for the answer. Asked to close again, the host calls `beforeClose` again,
   * and closes a page that doesn't say this in time
   */
  closeAsks?(): Promise<null>;
  /**
   * Brings the window of a tool's sidebar to the front, restored if it's minimized, with the focus;
   * `success` is false while there's none. On Wayland the compositor decides
   */
  raiseSidebarWindow(tool: Tool): Promise<{ success: boolean }>;
  /**
   * Whether the page is to open the window of a tool's sidebar: it was open at the app's last quit,
   * or before this page was loaded again. The host reads the first once, at its start, so only one
   * of several running BinEyes opens it (HOST.md, "The sidebar's window")
   */
  sidebarWindowWasOpen(tool: Tool): Promise<{ success: boolean; open: boolean }>;
  /**
   * What *Appearance* is and the mode that's shown: the web view's own colours, and those of a
   * sidebar's window before its page paints
   */
  showAppearance?(
    appearance: 'system' | 'light' | 'dark',
    shown: 'light' | 'dark'
  ): Promise<{ success: boolean }>;
  /** What is on the clipboard now; `window.bineye.clipboard` tells its changes */
  clipboardKind?(): Promise<{ success: boolean; kind: ClipboardKind }>;
  /**
   * The web view pastes, as at Ctrl+V: a `paste` event of the user's own follows, with the files
   * and pictures a page can't read by itself
   */
  pasteClipboard?(): Promise<{ success: boolean }>;
  /**
   * Asks BinEye's server for the newest version (UPDATES.md). Only in a copy with no updater of
   * its own: there's no such function in the Store's and the snap's
   */
  checkForUpdate?(): Promise<UpdateCheckResult>;
  /**
   * The AppImage's entry in the applications menu (HOST.md, "The applications menu"). This and the
   * two below are there only in an AppImage
   */
  menuEntry?(): Promise<MenuEntryResult>;
  /**
   * Adds the entry, or changes ours to start this AppImage. `would-replace`: a file is there that
   * BinEye didn't write, and `replace` isn't given
   */
  addToMenu?(replace?: boolean): Promise<MenuEntryResult>;
  /** Takes away the files `addToMenu` wrote */
  removeFromMenu?(): Promise<MenuEntryResult>;
  /**
   * The agents connected and the questions not answered yet, for a page that has just loaded: the
   * host tells what comes later through `window.bineye.agents`. This and the other `agents…`
   * functions are there only in a build with the engine (HOST.md, "Agents")
   */
  agentsReady?(): Promise<{
    success: boolean;
    agents: ConnectedAgent[];
    questions: AgentQuestion[];
  }>;
  /** The files open in this window: their marks in its entry are made anew */
  agentsFiles?(paths: string[]): Promise<{ success: boolean }>;
  /** The user works in this window now */
  agentsUsed?(): Promise<{ success: boolean }>;
  /** Answers a question, as JSON. `files`: the engine's files it names, which its server may read */
  agentsAnswer?(id: number, answer: string, files?: string[]): Promise<{ success: boolean }>;
  /** Ends an agent's session in every window */
  agentsStop?(session: string): Promise<{ success: boolean }>;
  /**
   * The program an agent's client starts, with `args` and `env`. `translocated`: macOS runs this
   * copy from a place that changes at each start, so no setup with its path would keep working
   */
  agentsSetup?(): Promise<AgentsSetup>;
  /** Internal: the page's answer to the host's close request (`beforeClose`) */
  readyToClose(): Promise<null>;
}
