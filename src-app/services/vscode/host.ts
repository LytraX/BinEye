/**
 * The app in a VS Code webview: the one listener for the extension's messages, started with the
 * app (`main.tsx`) and alive as long as the page. It says `ready`, then applies every
 * `loadDocument` (the text document after any change the webview didn't make), passes the answers
 * to requests on (`requests.ts`), and shows a protocol mismatch or an unreadable document as an
 * error.
 * Spec: docs/en/architecture/HOST.md#vs-code; the protocol: `@shared/tools/words/vscode/protocol`.
 */
import i18n from 'i18next';
import { create } from 'zustand';
import type { Tool } from '@shared/domain/tools';
import { tryLoadDocumentData } from '@shared/tools/words/document-loader';
import { createEmptyDocument, DocumentV2 } from '@shared/format/words';
import {
  isLegacyExtensionMessage,
  isLoadDocumentMessage,
  isProtocolMismatchMessage,
  LoadDocumentMessage,
  VSCODE_PROTOCOL_VERSION,
} from '@shared/tools/words/vscode/protocol';
import { openDocument, showWhole } from '@/words/stores';
import { vscodeTool } from '@utils/system';
import pkg from '@root/package.json';
import { postToExtension, setLoadedRevision } from '@features/tools/words/vscode/channel';
import { closeRequests, handleExtensionResponse } from '@features/tools/words/vscode/requests';
import { letSaveKeyThrough } from './save-key';

export type VscodeHostState =
  /** Before the first `loadDocument` */
  | { status: 'waiting' }
  /**
   * The editor's tool can show: Words once the last `loadDocument` was applied, BitsMixer from the
   * start, as it talks to the extension itself, with messages of its own, and nothing of Words'
   * protocol is sent (docs/en/architecture/bitsmixer/VSCODE.md)
   */
  | { status: 'ready'; tool: Tool }
  /** A protocol mismatch, or a `loadDocument` whose text can't be read */
  | { status: 'error'; message: string };

export const useVscodeHostStore = create<VscodeHostState>()(() => ({ status: 'waiting' }));

/**
 * Apply a `loadDocument`: read the text with the document codec (as Open does; an empty text is
 * a new document), and replace the document. The view state of sheets still in the document is
 * kept, nothing is marked unsaved, and nothing is sent back (`openDocument` runs as a load, which
 * also drops a pending edit: the text changed underneath it). Text that can't be read leaves the
 * document as it was and shows the error; the app's writes stay based on the older revision, so
 * the extension drops them.
 */
export function applyLoadDocument(message: LoadDocumentMessage): void {
  let document: DocumentV2;

  if (message.text.trim() === '') {
    document = createEmptyDocument();
  } else {
    const loaded = tryLoadDocumentData({ showErrorSnack: false, data: message.text });

    if (!loaded.success) {
      useVscodeHostStore.setState(
        {
          status: 'error',
          message: i18n.t('messages.vscode.unreadableDocument', {
            error: loaded.error,
            tool: pkg.displayName,
          }),
        },
        true
      );
      return;
    }

    document = loaded.data;
  }

  openDocument(document, { name: message.fileName }, { keepViewState: true, unsaved: false });
  if (message.example) showWhole(document);
  setLoadedRevision(message.revision);
  useVscodeHostStore.setState({ status: 'ready', tool: 'words' }, true);
}

function showProtocolMismatch(extensionProtocol: number): void {
  const message = i18n.t('messages.vscode.protocolMismatch', {
    tool: pkg.displayName,
    app: VSCODE_PROTOCOL_VERSION,
    extension: extensionProtocol,
  });
  // Nothing is loaded from now on, so nothing can be sent, and no request will be answered
  setLoadedRevision(null);
  closeRequests(message);
  useVscodeHostStore.setState({ status: 'error', message }, true);
}

/** Set once the extension reported a protocol mismatch: nothing it sends is applied after that */
let mismatch = false;

/** Handle a message from the extension; anything that isn't one of its messages is ignored */
export function handleExtensionMessage(data: unknown): void {
  if (mismatch) return;

  if (handleExtensionResponse(data)) return;

  if (isLoadDocumentMessage(data)) {
    applyLoadDocument(data);
  } else if (isProtocolMismatchMessage(data)) {
    mismatch = true;
    showProtocolMismatch(data.protocol);
  } else if (isLegacyExtensionMessage(data)) {
    // An extension from before the protocol (1.x)
    mismatch = true;
    showProtocolMismatch(0);
  }
}

let started = false;

/** How each tool's editor starts */
const STARTS: Record<Tool, () => void> = {
  words: () => {
    window.addEventListener('message', event => handleExtensionMessage(event.data));
    postToExtension({ type: 'ready', protocol: VSCODE_PROTOCOL_VERSION, role: 'editor' });
  },
  // BitsMixer's page says its own `ready` when it starts (features/document/vscode-host.ts)
  bitsmixer: () => useVscodeHostStore.setState({ status: 'ready', tool: 'bitsmixer' }, true),
};

/** Start the editor's tool with the extension. Only in VS Code; once. */
export function startVscodeHost(): void {
  if (!vscodeTool || started) return;
  started = true;
  letSaveKeyThrough();
  STARTS[vscodeTool]();
}
