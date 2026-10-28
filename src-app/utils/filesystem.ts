import { isCppBackend, isVSCode } from './system';

/**
 * File handle for opened files (used in web File System Access API)
 */
export interface BinEyeFileHandle {
  path?: string;
  name: string;
  handle?: FileSystemFileHandle; // For File System Access API
}

/**
 * Result from opening a file
 */
export interface OpenFileResult {
  fileHandle: BinEyeFileHandle;
  content: string;
}

/**
 * Result from saving a file
 */
export interface SaveFileResult {
  success: boolean;
  fileHandle?: BinEyeFileHandle;
  error?: string;
}

/**
 * Error codes from C++ backend bindings
 */
export type FileSystemErrorCode =
  | 'user-cancelled'
  | 'invalid-arguments'
  | 'file-not-found'
  | 'file-read-failed'
  | 'file-write-failed'
  | 'unsupported-platform';

/**
 * Response from C++ backend bindings
 */
interface CppFileDialogResponse {
  success: boolean;
  path?: string;
  error?: FileSystemErrorCode;
}

interface CppFileReadResponse {
  success: boolean;
  data?: string;
  error?: FileSystemErrorCode;
}

interface CppFileWriteResponse {
  success: boolean;
  error?: FileSystemErrorCode;
}

/**
 * File filter configuration
 */
export interface FileFilter {
  name: string; // Display name: "BinEye Files"
  extensions: FileExtension[]; // Extensions: [".words.bineye", ".bineye"] - specific first, generic second
  mimeType?: MIMEType; // MIME type: "application/json"
  defaultExt?: FileExtension; // Default extension: ".words.bineye" (with dot) - use specific for VS Code routing
}

/**
 * File system adapter that handles file operations across different platforms
 * - Desktop (C++ backend): Uses native file dialogs and file I/O
 * - Web (modern): Uses File System Access API
 * - Web (legacy): Uses traditional file input/download
 * - VSCode extension: Uses VSCode API (if needed)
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
   * Save a file using the appropriate method for the platform. A Blob is written as is in the
   * browser; the desktop host writes text only (a binary write comes with export task 29).
   */
  async saveFile(
    content: string | Blob,
    fileHandle?: BinEyeFileHandle,
    suggestedName?: string,
    filter?: FileFilter
  ): Promise<SaveFileResult> {
    if (isCppBackend) {
      if (typeof content !== 'string') {
        throw new Error('The desktop host writes text files only');
      }
      return this.saveFileCppBackend(content, fileHandle?.path, suggestedName, filter);
    } else if (isVSCode) {
      throw new Error('VSCode file saving should be handled by the extension');
    } else if (this.supportsFSA) {
      return this.saveFileModern(content, fileHandle, suggestedName, filter);
    } else {
      return this.saveFileLegacy(content, suggestedName);
    }
  }

  // ==================== C++ Backend Methods ====================

  private async openFileCppBackend(filter?: FileFilter): Promise<OpenFileResult> {
    if (!window.showOpenDialog || !window.readFile) {
      throw new Error('C++ backend file dialog binding not available');
    }

    // Convert extensions array to C++ format: [".ext1", ".ext2"] -> "*.ext1;*.ext2"
    const cppExtensions = filter?.extensions.map(ext => `*${ext}`).join(';');

    // Call C++ binding with filter
    const result: CppFileDialogResponse = await window.showOpenDialog(filter?.name, cppExtensions);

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
    const readResult: CppFileReadResponse = await window.readFile(result.path);

    if (!readResult.success) {
      throw new Error(readResult.error || 'Failed to read file');
    }

    const fileName = result.path.split(/[/\\]/).pop() || 'unknown';

    return {
      fileHandle: {
        path: result.path,
        name: fileName,
      },
      content: readResult.data || '',
    };
  }

  private async saveFileCppBackend(
    content: string,
    existingPath?: string,
    suggestedName?: string,
    filter?: FileFilter
  ): Promise<SaveFileResult> {
    if (!window.showSaveDialog || !window.writeFile) {
      throw new Error('C++ backend file dialog binding not available');
    }

    let path = existingPath;

    // If no existing path, show save dialog
    if (!path) {
      // Convert extensions array to C++ format: [".ext1", ".ext2"] -> "*.ext1;*.ext2"
      const cppExtensions = filter?.extensions.map(ext => `*${ext}`).join(';');

      // Convert default extension: ".words.bineye" -> "words.bineye"
      const cppDefaultExt = filter?.defaultExt?.replace(/^\./, '');

      const dialogResult: CppFileDialogResponse = await window.showSaveDialog(
        suggestedName || 'untitled',
        filter?.name,
        cppExtensions,
        cppDefaultExt
      );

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
    const writeResult: CppFileWriteResponse = await window.writeFile(path, content);

    if (!writeResult.success) {
      return {
        success: false,
        error: writeResult.error || 'file-write-failed',
      };
    }

    const fileName = path.split(/[/\\]/).pop() || 'unknown';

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
      // File System Access API format uses extensions array directly
      const types = filter
        ? [
            {
              description: filter.name,
              accept: {
                [filter.mimeType || 'application/json']: filter.extensions,
              },
            },
          ]
        : undefined;

      handle = await window.showSaveFilePicker({
        suggestedName: suggestedName || 'untitled',
        types,
      });
    }

    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();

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
    return path.split(/[/\\]/).pop() || 'unknown';
  }
}

// Export singleton instance
export const fileSystem = new FileSystemAdapter();
