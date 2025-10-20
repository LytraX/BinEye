# BinEye FileSystem API Usage Guide

## Overview

The FileSystem API provides a unified interface for file operations across all platforms (Desktop, Web, PWA) with configurable file filters and standardized error codes.

## File Filters

File filters allow you to specify which file types should be shown in file dialogs.

### Filter Configuration

```typescript
import { FileFilter } from '@/utils/filesystem';

const BINEYE_FILE_FILTER: FileFilter = {
  name: 'BinEye Files',                       // Display name in dialog
  extensions: ['.words.bineye', '.bineye'],   // Array of extensions (with dots)
  mimeType: 'application/json',               // MIME type (optional)
  defaultExt: '.words.bineye'                 // Default extension (with dot)
};
```

**Format Notes:**
- ✅ Extensions must start with a dot: `".words.bineye"` not `"words.bineye"`
- ✅ Use array format for Web API compatibility
- ✅ Adapter automatically converts to platform-specific format:
  - **Desktop C++**: `[".ext1", ".ext2"]` → `"*.ext1;*.ext2"`
  - **Web (FSA)**: Uses array directly
  - **Web (Legacy)**: `[".ext1", ".ext2"]` → `".ext1,.ext2"`

### Multiple File Type Example

```typescript
const MULTI_FORMAT_FILTER: FileFilter = {
  name: 'Project Files',
  extensions: ['.words.bineye', '.bineye', '.json'],
  mimeType: 'application/json',
  defaultExt: '.words.bineye'
};
```

## Error Codes

All errors are returned as standardized error codes instead of error messages:

```typescript
type FileSystemErrorCode =
  | 'user-cancelled'         // User closed dialog without selecting
  | 'invalid-arguments'      // Invalid parameters passed
  | 'file-not-found'         // File doesn't exist or can't be accessed
  | 'file-read-failed'       // Failed to read file contents
  | 'file-write-failed'      // Failed to write file contents
  | 'unsupported-platform';  // Platform not supported
```

### Handling Errors

```typescript
try {
  const result = await fileSystem.openFile(filter);
  // Process result
} catch (error) {
  if (error instanceof Error && error.message === 'user-cancelled') {
    // User cancelled - this is normal, don't show error
    console.log('User cancelled');
    return;
  }
  // Other errors - show to user
  showErrorToUser(error.message);
}
```

## API Reference

### Opening Files

```typescript
import { fileSystem, FileFilter } from '@/utils/filesystem';

const filter: FileFilter = {
  name: 'BinEye Files',
  extensions: '*.words.bineye;*.bineye',
  defaultExt: 'words.bineye'
};

// Open with filter
const result = await fileSystem.openFile(filter);

// Open without filter (all files)
const result = await fileSystem.openFile();

// Result structure
interface OpenFileResult {
  fileHandle: BinEyeFileHandle;  // Handle for future saves
  content: string;                // File contents as string
}
```

### Saving Files

```typescript
// Save with filter
const result = await fileSystem.saveFile(
  jsonContent,
  existingFileHandle,  // Optional: reuse for "Save"
  'my-file.words.bineye',
  filter
);

// Save As (always show dialog)
const result = await fileSystem.saveFile(
  jsonContent,
  undefined,  // Force dialog by passing undefined
  'untitled.words.bineye',
  filter
);

// Result structure
interface SaveFileResult {
  success: boolean;
  fileHandle?: BinEyeFileHandle;
  error?: FileSystemErrorCode;
}
```

## Complete Example

```typescript
import { fileSystem, FileFilter, FileSystemErrorCode } from '@/utils/filesystem';

// Define your file filter
const BINEYE_FILTER: FileFilter = {
  name: 'BinEye Files',
  extensions: ['.words.bineye', '.bineye'],
  mimeType: 'application/json',
  defaultExt: '.words.bineye'
};

// Component state
let currentFile: BinEyeFileHandle | null = null;
let fileData: any = null;

// Open file
async function handleOpen() {
  try {
    const result = await fileSystem.openFile(BINEYE_FILTER);

    currentFile = result.fileHandle;
    fileData = JSON.parse(result.content);

    console.log('Opened:', result.fileHandle.name);
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === 'user-cancelled') {
        // User cancelled - silent
        return;
      }
      // Show error to user
      showError(`Failed to open file: ${error.message}`);
    }
  }
}

// Save file
async function handleSave() {
  if (!fileData) return;

  try {
    const content = JSON.stringify(fileData, null, 2);

    const result = await fileSystem.saveFile(
      content,
      currentFile,  // Reuse existing file if available
      currentFile?.name || 'untitled.words.bineye',
      BINEYE_FILTER
    );

    if (result.success) {
      currentFile = result.fileHandle!;
      console.log('Saved:', currentFile.name);
    } else if (result.error === 'user-cancelled') {
      // User cancelled - silent
      return;
    } else {
      showError(`Save failed: ${result.error}`);
    }
  } catch (error) {
    console.error('Save error:', error);
  }
}

// Save As
async function handleSaveAs() {
  if (!fileData) return;

  try {
    const content = JSON.stringify(fileData, null, 2);

    const result = await fileSystem.saveFile(
      content,
      undefined,  // Force dialog
      'untitled.words.bineye',
      BINEYE_FILTER
    );

    if (result.success) {
      currentFile = result.fileHandle!;
      console.log('Saved as:', currentFile.name);
    } else if (result.error !== 'user-cancelled') {
      showError(`Save As failed: ${result.error}`);
    }
  } catch (error) {
    console.error('Save As error:', error);
  }
}
```

## React Component Example

```tsx
import React, { useState } from 'react';
import { fileSystem, FileFilter, BinEyeFileHandle } from '@/utils/filesystem';

const FILTER: FileFilter = {
  name: 'BinEye Files',
  extensions: ['.words.bineye'],
  mimeType: 'application/json',
  defaultExt: '.words.bineye'
};

export function FileMenu() {
  const [file, setFile] = useState<BinEyeFileHandle | null>(null);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const handleOpen = async () => {
    setError(null);
    try {
      const result = await fileSystem.openFile(FILTER);
      setFile(result.fileHandle);
      setData(JSON.parse(result.content));
    } catch (err) {
      if (err instanceof Error && err.message !== 'user-cancelled') {
        setError(`Open failed: ${err.message}`);
      }
    }
  };

  const handleSave = async () => {
    if (!data) return;
    setError(null);

    try {
      const content = JSON.stringify(data, null, 2);
      const result = await fileSystem.saveFile(
        content,
        file,
        file?.name || 'untitled.words.bineye',
        FILTER
      );

      if (result.success) {
        setFile(result.fileHandle!);
      } else if (result.error !== 'user-cancelled') {
        setError(`Save failed: ${result.error}`);
      }
    } catch (err) {
      setError(`Save error: ${err}`);
    }
  };

  return (
    <div>
      <button onClick={handleOpen}>Open</button>
      <button onClick={handleSave} disabled={!data}>Save</button>
      {file && <p>Current file: {file.name}</p>}
      {error && <p style={{ color: 'red' }}>{error}</p>}
    </div>
  );
}
```

## Platform-Specific Behavior

### Desktop (C++ Backend)
- **Filter format**: `[".words.bineye", ".bineye"]` → Converted to `"*.words.bineye;*.bineye"`
- **Dialog**: Native OS file dialogs (Win32/GTK/Cocoa)
- **Extensions**: Automatically added on save (Windows/Linux)
- **Error codes**: All supported

### Web (File System Access API)
- **Filter format**: `[".words.bineye", ".bineye"]` → Used directly
- **Dialog**: Browser native file picker
- **MIME type**: Used in accept configuration
- **Persistence**: Can maintain file handles between saves
- **Error codes**: All supported

### Web (Legacy)
- **Filter format**: `[".words.bineye", ".bineye"]` → Converted to `.words.bineye,.bineye`
- **Dialog**: Traditional `<input type="file">`
- **Save**: Downloads to Downloads folder
- **Error codes**: Limited (mainly `user-cancelled`)

## Best Practices

1. **Always define filters**: Improves UX by showing only relevant files
2. **Handle user-cancelled**: Don't show errors for cancellations
3. **Reuse file handles**: Pass existing handle to avoid re-prompting on save
4. **Validate JSON**: Always validate JSON after loading
5. **Provide defaults**: Use sensible default filenames

## Testing Error Handling

```typescript
// Test each error code
const errorMessages: Record<FileSystemErrorCode, string> = {
  'user-cancelled': 'Selection cancelled',
  'invalid-arguments': 'Invalid file operation',
  'file-not-found': 'File not found',
  'file-read-failed': 'Could not read file',
  'file-write-failed': 'Could not write file',
  'unsupported-platform': 'Platform not supported'
};

function handleFileError(error: FileSystemErrorCode) {
  if (error === 'user-cancelled') {
    // Silent - don't show to user
    return;
  }

  const message = errorMessages[error] || 'Unknown error';
  showErrorNotification(message);
}
```

## C++ Backend API

The TypeScript adapter automatically converts the filter format before calling C++ bindings:

```typescript
// TypeScript API
const filter: FileFilter = {
  name: 'BinEye Files',
  extensions: ['.words.bineye', '.bineye'],  // Array format
  defaultExt: '.words.bineye'
};

// Adapter converts to C++ format:
// extensions: [".words.bineye", ".bineye"] → "*.words.bineye;*.bineye"
// defaultExt: ".words.bineye" → "words.bineye"

// Then calls C++ bindings:
window.showOpenDialog("BinEye Files", "*.words.bineye;*.bineye")
window.showSaveDialog("file.words.bineye", "BinEye Files", "*.words.bineye;*.bineye", "words.bineye")
```

**C++ Binding Signatures:**
```typescript
showOpenDialog(filterName?: string, filterExtensions?: string)
showSaveDialog(suggestedName?: string, filterName?: string, filterExtensions?: string, defaultExt?: string)
readFile(path: string)
writeFile(path: string, content: string)
```

All return promises with standardized error codes.
