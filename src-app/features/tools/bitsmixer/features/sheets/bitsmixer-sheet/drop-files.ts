/** Files dropped on the sheet, or on the sidebar's tab that edits an Input (file-drop.ts plans them) */
import i18n from 'i18next';
import type { DragEvent } from 'react';
import type { Point } from '@shared/domain/geometry';
import type { Rect } from '@shared/domain/placement';
import { showSnack } from '@shared/ui/snack';
import type { PickedFile } from '@/bitsmixer/engine/files';
import { addFiles, willLink, type ArrivingFile } from './add-files';
import { droppedFiles, planDrop, type DropItem } from './file-drop';

/** Whether a drag carries files */
export function draggingFiles(e: DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes('Files');
}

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
  const { files, folders } = droppedFiles(data, onFile);
  if (folders) showSnack(i18n.t('tools.bitsmixer.sheet.dropFolders', { count: folders }));
  if (!files.length) return;
  const plan = planDrop(files, point, input?.rect ?? null);
  if (plan.load) input?.load({ source: plan.load, name: plan.load.name });
  if (plan.fileNodes.length)
    void addFiles(plan.fileNodes.map(({ file, at }) => ({ file, at, handle: handles.get(file) })));
}
