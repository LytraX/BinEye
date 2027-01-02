/**
 * What the program that runs this script gives it (src-shared/cpp/headless/script_host.cpp puts it
 * there as `bineyeHost`). A value's bytes stay in the program: the script asks for a window of one.
 */
import type { BmPieceReply } from '../tools/bitsmixer/client/types';
import { hiddenOwner, isHiddenNode } from '../tools/bitsmixer/projection/hidden-ids';
import { parentOf, type LinkPlatform, type OpenFailure } from '../tools/bitsmixer/links/rules';
import type { RunError } from './output';

/** The encodings `TextDecoder` is used with here */
export type HostEncoding = 'utf-8' | 'utf-16le' | 'utf-16be';

/**
 * Why a path given to a server is refused before any byte of it is read or written: outside every
 * folder the user allowed, only allowed to be read, in the app's own data folder, or reached
 * through a share of this computer rather than its drive
 */
export type GuardFailure = 'outside' | 'readOnly' | 'dataFolder' | 'localShare';

const GUARD_FAILURES: ReadonlySet<string> = new Set<GuardFailure>([
  'outside',
  'readOnly',
  'dataFolder',
  'localShare',
]);

export const isGuardFailure = (failure: string): failure is GuardFailure =>
  GUARD_FAILURES.has(failure);

/**
 * A file open in the engine, as its input values name it (`{ file }`), or why it can't be. A
 * refusal says nothing of where the path leads: only, for a share of this computer, the drive's
 * own path, from the path as given
 */
export type HostFile =
  | { file: string; size: number }
  | { error: OpenFailure }
  | ({ error: GuardFailure } & Refused);

/**
 * What a refusal tells besides its kind: for `localShare`, the drive's own path; for `outside`,
 * the folder of the user's list that the path as given lies in, and whether that folder is gone, or
 * the sandbox BinEye runs in doesn't show it
 */
export interface Refused {
  drive?: string;
  allowed?: string;
  gone?: true;
  unseen?: true;
  /** A file or folder open whose place its volume can't tell */
  unknown?: true;
}

/** Everything on stdin as a file, or why it can't be one: `noSpace` in the temporary folder */
export type HostStdin = { file: string; size: number } | { error: 'denied' | 'noSpace' };

export type HostStream = 'stdout' | 'stderr';

/** Why a result can't be written into a file (src-shared/cpp/headless/output_file.h) */
export type OutputFailure =
  | 'exists'
  | 'noFolder'
  | 'isFolder'
  | 'denied'
  | 'locked'
  | 'noSpace'
  /** A name Windows keeps for a device, one ending in a dot or a space, or one with a colon */
  | 'badName'
  /** A file to replace that its owner marked read-only: it stays */
  | 'readOnlyFile'
  /** A document that is open in BinEye: its file is never changed behind its back */
  | 'openInApp'
  /** An error of the system's none of the others is, with its code */
  | `failed:${number}`
  | GuardFailure;

/** What came of asking a window of BinEye (src-shared/cpp/running/links.h) */
export interface WindowAnswer {
  window: string;
  /**
   * `late`: it's there, and didn't answer in time. `version`: it speaks another version of the
   * messages. `closed`: agents may not use BinEye, as its settings say
   */
  outcome: 'answered' | 'late' | 'gone' | 'version' | 'closed';
  /** The window's own version of BinEye, and of the messages, where it told them */
  app?: string;
  protocol?: number;
  result?: unknown;
  /** The window's own files that the result names, by their names there: each as `openShared` takes it */
  files?: Record<string, string>;
}

export interface HeadlessHost {
  platform: LinkPlatform;
  /** Whether two names that differ only in case are one file in a folder, as its volume says */
  caselessAt(folder: string): boolean;
  /** Opens a file to read; `path` is absolute, or relative to the program's folder */
  /** `releasable`: a batch's file, which `releaseFile` closes though the engine keeps parts of it */
  openFile(path: string, releasable?: boolean): HostFile;
  /**
   * Opens a file that a window said is its own document's, by the name `WindowAnswer.files` has for
   * it: the one way past the allowed folders. `releasable` as in `openFile`; a releasable file
   * can't be opened as a container
   */
  openShared(name: string, releasable?: boolean): HostFile;
  /** Lets go of a file `openFile` opened releasable: nothing reads it after */
  releaseFile(file: string): void;
  /** A folder's entries, each as what it leads to; `link` for one reached through a link or junction. Null when it can't be read */
  listFolder(
    path: string
  ): { name: string; kind: 'file' | 'folder' | 'other'; link?: true }[] | null;
  /** One of the program's embedded files as text (`reference.json`), or null */
  resource(name: string): string | null;
  /** The texts of the files of the chain library on this machine, which the app keeps */
  libraryChains(): string[];
  /**
   * From now on, every path read or written must lie in a folder the user allowed: these, and
   * those of the app's settings, read again at each path. Once only: nothing takes it back
   */
  guardFolders(read: readonly string[], write: readonly string[]): void;
  /** Reads stdin to its end, into a temporary file */
  openStdin(): HostStdin;
  /** Writes text. A failed write to stdout ends the program with an error, whatever `main` gives */
  write(stream: HostStream, text: string): void;
  /** Writes all the bytes of a node's output to stdout; the reply of its last window */
  writeValue(node: string, port: string, shown?: readonly string[]): string;
  isTerminal(stream: HostStream): boolean;
  /**
   * A file to write a result into, by its absolute path. It has no name of its own until
   * `finishOutput`: dropped, or with the program ended, it leaves nothing. An existing file is
   * replaced only with `replace`
   */
  createOutput(
    path: string,
    replace: boolean
  ): { output: string } | ({ error: OutputFailure } & Refused);
  /** Writes text as UTF-8; null once it's written */
  writeOutput(output: string, text: string): OutputFailure | null;
  /** Writes the bytes that a text in base64 is of; null once they're written */
  writeOutputBase64(output: string, base64: string): OutputFailure | null;
  /**
   * Writes all the bytes of a node's output into the file; the reply of its last window, with
   * `failure` where the file couldn't take them
   */
  writeOutputValue(output: string, node: string, port: string, shown?: readonly string[]): string;
  /** Gives the file its name; its size in bytes */
  finishOutput(output: string): { size: number } | ({ error: OutputFailure } & Refused);
  dropOutput(output: string): void;
  /**
   * A temporary file of the program's own, gone with it, that the engine may write a document's
   * container into (`docCreate`, `docCompact`)
   */
  scratchFile(): { file: string; size: number } | { error: 'noSpace' };
  /** Writes all of a scratch file's bytes into a result's file; null once they're written */
  writeOutputFile(output: string, file: string): OutputFailure | null;
  /** What is at a path, followed through links; null for nothing */
  fileKind(path: string): 'file' | 'folder' | 'other' | null;
  /**
   * From now on, how long the engine may be waited for, and the script compute; null for no limit.
   * With `waitsOnly` the script itself is never stopped: only its waits end
   */
  setDeadline(seconds: number | null, waitsOnly?: boolean): void;
  /**
   * The next line of stdin, once it comes, a message each; null once stdin has ended. What was
   * written to stdout is out before it waits
   */
  nextMessage(): string | null;
  /**
   * Hears each message that comes while the engine works on a call. `stop` ends the call's waits
   * as its deadline would; `later` keeps it for `nextMessage`; anything else drops it, dealt with
   */
  listen(heard: (message: string) => 'stop' | 'later' | 'done'): void;
  /**
   * An environment variable; null when it isn't set, `notText` for a value that isn't Unicode. A
   * server for an agent can't ask for one
   */
  environment(name: string): { value: string } | { error: 'notText' } | null;
  /**
   * The secrets kept on this computer: a request and its answer, both JSON
   * (commands/device-secrets.ts). A server for an agent can't ask
   */
  deviceSecrets(request: string): string;
  /** A file's size and when it was last written, to tell that it changed; null for nothing there */
  fileStamp(path: string): string | null;
  /** `path` in full */
  absolutePath(path: string): string;
  /** `path` with its links followed; null when nothing is there */
  realPath(path: string): string | null;
  /** Whether a drive letter is a mapped network drive; no share is touched */
  remoteDrive(letter: string): boolean;
  /** At most `length` bytes of an open file */
  readFile(file: string, offset: number, length: number): ArrayBuffer;
  /** An engine command and its reply, both JSON (session/session.h) */
  command(json: string): string;
  /**
   * A window of a node's output, once it's there: the reply as JSON, and its bytes. The outcome
   * `waiting`, which no page gets, says that it never comes: an input it needs is the page's to
   * give. `outOfTime`: the deadline is over. A length of `Number.MAX_SAFE_INTEGER - 1` waits for the
   * whole value, and the reply has its size; its bytes are at most one window's. `shown` and
   * `runCovered` as `BmRequestOptions` has them; a server for an agent shows no secret, whatever it
   * gives here
   */
  window(
    node: string,
    port: string,
    offset: number,
    length: number,
    shown?: readonly string[],
    runCovered?: boolean
  ): { reply: string; bytes: ArrayBuffer };
  /** Whether a file is open in a running BinEye; false too for one outside the allowed folders */
  openInApp(path: string): boolean;
  /** What Settings, Agents says now: whether agents may use BinEye, and those always allowed */
  agentSettings(): { on: boolean; allowed: string[] };
  /** `BinEye --mcp` only, once, before the rest of what follows; `version`, the app's own */
  linkWindows(version: string): void;
  /** The ids of the BinEyes that run; with none beside `besides`, waits this long for another */
  windows(seconds: number, besides?: readonly string[]): string[];
  /**
   * Asks windows the same, all at once, and gives what came of each within `seconds`. The call's
   * deadline, a cancel and the user's *Stop* end the wait. With `front`, each may come to the front
   */
  askWindows(
    request: string,
    windows: readonly string[],
    seconds: number,
    front: boolean
  ): WindowAnswer[];
  /** The client's name, for the windows; before the first question */
  nameAgent(name: string): void;
  /** The user let the agent in: every window shows it from now on, those opened later too */
  showAgent(): void;
  /** The user stopped this server's session */
  agentStopped(): boolean;
  /**
   * Starts BinEye as a program of its own, which outlives this one; false when it can't. `fresh`:
   * another one, with none of the last session's documents
   */
  startApp(fresh?: boolean): boolean;
  /** A string as UTF-8, half a surrogate pair as U+FFFD */
  encodeUtf8(text: string): ArrayBuffer;
  /**
   * Bytes as a string by the Encoding Standard, a byte order mark dropped unless `keepBom`; null
   * when `fatal` and they aren't valid
   */
  decodeText(
    encoding: HostEncoding,
    bytes: ArrayBufferLike,
    offset: number,
    length: number,
    fatal: boolean,
    keepBom: boolean
  ): string | null;
  /** The lowercase SHA-256 of bytes, by the engine */
  sha256(bytes: ArrayBufferLike, offset: number, length: number): string;
  /** Fills the window with the system's random bytes */
  fillRandom(bytes: ArrayBufferLike, offset: number, length: number): void;
}

/**
 * The key and values of a file's refusal: the path as given, the folder to allow, from the path as
 * given, and for a share of this computer the drive's own path where it has one
 */
export function refusedFile(
  path: string,
  opened: HostFile
): { key: string; values: { path: string; folder: string; drive?: string } } {
  const error = 'error' in opened ? opened.error : 'missing';
  const refused: Refused =
    'error' in opened && isGuardFailure(opened.error) ? (opened as Refused) : {};
  const { drive, allowed } = refused;
  const folder = parentOf(bineyeHost.absolutePath(path), bineyeHost.platform);
  return {
    key: `cli.file.${error}${refusalKind(error, refused)}`,
    values: { path, folder: allowed ?? folder, ...(drive ? { drive } : {}) },
  };
}

/**
 * The end of a refusal's key: `outside` of a folder the user allowed already says why it is
 * refused all the same, rather than asking to allow it
 */
export function refusalKind(error: string, refused: Refused): string {
  const { drive, allowed, gone, unseen, unknown } = refused;
  if (error === 'localShare' && !drive) return 'Elsewhere';
  if (error !== 'outside') return '';
  if (unknown) return 'Unknown';
  if (allowed === undefined) return '';
  if (unseen) return 'Unseen';
  return gone ? 'Gone' : 'Allowed';
}

declare global {
  var bineyeHost: HeadlessHost;
}

/** An engine command's reply; one it refuses throws an `EngineRefusal` */
export function engineCommand(cmd: Record<string, unknown>): Record<string, unknown> {
  const reply = JSON.parse(bineyeHost.command(JSON.stringify(cmd))) as Record<string, unknown>;
  if (reply.ok === true) return reply;
  throw new EngineRefusal((reply.error ?? {}) as EngineError);
}

export type EngineError = NonNullable<BmPieceReply['error']>;

export class EngineRefusal extends Error {
  readonly error: EngineError;

  constructor(error: EngineError) {
    super(error.message ?? error.key ?? error.code);
    this.error = error;
  }
}

/**
 * What the engine or the program's own functions throw when they fail: an engine's refusal, or the
 * `InternalError` a host function throws (src-shared/cpp/headless/script_host.cpp). Anything else is
 * a mistake of the script's
 */
export const isHostFailure = (error: unknown): boolean =>
  error instanceof EngineRefusal || (error instanceof Error && error.name === 'InternalError');

/** An engine's error as a run prints it: on a node the document has */
export function runError({ key, code, message, values, node }: EngineError, at?: string): RunError {
  // Only an error with a key has a sentence; another's message is all there is to show
  const said = key ? values : { ...(message ? { message } : {}) };
  return {
    key: key ?? `engine.errors.${code ?? 'failed'}`,
    ...(said && Object.keys(said).length ? { values: said } : {}),
    ...nodeFields(node ?? at),
  };
}

/** A node as a run prints it: the document's, and the way to one inside a chain */
export function nodeFields(id: string | undefined): Pick<RunError, 'node' | 'path'> {
  const path = documentNode(id);
  if (!path) return {};
  return { node: path.split('/')[0], ...(path.includes('/') ? { path } : {}) };
}

/** The document's node that an engine's one is, or works for */
export function documentNode(id: string | undefined): string | undefined {
  return id && isHiddenNode(id) ? hiddenOwner(id) : id;
}
