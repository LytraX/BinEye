import {
  OsPlatform,
  PlatformArchitecture,
  FSB_ERROR_USER_CANCELLED,
  FSB_ERROR_UNSUPPORTED_PLATFORM,
  FSB_ERROR_FILE_NOT_FOUND,
  FSB_ERROR_FILE_READ_FAILED,
  FSB_ERROR_INVALID_ARGUMENTS,
  FSB_ERROR_FILE_WRITE_FAILED,
} from '@utils/types';

declare global {
  interface Window {
    bineye: {
      os?: {
        platform: OsPlatform;
        arch: PlatformArchitecture;
      };
      backend?: {
        implementation: 'cpp';
        msPackageName: string | null;
      };
      args?: {
        error: string | null;
        filePath: string | null;
      };
    };
    // VSCode extension data
    vscodeSessionData?: unknown;
    vscodeFilePath?: string;

    // C++ Backend File System Bindings (only available in desktop app)
    showOpenDialog?: (
      filterName?: string,
      filterExtensions?: string
    ) => Promise<{
      success: boolean;
      path?: string;
      error?: FSB_ERROR_USER_CANCELLED | FSB_ERROR_UNSUPPORTED_PLATFORM;
    }>;
    showSaveDialog?: (
      suggestedName?: string,
      filterName?: string,
      filterExtensions?: string,
      defaultExt?: string
    ) => Promise<{
      success: boolean;
      path?: string;
      error?: FSB_ERROR_USER_CANCELLED | FSB_ERROR_UNSUPPORTED_PLATFORM;
    }>;
    readFile?: (path: string) => Promise<{
      success: boolean;
      data?: string;
      error?: FSB_ERROR_FILE_NOT_FOUND | FSB_ERROR_FILE_READ_FAILED | FSB_ERROR_INVALID_ARGUMENTS;
    }>;
    writeFile?: (
      path: string,
      content: string
    ) => Promise<{
      success: boolean;
      error?: FSB_ERROR_FILE_WRITE_FAILED | FSB_ERROR_INVALID_ARGUMENTS;
    }>;
    // Standard base64 (padding required, no line breaks); invalid input is `invalid-arguments`
    writeBinaryFile?: (
      path: string,
      base64: string
    ) => Promise<{
      success: boolean;
      error?: FSB_ERROR_INVALID_ARGUMENTS | FSB_ERROR_FILE_WRITE_FAILED;
    }>;
    clipboardWriteText?: (text: string) => Promise<{
      success: boolean;
      error?: string;
    }>;
    openExternalUrl?: (url: string) => Promise<void>;
  }

  interface WindowEventMap {
    // Dispatched by the VS Code webview (src-vscode/src/view.ts) with the document to load
    'vscode-session-data': CustomEvent<{
      type: string;
      // The parsed document JSON, or its text when it isn't JSON
      data: { rawContent?: string } | Record<string, unknown>;
      filePath: string;
    }>;
  }
}
