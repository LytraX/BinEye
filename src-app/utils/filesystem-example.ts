/**
 * Example usage of the FileSystem adapter
 *
 * This file demonstrates how to use the filesystem utilities
 * across different platforms (Desktop C++ backend, Web, PWA)
 */

import {
  fileSystem,
  type BinEyeFileHandle,
  type OpenFileResult,
  type FileFilter,
} from './filesystem';

// Define file filter for BinEye files
const BINEYE_FILE_FILTER: FileFilter = {
  name: 'BinEye Files',
  extensions: ['.words.bineye', '.bineye'],
  mimeType: 'application/json',
  defaultExt: '.words.bineye',
};

// Example: Open a .words.bineye file
async function openBinEyeFile() {
  try {
    const result: OpenFileResult = await fileSystem.openFile(BINEYE_FILE_FILTER);

    console.log('Opened file:', result.fileHandle.name);
    console.log('Content:', result.content);

    // Parse the JSON content
    const data = JSON.parse(result.content);

    return {
      fileHandle: result.fileHandle,
      data,
    };
  } catch (error) {
    // Handle user cancellation gracefully
    if (error instanceof Error && error.message === 'user-cancelled') {
      console.log('User cancelled file selection');
      return null;
    }
    console.error('Failed to open file:', error);
    throw error;
  }
}

// Example: Save a .words.bineye file
async function saveBinEyeFile(
  data: any,
  fileHandle?: BinEyeFileHandle,
  suggestedName?: string
) {
  try {
    // Convert data to JSON string
    const content = JSON.stringify(data, null, 2);

    const result = await fileSystem.saveFile(
      content,
      fileHandle,
      suggestedName,
      BINEYE_FILE_FILTER
    );

    if (result.success) {
      console.log('File saved successfully:', result.fileHandle?.name);
      return result.fileHandle;
    } else {
      // Handle user cancellation gracefully
      if (result.error === 'user-cancelled') {
        console.log('User cancelled save dialog');
        return null;
      }
      throw new Error(result.error || 'Failed to save file');
    }
  } catch (error) {
    console.error('Failed to save file:', error);
    throw error;
  }
}

// Example: Save As (always show dialog)
async function saveAsDialog(data: any, suggestedName?: string) {
  try {
    const content = JSON.stringify(data, null, 2);

    // Pass undefined as fileHandle to force dialog
    const result = await fileSystem.saveFile(
      content,
      undefined,
      suggestedName || 'untitled.words.bineye',
      BINEYE_FILE_FILTER
    );

    if (result.success) {
      console.log('File saved as:', result.fileHandle?.name);
      return result.fileHandle;
    } else {
      // Handle user cancellation gracefully
      if (result.error === 'user-cancelled') {
        console.log('User cancelled save dialog');
        return null;
      }
      throw new Error(result.error || 'Failed to save file');
    }
  } catch (error) {
    console.error('Failed to save file:', error);
    throw error;
  }
}

// Example: React component usage
export function FileOperationsExample() {
  // Store the current file handle in state
  const [currentFile, setCurrentFile] = React.useState<BinEyeFileHandle | null>(null);
  const [fileData, setFileData] = React.useState<any>(null);

  const handleOpen = async () => {
    try {
      const result = await openBinEyeFile();
      setCurrentFile(result.fileHandle);
      setFileData(result.data);
    } catch (error) {
      console.error('Open failed:', error);
      // Show error to user
    }
  };

  const handleSave = async () => {
    if (!fileData) return;

    try {
      // If we have a current file, save to it; otherwise show dialog
      const newHandle = await saveBinEyeFile(fileData, currentFile);
      if (newHandle) {
        setCurrentFile(newHandle);
      }
    } catch (error) {
      console.error('Save failed:', error);
      // Show error to user
    }
  };

  const handleSaveAs = async () => {
    if (!fileData) return;

    try {
      const newHandle = await saveAsDialog(fileData, 'my-data.words.bineye');
      if (newHandle) {
        setCurrentFile(newHandle);
      }
    } catch (error) {
      console.error('Save As failed:', error);
      // Show error to user
    }
  };

  return (
    <div>
      <button onClick={handleOpen}>Open</button>
      <button onClick={handleSave} disabled={!fileData}>
        Save
      </button>
      <button onClick={handleSaveAs} disabled={!fileData}>
        Save As
      </button>
      {currentFile && <p>Current file: {currentFile.name}</p>}
    </div>
  );
}

// Example data structure for .words.bineye files
export interface WordsBinEyeData {
  version: string;
  created: string;
  modified: string;
  words: {
    address: string;
    value: string;
    type: string;
    size: number;
  }[];
  metadata?: {
    [key: string]: any;
  };
}

// Example: Create a new .words.bineye file
export function createNewWordsBinEyeFile(): WordsBinEyeData {
  return {
    version: '1.0',
    created: new Date().toISOString(),
    modified: new Date().toISOString(),
    words: [],
    metadata: {},
  };
}

// Example: Validate .words.bineye file format
export function validateWordsBinEyeFile(data: any): data is WordsBinEyeData {
  return (
    typeof data === 'object' &&
    data !== null &&
    typeof data.version === 'string' &&
    Array.isArray(data.words)
  );
}
