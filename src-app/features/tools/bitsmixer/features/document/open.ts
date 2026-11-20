/**
 * BitsMixer's own Open: the platform's dialog for `*.bitsmixer.bineye`, then the document. A
 * Words document picked here is refused with a line saying so (the app's Open, Words' toolbar,
 * routes either kind: open-request.ts).
 */
import i18n from 'i18next';
import { BITSMIXER_EXTENSION, BITSMIXER_MIMETYPE } from '@shared/format/bitsmixer/manifest';
import type { DesktopBindings } from '@shared/host/bindings';
import {
  kindOfFile,
  kindOfPath,
  takeOpenRequests,
  type OpenRequest,
} from '@features/tools/bitsmixer/open-request';
import { docErrorText, documents } from './document';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { hasFilePickers } from './web-storage';

function refuseWords(): void {
  useDocStore.getState().set({
    message: { kind: 'error', text: i18n.t('tools.bitsmixer.document.errors.invalidStructure') },
  });
}

/** Opens what a request names (the app's Open, or this tool's) */
export async function openRequest(r: OpenRequest): Promise<void> {
  if ('path' in r) {
    if ((await kindOfPath(r.path)) === 'words') return refuseWords();
    return documents.openPath(r.path);
  }
  if ((await kindOfFile(r.file)) === 'words') return refuseWords();
  return documents.openFile(r.file, r.handle);
}

/** The Open button: the dialog, then the document */
export async function openDocumentDialog(): Promise<void> {
  if (documents.host === 'desktop') {
    const w = globalThis as unknown as Partial<DesktopBindings>;
    if (!w.showOpenDialog) return;
    const r = await w.showOpenDialog(
      i18n.t('tools.bitsmixer.document.fileType'),
      `*${BITSMIXER_EXTENSION}`
    );
    if (!r.success || !r.path) return;
    return openRequest({ path: r.path });
  }
  if (hasFilePickers()) {
    let handle: FileSystemFileHandle;
    try {
      [handle] = await window.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: i18n.t('tools.bitsmixer.document.fileType'),
            accept: { [BITSMIXER_MIMETYPE]: ['.bineye'] },
          },
        ],
      });
    } catch {
      return; // cancelled
    }
    return openRequest({ file: await handle.getFile(), handle });
  }
  // Firefox and Safari: a file input
  const file = await new Promise<File | null>(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = `${BITSMIXER_EXTENSION},.bineye`;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  if (file) return openRequest({ file, handle: null });
}

/** The tool takes the app's Open requests once its document has started */
export function listenForOpenRequests(): () => void {
  return takeOpenRequests(r => {
    void openRequest(r).catch(error =>
      useDocStore.getState().set({
        busy: null,
        message: { kind: 'error', text: docErrorText(error) },
      })
    );
  });
}
