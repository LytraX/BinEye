/** Files dropped on the sheet, or on the sidebar's tab that edits an Input (file-drop.ts plans them) */
import i18n from 'i18next';
import type { DragEvent } from 'react';
import type { Rect } from '@shared/domain/placement';
import { hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import { showSnack } from '@shared/ui/snack';
import { isVSCode } from '@utils/system';
import { openFileInto, type PickedFile } from '@/bitsmixer/engine/files';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { droppedFiles, planDrop } from './file-drop';

/**
 * The web takes a dropped file (the worker reads the `File`). The desktop's webview gives the page
 * no path for a dropped file, and its engine only opens what the host opened, so there the open
 * dialog is the way in (UI.md); VS Code's webview takes files from its own dialog.
 */
export const DROP_FILES = !hasDesktopHost(globalThis) && !isVSCode;

/** Whether a drag carries files */
export function draggingFiles(e: DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes('Files');
}

/**
 * A drop's files, in its own event: into `input`, the Input they were dropped on, as its Load file…
 * does; elsewhere each makes a File node
 */
export function dropFiles(
  data: DataTransfer,
  point: { x: number; y: number },
  input: { rect: Rect | null; load: (picked: PickedFile) => void } | null
): void {
  // A folder is left out, here and on an Input alike; the snackbar says so
  const handles = new Map<File, Promise<FileSystemHandle | null>>();
  const max = useBmSettings.getState().embedAddedMaxBytes;
  const { files, folders } = droppedFiles(data, (file, item) => {
    // The drop grants a handle only during this event. Keep it so Reload can reopen the link.
    if ((max === 0 || file.size > max) && item.getAsFileSystemHandle) {
      handles.set(
        file,
        item.getAsFileSystemHandle().catch(() => null)
      );
    }
  });
  if (folders) showSnack(i18n.t('tools.bitsmixer.sheet.dropFolders', { count: folders }));
  if (!files.length) return;
  const plan = planDrop(files, point, input?.rect ?? null);
  if (plan.load) input?.load({ source: plan.load, name: plan.load.name });
  for (const { file, at } of plan.fileNodes) {
    const id = useSheetStore.getState().addNode({ kind: 'file' }, at);
    const handle = handles.get(file);
    if (handle) {
      void handle.then(h =>
        openFileInto(id, {
          source: file,
          name: file.name,
          handle: h?.kind === 'file' ? (h as FileSystemFileHandle) : null,
        })
      );
    } else {
      void openFileInto(id, { source: file, name: file.name });
    }
  }
}
