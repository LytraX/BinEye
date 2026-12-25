import type { DialogResult, ReadFileResult, WriteResult } from '@shared/host/bindings';
import { requestPickSaveFile, requestWriteSaveFile } from '@features/tools/words/vscode/requests';
import { baseName } from '@shared/utils/path';
import { isCppBackend, isVSCode } from './system';

/**
 * File handle for opened files (used in web File System Access API)
 */
export interface BinEyeFileHandle {
  path?: string;
  name: string;
  handle?: FileSystemFileHandle; // For File System Access API
  /** VS Code: the extension's token for the file picked in its save dialog (single use) */
  token?: string;
}

/**
 * Result from opening a file
 */
export interface OpenFileResult {
  fileHandle: BinEyeFileHandle;
  content: string;
}

/**
 * A file the user picked, not read yet: its path (the desktop), or its File and, with the File
 * System Access API, its handle (the web). The app's Open tells the tool from its first bytes
 * before reading it as text (a BitsMixer document is binary and can be gigabytes).
 */
export interface PickedFile {
  name: string;
  path?: string;
  file?: File;
  handle?: FileSystemFileHandle;
}

/**
 * Result from saving a file
 */
export interface SaveFileResult {
  success: boolean;
  fileHandle?: BinEyeFileHandle;
  error?: string;
  /** Where all of it is, when the chosen file couldn't be finished (`save-stage-kept`) */
  keptAt?: string;
}

const notWritten = ({ error, path }: WriteResult): SaveFileResult => ({
  success: false,
  error: error || 'file-write-failed',
  ...(path && { keptAt: path }),
});

/**
 * File filter configuration
 */
export interface FileFilter {
  name: string; // Display name: "BinEye Files"
  extensions: FileExtension[]; // Extensions: [".words.bineye", ".bineye"] - specific first, generic second
  mimeType?: MIMEType; // MIME type: "application/json"
  defaultExt?: FileExtension; // Default extension: ".words.bineye" (with dot) - use specific for VS Code routing
}

/** Chromium's `FileSystemHandle.remove()`, not in the TypeScript DOM types */
type RemovableFileHandle = FileSystemFileHandle & { remove?: () => Promise<void> };

/** Chromium's permissions of a handle, not in the TypeScript DOM types */
type PermittedFileHandle = FileSystemFileHandle & {
  requestPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>;
};

/** Slack for file times when telling a file the picker created from an older one (FAT: 2 s) */
const PICKED_FILE_TIME_MARGIN = 2000;

/** A filter as the File System Access picker's `types` (it uses the extensions array directly) */
function fileTypes(filter?: FileFilter): FilePickerAcceptType[] | undefined {
  return filter
    ? [
        {
          description: filter.name,
          accept: {
            [filter.mimeType || 'application/json']: filter.extensions,
          },
        },
      ]
    : undefined;
}

async function writeToHandle(handle: FileSystemFileHandle, content: string | Blob): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

/** A Blob's or a text's bytes (a text as UTF-8) */
async function contentBytes(content: string | Blob): Promise<Uint8Array> {
  return typeof content === 'string'
    ? new TextEncoder().encode(content)
    : new Uint8Array(await content.arrayBuffer());
}

/** The base64 data of a `data:` URL (`FileReader.readAsDataURL`): everything after the comma */
export function base64FromDataUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || comma < 0 || !dataUrl.slice(0, comma).endsWith(';base64')) {
    throw new Error('Not a base64 data URL');
  }
  return dataUrl.slice(comma + 1);
}

/** A Blob's bytes as standard base64, for the desktop's `writeBinaryFile` */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        resolve(base64FromDataUrl(reader.result as string));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read the Blob'));
    reader.readAsDataURL(blob);
  });
}

/**
 * File system adapter that handles file operations across different platforms
 * - Desktop (C++ backend): Uses native file dialogs and file I/O
 * - Web (modern): Uses File System Access API
 * - Web (legacy): Uses traditional file input/download
 * - VSCode extension: the extension's save dialog and file writes, for exports
 *   (`pickSaveFile`/`writeSaveFile`); documents are the extension's text documents
 */
export class FileSystemAdapter {
  private readonly supportsFSA: boolean;

  constructor() {
    // Check if File System Access API is available
    this.supportsFSA =
      typeof window !== 'undefined' &&
      'showOpenFilePicker' in window &&
      'showSaveFilePicker' in window;
  }

  /**
   * Open a file using the appropriate method for the platform
   */
  async openFile(filter?: FileFilter): Promise<OpenFileResult> {
    if (isCppBackend) {
      return this.openFileCppBackend(filter);
    } else if (isVSCode) {
      throw new Error('VSCode file opening should be handled by the extension');
    } else if (this.supportsFSA) {
      return this.openFileModern(filter);
    } else {
      return this.openFileLegacy(filter);
    }
  }

  /**
   * The open dialog only: the file the user picked, not read (see PickedFile). `readPicked` then
   * reads it as `openFile` does.
   */
  async pickFile(filter?: FileFilter): Promise<PickedFile> {
    if (isCppBackend) {
      if (!window.showOpenDialog) throw new Error('C++ backend file dialog binding not available');
      const cppExtensions = filter?.extensions.map(ext => `*${ext}`).join(';');
      const result: DialogResult = await window.showOpenDialog(filter?.name, cppExtensions);
      if (!result.success) {
        if (result.error === 'user-cancelled') throw new Error('user-cancelled');
        throw new Error(result.error || 'Failed to open file');
      }
      if (!result.path) throw new Error('No file path returned');
      return { name: baseName(result.path), path: result.path };
    }
    if (isVSCode) throw new Error('VSCode file opening should be handled by the extension');
    if (this.supportsFSA) {
      const [handle] = await window.showOpenFilePicker({
        types: fileTypes(filter),
        multiple: false,
      });
      const file = await handle.getFile();
      return { name: file.name, file, handle };
    }
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = filter?.extensions ? filter.extensions.join(',') : '*';
      input.onchange = e => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (!file) reject(new Error('No file selected'));
        else resolve({ name: file.name, file });
      };
      input.oncancel = () => reject(new Error('user-cancelled'));
      input.click();
    });
  }

  /** Reads a picked file as text, as `openFile` gives it */
  async readPicked(picked: PickedFile): Promise<OpenFileResult> {
    if (picked.path !== undefined) {
      if (!window.readFile) throw new Error('C++ backend file dialog binding not available');
      const readResult: ReadFileResult = await window.readFile(picked.path);
      if (!readResult.success) throw new Error(readResult.error || 'Failed to read file');
      return {
        fileHandle: { path: picked.path, name: picked.name },
        content: readResult.data || '',
      };
    }
    if (!picked.file) throw new Error('No file selected');
    return {
      fileHandle: picked.handle
        ? { name: picked.name, handle: picked.handle }
        : { name: picked.name },
      content: await picked.file.text(),
    };
  }

  /**
   * Save a file using the appropriate method for the platform. A string is written as text, a
   * Blob as its bytes (`writeBinaryFile` on the desktop).
   */
  async saveFile(
    content: string | Blob,
    fileHandle?: BinEyeFileHandle,
    suggestedName?: string,
    filter?: FileFilter
  ): Promise<SaveFileResult> {
    if (isCppBackend) {
      return this.saveFileCppBackend(content, fileHandle?.path, suggestedName, filter);
    } else if (isVSCode) {
      throw new Error('VSCode file saving should be handled by the extension');
    } else if (this.supportsFSA) {
      return this.saveFileModern(content, fileHandle, suggestedName, filter);
    } else {
      return this.saveFileLegacy(content, suggestedName);
    }
  }

  /**
   * Saving in two steps, for content that is made after the user chose the file (an export):
   * show the save dialog and return the chosen file, or `'cancelled'`. Nothing is written yet.
   * Browsers without the File System Access picker have nothing to pick: `writeSaveFile`
   * downloads the file under `suggestedName`. Other dialog failures are thrown.
   */
  async pickSaveFile(
    suggestedName?: string,
    filter?: FileFilter
  ): Promise<BinEyeFileHandle | 'cancelled'> {
    if (isCppBackend) {
      const result = await this.showSaveDialogCppBackend(suggestedName, filter);
      if (!result.success) {
        if (result.error === 'user-cancelled') return 'cancelled';
        throw new Error(result.error || 'Failed to show the save dialog');
      }
      if (!result.path) {
        throw new Error('No file path returned');
      }
      return { path: result.path, name: FileSystemAdapter.getFileNameFromPath(result.path) };
    } else if (isVSCode) {
      return this.pickSaveFileVscode(suggestedName, filter);
    } else if (this.supportsFSA) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: suggestedName || 'untitled',
          types: fileTypes(filter),
        });
        return { name: handle.name, handle };
      } catch (error) {
        if (FileSystemAdapter.isDialogAbortError(error)) return 'cancelled';
        throw error;
      }
    } else {
      return { name: suggestedName || 'untitled' };
    }
  }

  /** The second step of `pickSaveFile`: write `content` to the chosen file */
  async writeSaveFile(
    fileHandle: BinEyeFileHandle,
    content: string | Blob
  ): Promise<SaveFileResult> {
    if (isCppBackend) {
      if (!fileHandle.path) {
        return { success: false, error: 'No file path provided' };
      }
      const result = await this.writeFileCppBackend(fileHandle.path, content);
      if (!result.success) {
        return notWritten(result);
      }
      return { success: true, fileHandle };
    } else if (isVSCode) {
      return this.writeSaveFileVscode(fileHandle, content);
    } else if (fileHandle.handle) {
      await writeToHandle(fileHandle.handle, content);
      return { success: true, fileHandle };
    } else {
      return this.saveFileLegacy(content, fileHandle.name);
    }
  }

  /**
   * Nothing will be written to a picked file (making the content failed): remove the empty file
   * Chromium's picker creates for a new name. Only a file that is still empty and was modified
   * since `pickedAt` (`Date.now()` before the picker) is removed, so an existing file the user
   * chose to overwrite is kept. The desktop's and VS Code's dialogs create no file (in VS Code the
   * unused token is dropped with the editor); a download has none yet.
   */
  async discardPickedFile(fileHandle: BinEyeFileHandle, pickedAt: number): Promise<void> {
    const handle = fileHandle.handle as RemovableFileHandle | undefined;
    if (!handle?.remove) return;
    try {
      const file = await handle.getFile();
      if (file.size === 0 && file.lastModified >= pickedAt - PICKED_FILE_TIME_MARGIN) {
        await handle.remove();
      }
    } catch (error) {
      console.warn('Could not remove the empty file after a failed save:', error);
    }
  }

  // ==================== VS Code Methods ====================

  /** The extension's save dialog; the file is a token only the extension can resolve */
  private async pickSaveFileVscode(
    suggestedName?: string,
    filter?: FileFilter
  ): Promise<BinEyeFileHandle | 'cancelled'> {
    const result = await requestPickSaveFile(suggestedName || 'untitled', {
      name: filter?.name ?? 'All Files',
      // VS Code's filters take extensions without the dot
      extensions: filter?.extensions.map(ext => ext.replace(/^\./, '')) ?? ['*'],
    });
    switch (result.status) {
      case 'picked':
        return { name: result.name, token: result.token };
      case 'cancelled':
        return 'cancelled';
      case 'failed':
        throw new Error(result.error);
    }
  }

  private async writeSaveFileVscode(
    fileHandle: BinEyeFileHandle,
    content: string | Blob
  ): Promise<SaveFileResult> {
    if (!fileHandle.token) {
      return { success: false, error: 'invalid-arguments' };
    }
    const result = await requestWriteSaveFile(fileHandle.token, await contentBytes(content));
    return result.success ? { success: true, fileHandle } : { success: false, error: result.error };
  }

  // ==================== C++ Backend Methods ====================

  private async openFileCppBackend(filter?: FileFilter): Promise<OpenFileResult> {
    if (!window.showOpenDialog || !window.readFile) {
      throw new Error('C++ backend file dialog binding not available');
    }

    // Convert extensions array to C++ format: [".ext1", ".ext2"] -> "*.ext1;*.ext2"
    const cppExtensions = filter?.extensions.map(ext => `*${ext}`).join(';');

    // Call C++ binding with filter
    const result: DialogResult = await window.showOpenDialog(filter?.name, cppExtensions);

    if (!result.success) {
      // Don't throw on user cancellation, let caller handle it
      if (result.error === 'user-cancelled') {
        throw new Error('user-cancelled');
      }
      throw new Error(result.error || 'Failed to open file');
    }

    if (!result.path) {
      throw new Error('No file path returned');
    }

    // Read the file content
    const readResult: ReadFileResult = await window.readFile(result.path);

    if (!readResult.success) {
      throw new Error(readResult.error || 'Failed to read file');
    }

    const fileName = baseName(result.path);

    return {
      fileHandle: {
        path: result.path,
        name: fileName,
      },
      content: readResult.data || '',
    };
  }

  private async showSaveDialogCppBackend(
    suggestedName?: string,
    filter?: FileFilter
  ): Promise<DialogResult> {
    if (!window.showSaveDialog) {
      throw new Error('C++ backend file dialog binding not available');
    }

    // Convert extensions array to C++ format: [".ext1", ".ext2"] -> "*.ext1;*.ext2"
    const cppExtensions = filter?.extensions.map(ext => `*${ext}`).join(';');

    // Convert default extension: ".words.bineye" -> "words.bineye"
    const cppDefaultExt = filter?.defaultExt?.replace(/^\./, '');

    return window.showSaveDialog(
      suggestedName || 'untitled',
      filter?.name,
      cppExtensions,
      cppDefaultExt
    );
  }

  /** Text through `writeFile`, a Blob's bytes as base64 through `writeBinaryFile` */
  private async writeFileCppBackend(path: string, content: string | Blob): Promise<WriteResult> {
    if (typeof content === 'string') {
      if (!window.writeFile) {
        throw new Error('C++ backend file write binding not available');
      }
      return window.writeFile(path, content);
    }

    if (!window.writeBinaryFile) {
      throw new Error('C++ backend binary write binding not available');
    }
    return window.writeBinaryFile(path, await blobToBase64(content));
  }

  private async saveFileCppBackend(
    content: string | Blob,
    existingPath?: string,
    suggestedName?: string,
    filter?: FileFilter
  ): Promise<SaveFileResult> {
    let path = existingPath;

    // If no existing path, show save dialog
    if (!path) {
      const dialogResult = await this.showSaveDialogCppBackend(suggestedName, filter);

      if (!dialogResult.success) {
        return {
          success: false,
          error: dialogResult.error || 'user-cancelled',
        };
      }

      path = dialogResult.path;
    }

    if (!path) {
      return {
        success: false,
        error: 'No file path provided',
      };
    }

    // Write the file
    const writeResult = await this.writeFileCppBackend(path, content);

    if (!writeResult.success) {
      return notWritten(writeResult);
    }

    const fileName = baseName(path) || 'unknown';

    return {
      success: true,
      fileHandle: {
        path,
        name: fileName,
      },
    };
  }

  // ==================== Modern Web API Methods ====================

  private async openFileModern(filter?: FileFilter): Promise<OpenFileResult> {
    // File System Access API format uses extensions array directly
    const types: FilePickerAcceptType[] | undefined = filter
      ? [
          {
            description: filter.name,
            accept: {
              [filter.mimeType || 'application/json']: filter.extensions,
            },
          },
        ]
      : undefined;

    const [fileHandle] = await window.showOpenFilePicker({
      types,
      multiple: false,
    });

    const file = await fileHandle.getFile();
    const content = await file.text();

    return {
      fileHandle: {
        name: file.name,
        handle: fileHandle,
      },
      content,
    };
  }

  private async saveFileModern(
    content: string | Blob,
    fileHandle?: BinEyeFileHandle,
    suggestedName?: string,
    filter?: FileFilter
  ): Promise<SaveFileResult> {
    let handle = fileHandle?.handle;

    // If no existing handle, show save dialog
    if (!handle) {
      handle = await window.showSaveFilePicker({
        suggestedName: suggestedName || 'untitled',
        types: fileTypes(filter),
      });
    } else {
      // A file that was opened may only be read until the user allows more. Asked here, as
      // `createWritable` throws the same error for a no and for a file that can't be written
      const permission = await (handle as PermittedFileHandle).requestPermission?.({
        mode: 'readwrite',
      });
      if (permission !== undefined && permission !== 'granted') {
        return { success: false, error: 'user-cancelled' };
      }
    }

    await writeToHandle(handle, content);

    const file = await handle.getFile();

    return {
      success: true,
      fileHandle: {
        name: file.name,
        handle,
      },
    };
  }

  // ==================== Legacy Web Methods ====================

  private async openFileLegacy(filter?: FileFilter): Promise<OpenFileResult> {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';

      // Set accept attribute from filter
      if (filter?.extensions) {
        // Extensions are already in correct format: [".words.bineye", ".bineye"]
        input.accept = filter.extensions.join(',');
      } else {
        input.accept = '*';
      }

      input.onchange = async e => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (!file) {
          reject(new Error('No file selected'));
          return;
        }

        try {
          const content = await file.text();
          resolve({
            fileHandle: {
              name: file.name,
            },
            content,
          });
        } catch (error) {
          reject(
            error instanceof Error ? error : new Error(String(error) || 'Failed to read file')
          );
        }
      };

      input.oncancel = () => {
        reject(new Error('user-cancelled'));
      };

      input.click();
    });
  }

  private saveFileLegacy(content: string | Blob, suggestedName?: string): SaveFileResult {
    const blob =
      typeof content === 'string' ? new Blob([content], { type: 'application/json' }) : content;
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = suggestedName || 'untitled';
    a.click();

    URL.revokeObjectURL(url);

    return {
      success: true,
      fileHandle: {
        name: suggestedName || 'untitled',
      },
    };
  }

  public static isDialogAbortError(error: unknown): boolean {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return true;
    }

    if (error instanceof Error) {
      return error.message === 'user-cancelled';
    }

    return false;
  }

  /**
   * Extract filename from a file path (cross-platform)
   * Handles both forward slashes and backslashes
   */
  public static getFileNameFromPath(path: string): string {
    return baseName(path) || 'unknown';
  }
}

// Export singleton instance
export const fileSystem = new FileSystemAdapter();
