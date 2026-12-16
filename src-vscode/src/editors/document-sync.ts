/**
 * Keeps every BinEye editor of one text document in step with it (docs/en/architecture/HOST.md#vs-code).
 * No `vscode` import: the provider passes the text and does the edits, so this is tested alone.
 *
 * For each editor (webview) the sync remembers the text it shows (`shown`) and the revision of
 * the last `loadDocument` it was sent.
 * - **Echo suppression by content:** when the text document changes, every ready editor whose
 *   `shown` isn't the new text gets `loadDocument`. The editor whose write caused the change
 *   already shows that text, so it is skipped; all the others (a split, undo, redo, revert, a
 *   text editor, a change on disk) are sent the text.
 * - **Writes based on an older text are dropped:** a `documentChanged` is written only when its
 *   `revision` is the last load sent to that editor and the document still has the text that
 *   editor was shown. Otherwise the text changed underneath (an edit elsewhere during a gesture in
 *   the app, which sends its document when the gesture ends): the newer text wins, the app's write
 *   is dropped, and the editor gets (or already has on its way) a `loadDocument` with the current
 *   text.
 * - Writes are applied one at a time, so a second editor's write is checked against the text the
 *   first one wrote.
 * Texts are compared with `\r\n` read as `\n` (VS Code writes the document's line endings).
 */
import {
  DocumentChangedMessage,
  ExtensionToWebviewMessage,
  ReadyMessage,
  readyProtocol,
  VSCODE_PROTOCOL_VERSION,
} from '@shared/tools/words/vscode/protocol';

export type PostMessage = (message: ExtensionToWebviewMessage) => void;

interface EditorState {
  post: PostMessage;
  /** `ready` received with the extension's protocol */
  ready: boolean;
  /** The revision of the last `loadDocument` sent to it (0: none yet) */
  revision: number;
  /** The text it shows, with normalized line endings (null: nothing loaded yet) */
  shown: string | null;
}

/** The text with `\r\n` line endings read as `\n` */
export function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

export class DocumentSync {
  private readonly editors = new Map<string, EditorState>();
  private lastRevision = 0;
  private writes: Promise<void> = Promise.resolve();

  constructor(
    private readonly fileName: string,
    private readonly isUntitled: boolean,
    /** It opens as an example: said with the first load, as the view is the user's after it */
    private example = false
  ) {}

  addEditor(id: string, post: PostMessage): void {
    this.editors.set(id, { post, ready: false, revision: 0, shown: null });
  }

  removeEditor(id: string): void {
    this.editors.delete(id);
  }

  /** The editor said `ready` with the extension's protocol */
  isReady(id: string): boolean {
    return this.editors.get(id)?.ready ?? false;
  }

  get editorCount(): number {
    return this.editors.size;
  }

  /**
   * An editor's `ready`. With the extension's protocol it is sent the document; otherwise it gets
   * `protocolMismatch`, is ignored from then on, and the result is false (the caller shows the
   * error in VS Code).
   */
  ready(id: string, message: ReadyMessage, text: string): boolean {
    const editor = this.editors.get(id);
    if (!editor) return false;

    if (readyProtocol(message) !== VSCODE_PROTOCOL_VERSION) {
      editor.ready = false;
      editor.post({ type: 'protocolMismatch', protocol: VSCODE_PROTOCOL_VERSION });
      return false;
    }

    editor.ready = true;
    this.load(editor, text);
    return true;
  }

  /** The text document changed (any source): editors that don't show the new text get it */
  textChanged(text: string): void {
    const normalized = normalizeEol(text);

    for (const editor of this.editors.values()) {
      if (editor.ready && editor.shown !== normalized) {
        this.load(editor, text);
      }
    }
  }

  /**
   * An editor's `documentChanged`. `currentText` reads the text document; `write` replaces its
   * text and resolves to whether the edit was applied (VS Code's change event for it arrives
   * before that). Writes run one after the other; the returned promise settles when this one is
   * done.
   */
  documentChanged(
    id: string,
    message: DocumentChangedMessage,
    currentText: () => string,
    write: (text: string) => PromiseLike<boolean>
  ): Promise<void> {
    const run = async () => {
      const editor = this.editors.get(id);
      if (!editor?.ready) return;

      // A load sent after the one the app edited is on its way: the app will show it
      if (message.revision !== editor.revision) return;

      const current = currentText();
      const normalized = normalizeEol(current);

      // The text changed and the editor wasn't sent it (not expected: change events come first)
      if (editor.shown !== normalized) {
        this.load(editor, current);
        return;
      }

      const text = normalizeEol(message.text);
      if (text === normalized) return;

      editor.shown = text;
      if (!(await write(message.text))) {
        // Not applied (the document is read-only or closed): show the editor what is there
        this.load(editor, currentText());
      }
    };

    this.writes = this.writes.then(run, run);
    return this.writes;
  }

  private load(editor: EditorState, text: string): void {
    editor.revision = ++this.lastRevision;
    editor.shown = normalizeEol(text);
    editor.post({
      type: 'loadDocument',
      text,
      fileName: this.fileName,
      isUntitled: this.isUntitled,
      revision: editor.revision,
      ...(this.example && { example: true }),
    });
    this.example = false;
  }
}

/** The last segment of a URI path (`/c:/docs/Example.words.bineye` → `Example.words.bineye`) */
export function fileNameOfPath(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}
