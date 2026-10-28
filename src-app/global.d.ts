import type { BinEyeHostGlobals, DesktopBindings } from '@shared/host/bindings';

declare global {
  // The desktop bindings (src-shared/typescript/host/bindings.ts): only in the desktop app
  interface Window extends Partial<DesktopBindings> {
    bineye: BinEyeHostGlobals;
    // VSCode extension data
    vscodeSessionData?: unknown;
    vscodeFilePath?: string;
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
