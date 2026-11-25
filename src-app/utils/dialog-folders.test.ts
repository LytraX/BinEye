/**
 * The dialogs' folders (task 141 fix 1): each dialog starts where its last file was, a caller's
 * folder wins, the web pickers get their ids
 */
import type { DialogResult } from '@shared/host/bindings';
import type { KeyValueStorage } from '@utils/store/host-storage';
import {
  OPEN_FOLDER_KEY,
  OPEN_PICKER_ID,
  SAVE_FOLDER_KEY,
  SAVE_PICKER_ID,
  folderOf,
  installDialogFolders,
} from './dialog-folders';

function memory(): KeyValueStorage & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: k => data[k] ?? null,
    setItem: (k, v) => {
      data[k] = v;
    },
    removeItem: k => {
      delete data[k];
    },
    keys: () => Object.keys(data),
  };
}

describe('folderOf', () => {
  it('cuts at the last separator, keeping a root', () => {
    expect(folderOf('C:\\cases\\x\\a.bin')).toBe('C:\\cases\\x');
    expect(folderOf('/Users/u/a.bin')).toBe('/Users/u');
    expect(folderOf('C:\\a.bin')).toBe('C:\\');
    expect(folderOf('/a.bin')).toBe('/');
    expect(folderOf('a.bin')).toBe('');
  });
});

describe('the desktop dialogs', () => {
  const ok = (path: string): DialogResult => ({ success: true, path }) as DialogResult;

  it('the open dialog starts in the last opened file’s folder, the save dialog in the last saved', async () => {
    const opened: (string | undefined)[] = [];
    const saved: (string | undefined)[] = [];
    const w = {
      showOpenDialog: jest.fn((_n?: string, _e?: string, folder?: string) => {
        opened.push(folder);
        return Promise.resolve(ok('D:\\cases\\one\\a.bin'));
      }),
      showSaveDialog: jest.fn(
        (_s?: string, _n?: string, _e?: string, _d?: string, folder?: string) => {
          saved.push(folder);
          return Promise.resolve(ok('E:\\out\\sheet.bitsmixer'));
        }
      ),
    };
    const storage = memory();
    installDialogFolders(w, storage);
    installDialogFolders(w, storage); // once
    await w.showOpenDialog('All Files', '*.*');
    await w.showOpenDialog('All Files', '*.*');
    await w.showSaveDialog('x', 'All Files', '*.*', '');
    await w.showSaveDialog('x', 'All Files', '*.*', '');
    expect(opened).toEqual(['', 'D:\\cases\\one']);
    expect(saved).toEqual(['', 'E:\\out']);
    expect(storage.data[OPEN_FOLDER_KEY]).toBe('D:\\cases\\one');
    expect(storage.data[SAVE_FOLDER_KEY]).toBe('E:\\out');
  });

  it('a caller’s folder wins; a cancelled dialog remembers nothing', async () => {
    const got: (string | undefined)[] = [];
    const w = {
      showSaveDialog: jest.fn(
        (_s?: string, _n?: string, _e?: string, _d?: string, folder?: string) => {
          got.push(folder);
          return Promise.resolve({ success: false, error: 'user-cancelled' } as DialogResult);
        }
      ),
    };
    const storage = memory();
    storage.setItem(SAVE_FOLDER_KEY, 'E:\\out');
    installDialogFolders(w, storage);
    await w.showSaveDialog('x', 'A', '*.*', '', 'F:\\sheets');
    expect(got).toEqual(['F:\\sheets']);
    expect(storage.data[SAVE_FOLDER_KEY]).toBe('E:\\out');
  });
});

describe('the web pickers', () => {
  it('get an id for opening and one for saving, unless the caller gives one', async () => {
    const seen: unknown[] = [];
    const w = {
      showOpenFilePicker: jest.fn((o?: Record<string, unknown>) => Promise.resolve(seen.push(o))),
      showSaveFilePicker: jest.fn((o?: Record<string, unknown>) => Promise.resolve(seen.push(o))),
    };
    installDialogFolders(w, memory());
    await w.showOpenFilePicker({ multiple: false });
    await w.showSaveFilePicker({ suggestedName: 'a.bin' });
    await w.showOpenFilePicker({ id: 'own' });
    expect(seen).toEqual([
      { id: OPEN_PICKER_ID, multiple: false },
      { id: SAVE_PICKER_ID, suggestedName: 'a.bin' },
      { id: 'own' },
    ]);
  });
});
