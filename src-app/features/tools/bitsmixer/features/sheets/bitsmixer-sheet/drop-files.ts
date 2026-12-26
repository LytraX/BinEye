/** Files dropped on the sheet, or on the sidebar's tab that edits an Input (file-drop.ts plans them) */
import i18n from 'i18next';
import type { DragEvent } from 'react';
import type { Point } from '@shared/domain/geometry';
import type { Rect } from '@shared/domain/placement';
import { showSnack } from '@shared/ui/snack';
import { isFile } from '@shared/utils/is-file';
import { isTyping } from '@utils/typing-target';
import type { PickedFile } from '@/bitsmixer/engine/files';
import {
  behindEmpty,
  draggedFromHost,
  givenFiles,
  hostGivesFiles,
  type HostFile,
} from '@/bitsmixer/engine/given-files';
import { addFiles, askWhere, pickedOf, willLink, type ArrivingFile } from './add-files';
import { dragFileCount, droppedFiles, planDrop, type DropItem } from './file-drop';

/** Whether a drag carries files; an address dragged from a browser is none */
export function draggingFiles({ dataTransfer, type, target }: DragEvent): boolean {
  const types = Array.from(dataTransfer.types);
  if (types.includes('Files')) return true;
  if (!types.includes('text/uri-list')) return false;
  // One let go of at once can be faster than the host's answer: the drop asks it again
  return draggedFromHost() > 0 || (type === 'drop' && hostGivesFiles() && !isTyping(target));
}

/** How many, as far as can be told before they're dropped */
export const draggedCount = ({ dataTransfer }: DragEvent): number =>
  dragFileCount(dataTransfer.items) || draggedFromHost();

/**
 * Keeps the handles of a drop's or a paste's files: its event alone grants them, and Reload reopens
 * the link with one
 */
export function keepHandles() {
  const handles = new Map<File, ArrivingFile['handle']>();
  const onFile = (file: File, item: DropItem) => {
    if (willLink(file) && item.getAsFileSystemHandle)
      handles.set(
        file,
        item.getAsFileSystemHandle().catch(() => null)
      );
  };
  return { handles, onFile };
}

/**
 * A drop's files, in its own event: into `input`, the Input they were dropped on, as its Load file…
 * does; elsewhere each makes a File node
 */
export function dropFiles(
  data: DataTransfer,
  point: Point,
  input: { rect: Rect | null; load: (picked: PickedFile) => void } | null
): void {
  const { handles, onFile } = keepHandles();
  const take = (files: readonly (File | HostFile)[], folders: number) => {
    if (folders) showSnack(i18n.t('tools.bitsmixer.sheet.dropFolders', { count: folders }));
    if (!files.length) return;
    const { load, fileNodes } = planDrop(files, point, input?.rect ?? null);
    if (load) void behindEmpty(load).then(file => input?.load(pickedOf(file)));
    if (fileNodes.length)
      void addFiles(
        fileNodes.map(({ file, at }) => ({
          file,
          at,
          handle: isFile(file) ? handles.get(file) : undefined,
        }))
      );
  };
  const { files, folders } = droppedFiles(data, onFile);
  askWhere(files, 'drop');
  if (files.length || folders || !hostGivesFiles()) take(files, folders);
  else void givenFiles('drop').then(given => take(given.files, given.folders));
}
