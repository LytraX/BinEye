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
export type EntryPlace = { container: string } | { file: string } | { hex: string };

/**
 * A document as it is now, with what no file has yet. The files named (`container`, `file`) are
 * the engine's ids of them: the host gives the server their paths beside the answer, and lets it
 * read those files alone
 */
export interface DocumentCopy extends Pick<OpenDocument, 'name' | 'tool' | 'path'> {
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
  | { type: 'undo'; id: string; wait: number };

export interface AboutAnswer {
  /** When the user last worked in it, in milliseconds since 1970 */
  used: number;
}

export interface ListAnswer {
  documents: OpenDocument[];
  /** The window is still opening: a document may be on its way */
  opening?: true;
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

/** What a page says to a question it doesn't know: its BinEye is the older one */
export interface UnknownAnswer {
  unknown: true;
}
