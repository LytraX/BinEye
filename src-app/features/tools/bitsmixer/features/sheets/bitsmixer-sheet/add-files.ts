/**
 * Files given to the sheet from outside, dropped or pasted, as its File nodes. Each is read before
 * its node is made, so a node and what it reads are one step of the undo, and one that can't be
 * read leaves nothing behind.
 */
import i18n from 'i18next';
import { hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import type { Point } from '@shared/domain/geometry';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { showSnack } from '@shared/ui/snack';
import { formatSize } from '@shared/utils/format-size';
import { isVSCode } from '@utils/system';
import { dropTaken, takeFile, type PickedFile, type TakenFile } from '@/bitsmixer/engine/files';
import { pathOf, type HostFile } from '@/bitsmixer/engine/given-files';
import { inputFileLimit, useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { refuse, shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { selectionSettled, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';

/**
 * Whether a `File` can be linked. The desktop's webview and VS Code's give a page the bytes and
 * never the path, and a link there is by its path: the host may know it, else a file too large to
 * keep has to be chosen
 */
const linksFiles = () => !hasDesktopHost(globalThis) && !isVSCode;

/** Whether the document keeps a file of this size, or, when it can't be linked, has to */
function isKept(size: number, linkable: boolean): boolean {
  const { embedAddedMaxBytes: max } = useBmSettings.getState();
  return linkable ? max > 0 && size <= max : size <= inputFileLimit();
}

/** Whether a dropped or pasted file will be linked, so its handle is worth asking for */
export const willLink = (file: File): boolean => linksFiles() && !isKept(file.size, true);

/** How far a node goes from one that is just where it would be */
const NUDGE = 24;

/** The same places, all moved down and right together until no node of the sheet is on one */
export function freePlaces(places: readonly Point[], taken: readonly Point[]): Point[] {
  const on = new Set(taken.map(({ x, y }) => `${x},${y}`));
  let by = 0;
  while (places.some(({ x, y }) => on.has(`${x + by},${y + by}`))) by += NUDGE;
  return places.map(({ x, y }) => ({ x: x + by, y: y + by }));
}

/** Adds nodes in one change and selects them; `fill` gives each its value in the same change */
export function addSelected(
  nodes: readonly { node: NewNode; at: Point; fill: (id: string) => void }[]
): void {
  const sheet = useSheetStore.getState();
  const places = freePlaces(
    nodes.map(n => n.at),
    sheet.nodes
  );
  const ids = nodes.flatMap(({ node, fill }, i) => {
    const id = sheet.addNode(node, places[i]);
    if (id) fill(id);
    return id || [];
  });
  if (!ids.length) return;
  useSheetStore.getState().setSelected(ids);
  selectionSettled();
}

export interface ArrivingFile {
  file: File | HostFile;
  at: Point;
  /** The web, Chromium: what a link is reopened by */
  handle?: Promise<FileSystemHandle | null>;
  /** The name of a picture that is no file's: it's kept, and has no file to be read from again */
  picture?: string;
}

/** A file as the dialog would have given it */
export const pickedOf = (file: File | HostFile): PickedFile => ({
  source: file instanceof File ? file : file.path,
  name: file.name,
});

/** One that the document shouldn't keep comes by its path, where the host can tell it */
async function withPath(arriving: ArrivingFile): Promise<ArrivingFile> {
  const { file, picture } = arriving;
  if (!(file instanceof File) || picture !== undefined) return arriving;
  if (linksFiles() || isKept(file.size, true)) return arriving;
  return { ...arriving, file: (await pathOf(file)) ?? file };
}

/** One that has to be kept and is larger than what is */
type TooLarge = ArrivingFile & { file: File };

function isTooLarge(arriving: ArrivingFile): arriving is TooLarge {
  const { file, picture } = arriving;
  const linkable = linksFiles() && picture === undefined;
  return file instanceof File && !linkable && !isKept(file.size, false);
}

function sayTooLarge(files: readonly TooLarge[]): void {
  const [{ file, picture }] = files;
  const size = formatSize(file.size);
  showSnack(
    picture === undefined
      ? i18n.t('tools.bitsmixer.sheet.fileTooLarge', { count: files.length, name: file.name, size })
      : i18n.t('tools.bitsmixer.sheet.pictureTooLarge', {
          size,
          max: formatSize(inputFileLimit()),
        }),
    { variant: 'warning' }
  );
}

async function take({ file, handle, picture }: ArrivingFile): Promise<TakenFile> {
  const held = await handle?.catch(() => null);
  const picked: PickedFile = {
    ...pickedOf(file),
    ...(picture !== undefined ? { name: picture } : {}),
    ...(handle ? { handle: held?.kind === 'file' ? (held as FileSystemFileHandle) : null } : {}),
  };
  return takeFile('file', picked, {
    withoutOrigin: picture !== undefined,
    keep: file instanceof File && (!linksFiles() || picture !== undefined),
  });
}

/**
 * Files as File nodes, once all are read. What can't be added is said: one too large to keep that
 * can't be linked, one that can't be read
 */
export async function addFiles(files: readonly ArrivingFile[]): Promise<void> {
  if (shownReadOnly()) return refuse();
  const { loads } = useSheetStore.getState();
  const known = await Promise.all(files.map(withPath));
  const large = known.filter(isTooLarge);
  if (large.length) sayTooLarge(large);
  const given = known.filter(file => !isTooLarge(file));
  if (!given.length) return;
  const read = await Promise.allSettled(given.map(take));
  // Those left out leave no gap among the others
  const taken = read
    .flatMap(r => (r.status === 'fulfilled' ? r.value : []))
    .map((file, i) => ({ ...file, at: files[i].at }));
  const failed = read.find(r => r.status === 'rejected');
  if (failed) sayFailed(failed.reason);
  if (!taken.length) return;
  if (useSheetStore.getState().loads !== loads) {
    showSnack(i18n.t('tools.bitsmixer.sheet.notAdded', { count: taken.length }), {
      variant: 'warning',
    });
    await Promise.all(taken.map(dropTaken));
    return;
  }
  addSelected(
    taken.map(({ id, source, at }) => ({
      node: { kind: 'file' },
      at,
      fill: node => {
        useSourceStore.getState().put(id, source);
        useSheetStore.getState().setSource(node, id);
      },
    }))
  );
}

export function sayFailed(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  showSnack(i18n.t('tools.bitsmixer.nodes.file.failed', { message }), { variant: 'error' });
}
