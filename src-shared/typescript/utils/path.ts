/** A file's name: the last part of its path, whichever separator the system uses */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}
