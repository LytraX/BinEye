/**
 * The open and save dialogs' folders (UI.md, "The dialogs' folders"), for every
 * BinEye dialog, Words' and BitsMixer's:
 *
 * - **The desktop app:** the open dialog starts in the folder of the last file opened, the save
 *   dialog in the folder of the last file saved, each kept on its own in the settings
 *   (`settingsStorage`: the desktop's storage file, HOST.md), so they last across runs. The host's
 *   `showOpenDialog` and `showSaveDialog` take the folder as their last argument (Windows'
 *   SetFolder and the save dialog's initial directory, macOS's directoryURL, GTK's current folder);
 *   one the OS can't open there (gone since) is passed over by the host, silently. A folder a caller
 *   gives (a sheet's own file's, when it's saved again) wins over the remembered one.
 * - **The web:** `showOpenFilePicker` and `showSaveFilePicker` get an `id`, one for opening and one
 *   for saving, by which Chrome remembers the folder itself. The `<input type=file>` fallback stays
 *   the browser's own. Another window of the app's (the sidebar's) has pickers of its own, which the
 *   wrapping doesn't reach: `pickSaveFile` gives them the same `id`, so the folder is the same.
 * - **VS Code** has its own dialogs, which start at the document's folder (bm-editor-provider.ts).
 *
 * Installed once, at start (main.tsx), by wrapping the functions on `window`, so no caller changes.
 */
import type { DialogResult } from '@shared/host/bindings';
import { settingsStorage, type KeyValueStorage } from '@utils/store/host-storage';

export const OPEN_FOLDER_KEY = 'bineye.dialogs.openFolder';
export const SAVE_FOLDER_KEY = 'bineye.dialogs.saveFolder';
export const OPEN_PICKER_ID = 'bineye-open';
export const SAVE_PICKER_ID = 'bineye-save';

/** A path's folder: everything before its last separator (`/` or `\`), or '' for a bare name */
export function folderOf(path: string): string {
  const k = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (k < 0) return '';
  // A root keeps its separator: "C:\" and "/"
  if (k === 0) return path.slice(0, 1);
  if (k === 2 && path[1] === ':') return path.slice(0, 3);
  return path.slice(0, k);
}

type OpenDialog = (
  filterName?: string,
  filterExtensions?: string,
  folder?: string,
  many?: boolean
) => Promise<DialogResult>;
type SaveDialog = (
  suggestedName?: string,
  filterName?: string,
  filterExtensions?: string,
  defaultExt?: string,
  folder?: string
) => Promise<DialogResult>;
type Picker = (options?: Record<string, unknown>) => Promise<unknown>;

/**
 * The save picker of the window the reader pressed in: a browser opens a picker only for the window
 * that has the press
 */
export function pickSaveFile(win: Window, suggestedName: string): Promise<FileSystemFileHandle> {
  const picker = (win as unknown as { showSaveFilePicker: Picker }).showSaveFilePicker;
  return picker.call(win, { id: SAVE_PICKER_ID, suggestedName }) as Promise<FileSystemFileHandle>;
}

interface DialogWindow {
  showOpenDialog?: OpenDialog;
  showSaveDialog?: SaveDialog;
  showOpenFilePicker?: Picker;
  showSaveFilePicker?: Picker;
  __bineyeDialogFolders?: boolean;
}

function remember(storage: KeyValueStorage, key: string, r: DialogResult) {
  if (!r.success || !r.path) return;
  const folder = folderOf(r.path);
  if (folder) {
    try {
      storage.setItem(key, folder);
    } catch {
      // A storage that can't be written: the dialog still works, it just won't remember
    }
  }
}

function read(storage: KeyValueStorage, key: string): string {
  try {
    return storage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

/** Wraps the dialogs on `w` once; `storage` keeps the folders */
export function installDialogFolders(
  w: DialogWindow = window as unknown as DialogWindow,
  storage: KeyValueStorage = settingsStorage
): void {
  if (w.__bineyeDialogFolders) return;
  w.__bineyeDialogFolders = true;
  const open = w.showOpenDialog;
  if (open) {
    w.showOpenDialog = async (filterName, filterExtensions, folder, many) => {
      const from = folder || read(storage, OPEN_FOLDER_KEY);
      const r = await open(filterName, filterExtensions, from, ...(many ? [many] : []));
      remember(storage, OPEN_FOLDER_KEY, r);
      return r;
    };
  }
  const save = w.showSaveDialog;
  if (save) {
    w.showSaveDialog = async (suggestedName, filterName, filterExtensions, defaultExt, folder) => {
      const r = await save(
        suggestedName,
        filterName,
        filterExtensions,
        defaultExt,
        folder || read(storage, SAVE_FOLDER_KEY)
      );
      remember(storage, SAVE_FOLDER_KEY, r);
      return r;
    };
  }
  const withId = (picker: Picker | undefined, id: string): Picker | undefined =>
    picker && ((options?: Record<string, unknown>) => picker.call(w, { id, ...(options ?? {}) }));
  if (w.showOpenFilePicker) w.showOpenFilePicker = withId(w.showOpenFilePicker, OPEN_PICKER_ID);
  if (w.showSaveFilePicker) w.showSaveFilePicker = withId(w.showSaveFilePicker, SAVE_PICKER_ID);
}
