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
  unsaved: boolean;
}

export type AppRequest =
  /** Answered by the window's host, whatever its page does: `AboutAnswer` */
  | { type: 'about' }
  /** The documents open in it: `ListAnswer` */
  | { type: 'list' }
  /** Asks the user to let the agent in: `PermitAnswer`, once they have answered */
  | { type: 'permit' }
  /** Comes to the front, by its host: `FrontAnswer` */
  | { type: 'front' };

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
