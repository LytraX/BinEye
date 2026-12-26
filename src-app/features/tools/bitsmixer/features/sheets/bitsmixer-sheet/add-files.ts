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
import { isFile } from '@shared/utils/is-file';
import { isVSCode } from '@utils/system';
import { documents } from '@/bitsmixer/features/document/document';
import { dropTaken, takeFile, type PickedFile, type TakenFile } from '@/bitsmixer/engine/files';
import { askPaths, behindEmpty, pathOf, type HostFile } from '@/bitsmixer/engine/given-files';
import { inputFileLimit, useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { editShownWith, isOpen, refuseFile } from '@/bitsmixer/stores/open-chain';
import { flushShownSheet, selectionSettled, useSheetStore } from '@/bitsmixer/stores/sheet-store';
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

/**
 * While the start's document isn't in place yet: waits for it, and gives where a place of the empty
 * sheet before it is on its own, the same in the window. Null from then on
 */
export function untilPlaced(): Promise<(at: Point) => Point> | null {
  const placed = documents.untilPlaced();
  if (!placed) return null;
  const view = () => (flushShownSheet(), useSheetStore.getState().viewport);
  const from = view();
  return placed.then(() => {
    const to = view();
    return ({ x, y }) => ({
      x: Math.round((x * from.zoom + from.x - to.x) / to.zoom),
      y: Math.round((y * from.zoom + from.y - to.y) / to.zoom),
    });
  });
}

/** The files a drop or a paste brought, in its own event: where they are is asked if it's needed */
export function askWhere(files: readonly File[], from: 'drop' | 'clipboard'): void {
  if (files.some(({ size }) => !size || !isKept(size, true))) askPaths(files, from);
}

/** How far a node goes from one that is just where it would be */
const NUDGE = 24;

/** The same places, all moved down and right together until no node of the sheet is on one */
export function freePlaces(places: readonly Point[], taken: readonly Point[]): Point[] {
  const on = new Set(taken.map(({ x, y }) => `${x},${y}`));
  let by = 0;
  while (places.some(({ x, y }) => on.has(`${x + by},${y + by}`))) by += NUDGE;
  return places.map(({ x, y }) => ({ x: x + by, y: y + by }));
}

/**
 * Adds nodes in one change and selects them; `fill` gives each its value in the same change. An open
 * chain takes all of it or, saying why, nothing
 */
export function addSelected(nodes: readonly AddedNode[]): void {
  const add = () => addNodes(nodes);
  if (isOpen()) editShownWith(add, body => body);
  else add();
}

interface AddedNode {
  node: NewNode;
  at: Point;
  fill: (id: string) => void;
}

function addNodes(nodes: readonly AddedNode[]): void {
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
  /** In a folder whose files are deleted soon, so that it can't be chosen there later either */
  temporary?: boolean;
}

/** A file as the dialog would have given it */
export const pickedOf = (file: File | HostFile): PickedFile => ({
  source: isFile(file) ? file : file.path,
  name: file.name,
});

/** One that the document shouldn't keep comes by its path, where the host can tell it */
async function withPath(arriving: ArrivingFile): Promise<ArrivingFile> {
  if (arriving.picture !== undefined) return arriving;
  const file = await behindEmpty(arriving.file);
  if (!isFile(file) || linksFiles() || isKept(file.size, true)) return { ...arriving, file };
  const found = await pathOf(file);
  const temporary = found?.temporary;
  return { ...arriving, file: found && !temporary ? found : file, temporary };
}

/**
 * Whether the sheet that was shown at `loads` still is, to be added to: else it's said, and what was
 * taken for it goes
 */
export async function isStillShown(loads: number, taken: readonly TakenFile[]): Promise<boolean> {
  if (useSheetStore.getState().loads === loads) return true;
  showSnack(i18n.t('tools.bitsmixer.sheet.notAdded', { count: taken.length }), {
    variant: 'warning',
  });
  await Promise.all(taken.map(dropTaken));
  return false;
}

/** Whether nothing can read it again later: the document has to keep it, or can't have it */
const hasToKeep = ({ file, picture }: ArrivingFile): boolean =>
  isFile(file) ? !linksFiles() || picture !== undefined : file.temporary;

const isTooLarge = (arriving: ArrivingFile): boolean =>
  hasToKeep(arriving) && !isKept(arriving.file.size, false);

function sayTooLarge(files: readonly ArrivingFile[]): void {
  const [{ file, picture }] = files;
  const size = formatSize(file.size);
  const named = { count: files.length, name: file.name, size };
  const temporary = files.some(f => f.temporary || (!isFile(f.file) && f.file.temporary));
  showSnack(
    picture === undefined
      ? temporary
        ? i18n.t('tools.bitsmixer.sheet.temporaryTooLarge', named)
        : i18n.t('tools.bitsmixer.sheet.fileTooLarge', named)
      : i18n.t('tools.bitsmixer.sheet.pictureTooLarge', {
          size,
          max: formatSize(inputFileLimit()),
        }),
    { variant: 'warning' }
  );
}

async function take(arriving: ArrivingFile): Promise<TakenFile> {
  const { file, handle, picture } = arriving;
  const held = await handle?.catch(() => null);
  const picked: PickedFile = {
    ...pickedOf(file),
    ...(picture !== undefined ? { name: picture } : {}),
    ...(handle ? { handle: held?.kind === 'file' ? (held as FileSystemFileHandle) : null } : {}),
  };
  return takeFile('file', picked, {
    withoutOrigin: picture !== undefined,
    keep: hasToKeep(arriving),
  });
}

/**
 * Files as File nodes, once all are read. What can't be added is said: one too large to keep that
 * can't be linked, one that can't be read
 */
export async function addFiles(arriving: readonly ArrivingFile[]): Promise<void> {
  const placed = await untilPlaced();
  const files = placed ? arriving.map(file => ({ ...file, at: placed(file.at) })) : arriving;
  if (refuseFile('file')) return;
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
  sayFailed(read.flatMap(r => (r.status === 'rejected' ? r.reason : [])));
  if (!taken.length || !(await isStillShown(loads, taken))) return;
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

export function sayFailed(errors: readonly unknown[]): void {
  if (!errors.length) return;
  const [error] = errors;
  const message = error instanceof Error ? error.message : String(error);
  const said =
    errors.length > 1
      ? i18n.t('tools.bitsmixer.sheet.filesFailed', { count: errors.length, message })
      : i18n.t('tools.bitsmixer.nodes.file.failed', { message });
  showSnack(said, { variant: 'error' });
}
