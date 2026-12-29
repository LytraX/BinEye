/**
 * Show in folder (UI.md, "Sources"): the system's file manager opens on a file
 * with it selected, or on the folder a node writes to. The host decides, by its own rule, whether it
 * shows the path: only a file the user picked or loaded this session, one a node of the document
 * writes to, or an approved link (HOST.md "Files"; VSCODE.md "Links"):
 * - the desktop: its `__bmReveal` binding;
 * - VS Code: the extension, with VS Code's `revealFileInOS`;
 * - the web: never (a browser gives the page no path).
 */
import { hasDesktopHost, revealFile } from '@shared/tools/bitsmixer/client/desktop';
import { isVSCode } from '@utils/system';
import { documents } from './document';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import * as vs from './vscode-host';

/** Why the host didn't show it: a path it doesn't know, or its file manager failed */
export interface RevealFailure {
  kind: 'refused' | 'failed';
  message: string;
}

/** Opens the file manager on the file, or in the folder; null when it did, else why not */
export async function revealPath(path: string, folder = false): Promise<RevealFailure | null> {
  try {
    if (isVSCode) {
      await vs.request({ op: 'reveal', doc: documents.docId, path, folder });
    } else if (hasDesktopHost(globalThis)) {
      await revealFile(globalThis, {
        path,
        doc: documents.docId,
        docPath: useDocStore.getState().path,
        folder,
      });
    } else {
      return { kind: 'failed', message: 'no host' };
    }
    return null;
  } catch (error) {
    const code = (error as { code?: string }).code;
    const message = error instanceof Error ? error.message : String(error);
    // The desktop's not-approved arrives as `refused`; VS Code's keeps its own code. A refusal is
    // the popover's question, not a failure
    const refused = code === 'not-approved' || code === 'refused';
    if (!refused) console.warn('Show in folder:', error);
    return { kind: refused ? 'refused' : 'failed', message };
  }
}
