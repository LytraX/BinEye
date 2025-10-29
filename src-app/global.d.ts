export {};

declare global {
  interface Window {
    bineye: {
      os?: {
        platform: string;
        arch: string;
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
      error?:
        | 'user-cancelled'
        | 'invalid-arguments'
        | 'file-not-found'
        | 'file-read-failed'
        | 'file-write-failed'
        | 'unsupported-platform';
    }>;
    showSaveDialog?: (
      suggestedName?: string,
      filterName?: string,
      filterExtensions?: string,
      defaultExt?: string
    ) => Promise<{
      success: boolean;
      path?: string;
      error?:
        | 'user-cancelled'
        | 'invalid-arguments'
        | 'file-not-found'
        | 'file-read-failed'
        | 'file-write-failed'
        | 'unsupported-platform';
    }>;
    readFile?: (path: string) => Promise<{
      success: boolean;
      data?: string;
      error?:
        | 'user-cancelled'
        | 'invalid-arguments'
        | 'file-not-found'
        | 'file-read-failed'
        | 'file-write-failed'
        | 'unsupported-platform';
    }>;
    writeFile?: (
      path: string,
      content: string
    ) => Promise<{
      success: boolean;
      error?:
        | 'user-cancelled'
        | 'invalid-arguments'
        | 'file-not-found'
        | 'file-read-failed'
        | 'file-write-failed'
        | 'unsupported-platform';
    }>;
    openExternalUrl?: (url: string) => Promise<void>;
  }
}
