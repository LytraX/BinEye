/**
 * What a paste on the sheet brings, by what is on the clipboard (UI.md, "Pasting on the sheet"):
 * a picture, files, or text, as text or as the bytes its hex says. Pure.
 */
import { hexOnly } from '@shared/tools/bitsmixer/hex-paste';
import { baseName } from '@shared/utils/path';
import { droppedFiles, type DropItem } from './file-drop';

/** The clipboard, as a paste event gives it (`DataTransfer`) */
export interface Clipboard {
  files: ArrayLike<File>;
  items?: ArrayLike<DropItem>;
  getData(type: string): string;
}

export type Pasted =
  /** A copied picture, of no file: the browser gives it a name of its own */
  | { kind: 'picture'; file: File }
  | { kind: 'files'; files: File[]; folders: number }
  /** `hex`: the text says bytes and nothing else */
  | { kind: 'text'; text: string; hex: Uint8Array | null };

/**
 * What the clipboard's content becomes, or null when nothing on it can be used. The tool's own
 * nodes, once they can be copied, are asked for first. `onFile`: as `droppedFiles` has it
 */
export function pastedKind(
  data: Clipboard,
  onFile?: (file: File, item: DropItem) => void
): Pasted | null {
  const entries = new Set<File>();
  const { files, folders } = droppedFiles(data, (file, item) => {
    if (item.webkitGetAsEntry?.()) entries.add(file);
    onFile?.(file, item);
  });
  const text = data.getData('text/plain');
  const [first] = files;
  const picture = files.length === 1 && isPicture(first) && !entries.has(first);
  const namesThem =
    files.length + folders > 0 &&
    (namesFiles(text, files, folders) ||
      (picture && isItsAddress(text, data.getData('text/html'))));
  // A picture can come with the end of its line
  if (text && !namesThem && !(picture && !text.trim()))
    return { kind: 'text', text, hex: hexOnly(text) };
  if (picture) return { kind: 'picture', file: first };
  return files.length + folders > 0 ? { kind: 'files', files, folders } : null;
}

/** A picture the browser made a file of: it names every one the same */
function isPicture(file: File): boolean {
  return file.type.startsWith('image/') && /^(image\.\w+)?$/i.test(file.name);
}

/** File managers put the names or the paths of copied files beside them, as text */
function namesFiles(text: string, files: readonly File[], folders: number): boolean {
  const lines = text.split(/[\r\n]+/).filter(Boolean);
  if (lines.length !== files.length + folders) return false;
  const named = new Set(lines.map(line => baseName(asPath(line)).normalize()));
  return files.every(file => named.has(file.name.normalize()));
}

/** A name, a path or a `file:` address, as a path */
function asPath(line: string): string {
  if (!/^file:\/\//i.test(line)) return line;
  try {
    return decodeURIComponent(line);
  } catch {
    // A name with a % of its own
    return line;
  }
}

/** Some browsers put a copied picture's address beside it, as text. A table's cell is no address */
function isItsAddress(text: string, html: string): boolean {
  return /^(https?|data|blob|file):\S+$/i.test(text.trim()) && (!html || /<img\b/i.test(html));
}
