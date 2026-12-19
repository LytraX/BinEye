/**
 * What the call under way has changed for good, the files it gave their names and the documents it
 * changed in a window: a call that is stopped after that has to say so, whatever else it gives
 */
export interface WrittenFile {
  path: string;
  /** A document, whose revision the next change of it takes */
  document: boolean;
}

let files: WrittenFile[] = [];

/** A document changed in a window: its revision then, or null where the window didn't say */
export interface ChangedOpen {
  revision: string | null;
}

let changedOpen: ChangedOpen | null = null;

export function noteChanged(changed: ChangedOpen): void {
  changedOpen = changed;
}

/** The last since it was last asked */
export function takeChanged(): ChangedOpen | null {
  const taken = changedOpen;
  changedOpen = null;
  return taken;
}

export function noteWritten(path: string, document = false): void {
  files.push({ path, document });
}

/** Those since it was last asked */
export function takeWritten(): WrittenFile[] {
  const taken = files;
  files = [];
  return taken;
}
