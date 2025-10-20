# BinEye File System Implementation

## Overview

This document describes the cross-platform file system implementation for BinEye, supporting `.words.bineye` JSON files across Desktop (C++ backend), Web, and PWA platforms.

## Architecture

### 1. C++ Backend (Desktop App)

**Files:**
- `src-bin/infrastructure/FileSystemBindings.h`
- `src-bin/infrastructure/FileSystemBindings.cpp`
- Updated: `src-bin/bineye.cpp`

**Platform Support:**
- ✅ Windows (Win32 API - `GetOpenFileName`/`GetSaveFileName`)
- ✅ macOS (Cocoa - `NSOpenPanel`/`NSSavePanel`)
- ✅ Linux (GTK - `gtk_file_chooser_dialog_new`)

**C++ Bindings:**
```cpp
window.showOpenDialog() -> Promise<{success: bool, path?: string, error?: string}>
window.showSaveDialog(suggestedName?) -> Promise<{success: bool, path?: string, error?: string}>
window.readFile(path) -> Promise<{success: bool, data?: string, error?: string}>
window.writeFile(path, content) -> Promise<{success: bool, error?: string}>
```

### 2. TypeScript Adapter (Frontend)

**Files:**
- `src-app/utils/filesystem.ts` - Main adapter
- `src-app/utils/filesystem-example.ts` - Usage examples
- Updated: `src-app/global.d.ts` - Type definitions

**Fallback Strategy:**
1. **Desktop C++ Backend** (`isCppBackend === true`)
   - Uses native file dialogs via C++ bindings
   - Full file system access with path persistence
   - Best user experience for desktop

2. **Modern Web API** (File System Access API available)
   - Uses `showOpenFilePicker()` / `showSaveFilePicker()`
   - Supported in: Chrome/Edge 86+, Safari 15.2+
   - Can maintain file handles for saving without re-prompting

3. **Legacy Web** (Fallback)
   - Uses traditional `<input type="file">` for opening
   - Uses `<a download>` for saving (downloads to Downloads folder)
   - Works in all browsers
   - No path persistence

## Usage

### Basic Example

```typescript
import { fileSystem } from '@/utils/filesystem';

// Open a file
const result = await fileSystem.openFile();
console.log('File:', result.fileHandle.name);
console.log('Content:', result.content);

// Parse JSON
const data = JSON.parse(result.content);

// Save file
const saveResult = await fileSystem.saveFile(
  JSON.stringify(data, null, 2),
  result.fileHandle,  // Use existing file handle (if available)
  'my-file.words.bineye'
);

if (saveResult.success) {
  console.log('Saved!');
}
```

### React Component Example

```typescript
import { fileSystem, BinEyeFileHandle } from '@/utils/filesystem';

function MyComponent() {
  const [fileHandle, setFileHandle] = useState<BinEyeFileHandle | null>(null);
  const [data, setData] = useState<any>(null);

  const handleOpen = async () => {
    try {
      const result = await fileSystem.openFile();
      setFileHandle(result.fileHandle);
      setData(JSON.parse(result.content));
    } catch (error) {
      console.error('Failed to open:', error);
    }
  };

  const handleSave = async () => {
    try {
      const content = JSON.stringify(data, null, 2);
      const result = await fileSystem.saveFile(content, fileHandle);

      if (result.success && result.fileHandle) {
        setFileHandle(result.fileHandle);
      }
    } catch (error) {
      console.error('Failed to save:', error);
    }
  };

  const handleSaveAs = async () => {
    try {
      const content = JSON.stringify(data, null, 2);
      // Pass undefined to force dialog
      const result = await fileSystem.saveFile(content, undefined, 'untitled.words.bineye');

      if (result.success && result.fileHandle) {
        setFileHandle(result.fileHandle);
      }
    } catch (error) {
      console.error('Failed to save as:', error);
    }
  };

  return (
    <div>
      <button onClick={handleOpen}>Open</button>
      <button onClick={handleSave} disabled={!data}>Save</button>
      <button onClick={handleSaveAs} disabled={!data}>Save As...</button>
      {fileHandle && <p>File: {fileHandle.name}</p>}
    </div>
  );
}
```

## Platform Detection

The adapter automatically detects the platform using `src-app/utils/system.ts`:

```typescript
import { isCppBackend, isVSCode } from '@/utils/system';

// isCppBackend: true when running in desktop app with C++ backend
// isVSCode: true when running in VSCode extension
```

## File Format: `.words.bineye`

BinEye uses JSON files with the `.words.bineye` extension:

```json
{
  "version": "1.0",
  "created": "2025-10-19T12:00:00Z",
  "modified": "2025-10-19T12:30:00Z",
  "words": [
    {
      "address": "0x00000000",
      "value": "00000000",
      "type": "uint32",
      "size": 4
    }
  ],
  "metadata": {
    "author": "User Name",
    "description": "My binary analysis"
  }
}
```

## Building the C++ Backend

Ensure your build system includes the new files:

### CMakeLists.txt (example)

```cmake
add_executable(bineye
  src-bin/bineye.cpp
  src-bin/infrastructure/FileSystemBindings.cpp
  # ... other files
)

# Platform-specific libraries
if(WIN32)
  target_link_libraries(bineye PRIVATE comdlg32)
elseif(APPLE)
  target_link_libraries(bineye PRIVATE "-framework AppKit")
elseif(UNIX)
  find_package(PkgConfig REQUIRED)
  pkg_check_modules(GTK3 REQUIRED gtk+-3.0)
  target_include_directories(bineye PRIVATE ${GTK3_INCLUDE_DIRS})
  target_link_libraries(bineye PRIVATE ${GTK3_LIBRARIES})
endif()
```

## Testing

### Desktop App Testing

1. Build the C++ application
2. Launch the application
3. Open browser console: `window.showOpenDialog`
4. Should see: `ƒ showOpenDialog() { [native code] }`

### Web App Testing

1. Run the dev server
2. Check console: `window.showOpenDialog`
3. Should be `undefined` (will use web APIs)

### Manual Testing

```typescript
// In browser console:

// Desktop
const result = await window.showOpenDialog();
console.log(result);

// Web (modern)
const [handle] = await window.showOpenFilePicker();
console.log(handle);
```

## Browser Compatibility

| Platform | Method | Windows | macOS | Linux | Browser Support |
|----------|--------|---------|-------|-------|-----------------|
| Desktop C++ | Native dialogs | ✅ | ✅ | ✅ | N/A |
| Web Modern | File System Access API | ✅ | ✅ | ✅ | Chrome 86+, Edge 86+, Safari 15.2+ |
| Web Legacy | Input/Download | ✅ | ✅ | ✅ | All browsers |
| VSCode Extension | VSCode API | ✅ | ✅ | ✅ | N/A |

## Limitations

### Desktop C++ Backend
- ✅ Full file system access
- ✅ Maintains file paths
- ✅ Native OS dialogs
- ✅ Can overwrite existing files

### Web File System Access API
- ✅ Native file pickers
- ✅ Can maintain file handles
- ⚠️ Requires user permission
- ⚠️ Limited browser support

### Web Legacy
- ⚠️ Downloads go to Downloads folder
- ⚠️ No path persistence
- ⚠️ Must re-select file for each save
- ✅ Works everywhere

## Future Enhancements

1. **Recent Files List** - Store recent file paths (desktop only)
2. **Auto-save** - Periodic saves to current file
3. **File Watchers** - Detect external file changes (desktop only)
4. **Drag & Drop** - Drag files into the app
5. **Multiple Files** - Open multiple `.words.bineye` files in tabs

## Troubleshooting

### "File dialogs not supported on this platform"
- C++ backend not compiled correctly for your platform
- Missing platform-specific libraries (GTK on Linux, AppKit on macOS)

### "User cancelled" error
- Normal - user closed dialog without selecting a file
- Handle gracefully in UI

### "Failed to open file" on desktop
- Check file permissions
- Ensure file exists
- Check file path encoding (especially for non-ASCII characters)

### File System Access API not available
- Update to a modern browser (Chrome 86+, Edge 86+)
- Falls back to legacy method automatically

## References

- [File System Access API](https://developer.mozilla.org/en-US/docs/Web/API/File_System_Access_API)
- [webview library](https://github.com/webview/webview)
- Windows: [Common Dialog Box Library](https://docs.microsoft.com/en-us/windows/win32/dlgbox/common-dialog-box-library)
- macOS: [NSOpenPanel](https://developer.apple.com/documentation/appkit/nsopenpanel)
- Linux: [GTK File Chooser](https://docs.gtk.org/gtk3/class.FileChooserDialog.html)
