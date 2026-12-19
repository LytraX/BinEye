/**
 * The files the call under way has given their names: a call that is stopped after that has to say
 * so, whatever else it gives
 */
export interface WrittenFile {
  path: string;
  /** A document, whose revision the next change of it takes */
  document: boolean;
}

let files: WrittenFile[] = [];

export function noteWritten(path: string, document = false): void {
  files.push({ path, document });
}

/** Those since it was last asked */
export function takeWritten(): WrittenFile[] {
  const taken = files;
  files = [];
  return taken;
}
