/**
 * The app's end of the VS Code protocol (`@shared/tools/words/vscode/protocol`) that the stores use:
 * posting messages, and the revision of the last `loadDocument` the app applied, which every
 * `documentChanged` carries. No store imports, so `persistence.ts` can use it.
 * Spec: docs/en/architecture/HOST.md#vs-code.
 */
import { DocumentV2, serializeDocument } from '@shared/format/words';
import { WebviewToExtensionMessage } from '@shared/tools/words/vscode/protocol';
import { vscodeApi } from '@utils/system';

/** The revision of the last `loadDocument` applied; null before the first one */
let loadedRevision: number | null = null;

export function postToExtension(message: WebviewToExtensionMessage): void {
  vscodeApi?.postMessage(message);
}

export function setLoadedRevision(revision: number | null): void {
  loadedRevision = revision;
}

export function getLoadedRevision(): number | null {
  return loadedRevision;
}

/**
 * Send the document after an edit. Nothing is sent before the first `loadDocument`: an edit must
 * be based on the text document.
 */
export function sendDocumentChanged(document: DocumentV2): void {
  if (loadedRevision === null) return;

  postToExtension({
    type: 'documentChanged',
    text: serializeDocument(document),
    revision: loadedRevision,
  });
}
