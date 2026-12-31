/**
 * What BinEye's own server asks a window of the app, and what the window's page answers: the
 * bodies of the messages src-shared/cpp/running carries. The app imports these types too. A change
 * that an older side would misread raises `kProtocol` there (window.h)
 */

/** A document open in a window */
export interface OpenDocument {
  /** One document in one window: another once it is closed, or another takes its place */
  id: string;
  name: string;
  tool: 'bitsmixer' | 'words';
  /** Its tool is the one the window shows: the other tool keeps its document meanwhile */
  onScreen: boolean;
  sheets: { id: string; name: string }[];
  /** The id of the sheet shown in its tool */
  shown?: string;
  /** The nodes selected on the sheet shown, by their ids there, and their names */
  selected?: { id: string; name: string }[];
  unsaved: boolean;
  /** Its file, where it has one and `list` asks for the paths */
  path?: string;
}

/**
 * Where the bytes of an embedded source are, which the copy of a document doesn't hold: an entry of
 * a container the app has open, a file it copies from at the next write, or nowhere but here
 */
export type EntryPlace =
  | {
      container: string;
      /** Its size and CRC in the file the app has open: another may be at that path now */
      mark?: string;
    }
  | { file: string }
  | { hex: string };

/**
 * A document as it is now, with what no file has yet. The files named (`container`, `file`) are
 * the engine's ids of them: the host gives the server their paths beside the answer, and lets it
 * read those files alone
 */
export interface DocumentCopy extends Pick<OpenDocument, 'name' | 'tool' | 'path'> {
  unsaved?: boolean;
  /** The sheet shown in its tool */
  shown?: OpenDocument['sheets'][number];
  /** Changes with the document's content, and is never one of another document */
  revision: string;
  /** Of `content`: other text can say the same document after a write */
  stamp: string;
  /** What Save would write, as text; left out when the server has it (`have`) */
  content?: string;
  /** The embedded entries the content names */
  entries?: Record<string, EntryPlace>;
  /** By sheet, the size of each node that was drawn: width and height */
  sizes?: Record<string, Record<string, readonly [number, number]>>;
}

export type AppRequest =
  /** Answered by the window's host, whatever its page does: `AboutAnswer` */
  | { type: 'about' }
  /** The documents open in it: `ListAnswer`. `paths`: to find the one an agent names by its path */
  | { type: 'list'; paths?: true }
  /** The documents the user opened or saved last: `RecentAnswer`. `id`: that one alone */
  | { type: 'recent'; id?: string }
  /** Asks the user to let the agent in: `PermitAnswer`, once they have answered */
  | { type: 'permit' }
  /** Comes to the front, by its host: `FrontAnswer` */
  | { type: 'front' }
  /** A document's copy: `DocumentAnswer`. `have`: the stamp of one the server has */
  | { type: 'document'; id: string; have?: string }
  /**
   * Puts `content` in the place of what `revision` holds, as one step of the user's undo:
   * `ApplyAnswer`. `wait`: how long it may wait for a user in the middle of something, in
   * milliseconds
   */
  | { type: 'apply'; id: string; revision: string; content: string; wait: number }
  /** Undoes the last step, where it is one this agent made: `UndoAnswer` */
  | { type: 'undo'; id: string; wait: number }
  /**
   * Shows a sheet with the nodes given in view, selected where the tool selects nodes: `ShowAnswer`.
   * `monitor`: the one node in the sidebar too
   */
  | { type: 'show'; id: string; sheet: string; nodes: string[]; monitor?: true; wait: number }
  /**
   * A sheet drawn as the app's Export does: `PictureAnswer`. `nodes`: those alone, with the wires
   * between them. `scale` is a PNG's; `fit`: the largest scale that keeps it in these instead
   */
  | {
      type: 'picture';
      id: string;
      sheet: string;
      nodes: string[];
      format: PictureFormat;
      scale?: number;
      fit?: { scale: number; side: number; bytes: number };
      wait: number;
    }
  /**
   * A new document, where the window has none of the tool's: `PlacedAnswer`. `sheet`: its first
   * sheet's name
   */
  | { type: 'create'; tool: 'bitsmixer' | 'words'; sheet?: string; wait: number }
  /** The same for a file, whose path the window's host lets the page read: `PlacedAnswer` */
  | { type: 'open'; path: string; wait: number }
  /**
   * Saves a document over its file, or into `path`, where nothing may be: `SaveAnswer`. `own`: this
   * agent made its file, so the user isn't asked
   */
  | { type: 'save'; id: string; path?: string; own?: true; wait: number }
  /** Asks the user whether the agent may save over a document's file: `LeaveAnswer` */
  | { type: 'saveLeave'; id: string }
  /** Closes a document: `CloseAnswer`. `discard`: with changes that are in no file too */
  | { type: 'close'; id: string; discard?: true; wait: number };

export interface AboutAnswer {
  /** When the user last worked in it, in milliseconds since 1970 */
  used: number;
}

export interface ListAnswer {
  documents: OpenDocument[];
  /** The window is still opening: a document may be on its way */
  opening?: true;
}

export interface RecentAnswer {
  /** The user keeps such a list */
  keep: boolean;
  /** The newest first. The paths are for the server alone, never for the agent */
  documents: {
    id: string;
    path: string;
    /** Where that led when it was noted, where that is another path */
    file?: string;
    tool: OpenDocument['tool'];
    /** When it was last opened or saved, in milliseconds since 1970 */
    at: number;
    /** The system said that the file isn't there */
    missing?: true;
    /** Of one asked for by `id`: the system didn't say whether it's there, or not in time */
    unread?: true;
  }[];
}

export interface PermitAnswer {
  /** `later`: they closed the question without an answer, and may be asked again */
  answer: 'once' | 'always' | 'no' | 'later';
}

export interface FrontAnswer {
  /** It is in front now, as the system says after it was asked */
  front: boolean;
}

export type DocumentAnswer = DocumentCopy | { gone: true };

/**
 * Why nothing was changed. `busy`: the user is in the middle of something. `refused`: the app takes
 * no edits of this document now, in its own words
 */
export type NotChanged = { gone: true } | { busy: true } | { refused: string };

/** `changed`: it isn't that revision any more */
export type ApplyAnswer = { revision: string } | { changed: true } | NotChanged;

/** `not`: the last step isn't this agent's, or there is none */
export type UndoAnswer = { revision: string; undone: string } | { not: true } | NotChanged;

/** `changed`: a sheet or a node of it isn't there any more. `notMonitor`: no node for the sidebar */
export type ShowAnswer = { shown: true } | { changed: true } | { notMonitor: true } | NotChanged;

export type PictureFormat = 'svg' | 'png';

/**
 * `changed`: the sheet or a node isn't there any more. `number`: a number sheet, which has no
 * picture. `empty`: no nodes. `secret`: every node asked for is made with one. `held`: the sheet shown can't be left now, without losing something
 */
export type PictureAnswer =
  | {
      /** An SVG's text, or a PNG's bytes in base64 */
      data: string;
      width: number;
      height: number;
      /** A PNG's */
      scale?: number;
      /** Not every result was there in time */
      late?: true;
      /** How many nodes made with a secret aren't in it */
      leftOut?: number;
    }
  | { changed: true }
  | { number: true }
  | { empty: true }
  | { secret: true }
  | { held: true }
  | NotChanged;

/** `taken`: the window has a document of that tool, which nothing takes the place of */
export type PlacedAnswer =
  | { id: string; name: string; revision: string }
  | { taken: true }
  | { busy: true }
  | { refused: string };

/**
 * `ask`: the user is asked first (`saveLeave`). `no`: they said no. `noFile`: it has none that can
 * be written. `exists`: something is at `path`
 */
export type SaveAnswer =
  | { revision: string; name: string; path: string }
  | { ask: true }
  | { no: true }
  | { noFile: true }
  | { exists: true }
  | NotChanged;

export interface LeaveAnswer {
  /** `later`: they closed the question without an answer, and may be asked again */
  answer: 'save' | 'no' | 'later';
}

/** `unsaved`: it has changes that are in no file, and stays open */
export type CloseAnswer = { closed: true } | { unsaved: true } | NotChanged;

/** What a page says to a question it doesn't know: its BinEye is the older one */
export interface UnknownAnswer {
  unknown: true;
}
