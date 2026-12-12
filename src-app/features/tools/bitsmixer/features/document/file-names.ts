/**
 * A file as the document knows it: its name from its path, and what tells a picked File from another.
 */

export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export function webFileStamp(file: File): string {
  return `${file.size}:${file.lastModified}`;
}
