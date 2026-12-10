/**
 * Where files dropped on the sheet go. On an Input node the first loads into it, as its Load file…
 * does, and the others make File nodes beside it, one under the other; anywhere else (the sheet,
 * another node) each makes a File node where it was dropped. None is lost or refused: a File node
 * is what a drop makes everywhere but on an Input. A dropped folder is left out: the browser gives
 * it as a File too (empty, or unreadable), which would load as a value. Pure.
 */
import type { Rect } from '@features/node-canvas/placement/placement';

/** The gap between the Input and the File nodes beside it, and between File nodes one under another */
export const DROP_GAP = 40;
export const DROP_STEP = 150;

export interface DropPlan<F> {
  /** The file the Input loads, or null */
  load: F | null;
  /** The File nodes to make: each file and its node's top-left corner */
  fileNodes: { file: F; at: { x: number; y: number } }[];
}

/**
 * The plan for `files` dropped at `point` (world coordinates); `input`: the Input node under the
 * point and its rectangle, or null
 */
export function planDrop<F>(
  files: readonly F[],
  point: { x: number; y: number },
  input: Rect | null
): DropPlan<F> {
  if (input && files.length) {
    const [load, ...rest] = files;
    const x = Math.round(input.x + input.width + DROP_GAP);
    const y = Math.round(input.y);
    return { load, fileNodes: rest.map((file, i) => ({ file, at: { x, y: y + i * DROP_STEP } })) };
  }
  // The node's corner a little up and left of the point, so the point lands on its title
  const x = Math.round(point.x - 40);
  const y = Math.round(point.y - 12);
  return {
    load: null,
    fileNodes: files.map((file, i) => ({ file, at: { x, y: y + i * DROP_STEP } })),
  };
}

/** A drop's item, as the sheet reads it (`DataTransferItem`) */
export interface DropItem {
  kind: string;
  getAsFile(): File | null;
  getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
  webkitGetAsEntry?(): { isDirectory: boolean } | null;
}

/** What a drop carries: its files in order, and how many folders were left out */
export interface DroppedFiles {
  files: File[];
  folders: number;
}

/**
 * The files of a drop (read in its `drop` event: the items are empty before it). A folder's item
 * says it's a directory (`webkitGetAsEntry`), and is left out; a browser that can't tell gives
 * every file
 */
export function droppedFiles(
  data: { files: ArrayLike<File>; items?: ArrayLike<DropItem> },
  onFile?: (file: File, item: DropItem) => void
): DroppedFiles {
  const items = data.items ? Array.from(data.items).filter(i => i.kind === 'file') : [];
  if (!items.length) return { files: Array.from(data.files), folders: 0 };
  const files: File[] = [];
  let folders = 0;
  for (const item of items) {
    if (item.webkitGetAsEntry?.()?.isDirectory) {
      folders++;
      continue;
    }
    const file = item.getAsFile();
    if (file) {
      files.push(file);
      onFile?.(file, item);
    }
  }
  return { files, folders };
}

/**
 * How many files a drag carries, while it's dragged: its items of kind `file` (a link or text
 * dragged along is another kind). A folder can't be told apart until the drop
 */
export function dragFileCount(items: ArrayLike<{ kind: string }>): number {
  return Array.from(items).filter(i => i.kind === 'file').length;
}
