/**
 * What a paste on the sheet brings, by what is on the clipboard (UI.md, "Pasting on the sheet"):
 * a picture, files, or text, as text or as the bytes its hex says. Pure.
 */
import { parseHexPaste } from '@shared/tools/bitsmixer/hex-paste';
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
  if (text && !namesThem) return { kind: 'text', text, hex: hexOnly(text) };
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
  const named = new Set(lines.map(lastPart));
  return files.every(file => named.has(file.name.normalize()));
}

function lastPart(line: string): string {
  let path = line;
  if (/^file:\/\//i.test(line)) {
    try {
      path = decodeURIComponent(line);
    } catch {
      // A name with a % of its own
    }
  }
  return (path.split(/[\\/]/).filter(Boolean).at(-1) ?? '').normalize();
}

/** Some browsers put a copied picture's address beside it, as text. A table's cell is no address */
function isItsAddress(text: string, html: string): boolean {
  return /^(https?|data|blob|file):\S+$/i.test(text.trim()) && (!html || /<img\b/i.test(html));
}

/** One number of at least 4 bytes */
const NUMBER = /^0x(?:[0-9a-f]{2}){4,}$/i;
/** A byte of `\x89\x50`, `0x89 0x50` or `0x89, 0x50` */
const MARKED = /(?:\\x|0x)[0-9a-f]{2}(?![0-9a-f])[\s,;]*/gi;
/** A byte of `89 50 4E`, `89:50:4e` or `89-50-4E` */
const APART = /[0-9a-f]{2}(?:[ \t\n:-]|$)/gi;
/** Fewer pairs than this can be anything: paper sizes, a seat, a grade */
const MIN_PAIRS = 3;

/**
 * The bytes of text that can only be hex, else null. Digits together (`20271`) or in pairs
 * (`12:30:45`, `10 20 30`) are never taken for it, nor `deadbeef`. Without a regular expression over
 * the whole text, which a long one overflows
 */
export function hexOnly(text: string): Uint8Array | null {
  const all = text.trim();
  if (/^(?:\\x|0x)/i.test(all)) {
    const bytes = all.length > 6 && all.replace(MARKED, '') === '';
    return bytes || NUMBER.test(all) ? parseHexPaste(all) : null;
  }
  if (!/^[0-9a-f]{2}[\s:-]/i.test(all)) return null;
  // Lines, each a part of the whole; one can end on its separator
  const line = all.replace(/([:-]?)\s*[\r\n]+\s*/g, (_, mark: string) => mark || '\n');
  const marks = [/[ \t]/, /:/, /-/].filter(mark => mark.test(line));
  const pairs = line.replace(/[ \t]+/g, ' ');
  if (marks.length > 1 || pairs.length < MIN_PAIRS * 3 - 1) return null;
  if (!/[a-f]/i.test(pairs) || pairs.replace(APART, '') !== '') return null;
  return parseHexPaste(pairs.replace(/-/g, ' '));
}
