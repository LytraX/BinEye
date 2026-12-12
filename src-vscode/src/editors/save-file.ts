/**
 * Export saving for the BinEye editors (docs/en/architecture/HOST.md#requests): the webview's
 * `pickSaveFile` and `writeSaveFile` requests. No `vscode` import: the dialog and the write are a
 * `SaveFileHost` (`save-file-host.ts`), so the rules are tested alone.
 *
 * **The extension writes only what the user picked.** A picked file is kept here and the webview
 * gets a token for it, never a path. A token is valid for the editor it was given to, once: a
 * write with a token that is unknown, already used or another editor's is refused
 * (`invalid-arguments`) and writes nothing. An editor's tokens are dropped when it closes.
 */
import {
  ExtensionResponseMessage,
  isPickSaveFileMessage,
  isWriteSaveFileMessage,
  malformedRequestId,
  PickSaveFileMessage,
  PickSaveFileResultMessage,
  WriteSaveFileMessage,
  WriteSaveFileResultMessage,
} from '@shared/tools/words/vscode/protocol';

/** What showing the dialog and writing a file is, for one editor; `T` is a file (a `vscode.Uri`) */
export interface SaveFileHost<T> {
  /** The save dialog: the chosen file, or undefined when it was cancelled */
  showSaveDialog(
    suggestedName: string,
    filter: PickSaveFileMessage['filter']
  ): PromiseLike<T | undefined>;
  /** Write `bytes` to `file`, replacing it; rejects when it can't */
  writeFile(file: T, bytes: Uint8Array): PromiseLike<void>;
  /** The file's name, for the webview */
  nameOf(file: T): string;
}

export type LogError = (message: string, error: unknown) => void;

export class SaveFileRequests<T> {
  /** The picked files not written yet, by token */
  private readonly picked = new Map<string, { editorId: string; file: T }>();

  constructor(
    private readonly newToken: () => string = () => crypto.randomUUID(),
    private readonly logError: LogError = () => undefined
  ) {}

  /**
   * Answer a request of `editorId`'s webview, or null when `message` isn't a request (the caller
   * handles it). A request that can't be read is answered as failed (`invalid-arguments`).
   */
  async handle(
    editorId: string,
    message: unknown,
    host: SaveFileHost<T>
  ): Promise<ExtensionResponseMessage | null> {
    if (isPickSaveFileMessage(message)) return this.pick(editorId, message, host);
    if (isWriteSaveFileMessage(message)) return this.write(editorId, message, host);

    const requestId = malformedRequestId(message);
    if (requestId === null) return null;
    return (message as { type: string }).type === 'pickSaveFile'
      ? { type: 'pickSaveFileResult', requestId, status: 'failed', error: 'invalid-arguments' }
      : { type: 'writeSaveFileResult', requestId, success: false, error: 'invalid-arguments' };
  }

  async pick(
    editorId: string,
    message: PickSaveFileMessage,
    host: SaveFileHost<T>
  ): Promise<PickSaveFileResultMessage> {
    const { requestId } = message;
    let file: T | undefined;
    try {
      file = await host.showSaveDialog(message.suggestedName, message.filter);
    } catch (error) {
      this.logError('The save dialog failed:', error);
      return {
        type: 'pickSaveFileResult',
        requestId,
        status: 'failed',
        error: 'file-write-failed',
      };
    }
    if (file === undefined) {
      return { type: 'pickSaveFileResult', requestId, status: 'cancelled' };
    }

    const token = this.newToken();
    this.picked.set(token, { editorId, file });
    return {
      type: 'pickSaveFileResult',
      requestId,
      status: 'picked',
      token,
      name: host.nameOf(file),
    };
  }

  async write(
    editorId: string,
    message: WriteSaveFileMessage,
    host: SaveFileHost<T>
  ): Promise<WriteSaveFileResultMessage> {
    const { requestId } = message;
    const entry = this.picked.get(message.token);
    if (entry?.editorId !== editorId) {
      return { type: 'writeSaveFileResult', requestId, success: false, error: 'invalid-arguments' };
    }

    // Single use, whatever the write's outcome
    this.picked.delete(message.token);
    try {
      await host.writeFile(entry.file, message.bytes);
    } catch (error) {
      this.logError('Writing the file failed:', error);
      return { type: 'writeSaveFileResult', requestId, success: false, error: 'file-write-failed' };
    }
    return { type: 'writeSaveFileResult', requestId, success: true };
  }

  /** The editor closed: its tokens are dropped */
  dropEditor(editorId: string): void {
    for (const [token, entry] of this.picked) {
      if (entry.editorId === editorId) this.picked.delete(token);
    }
  }

  /** How many picked files wait for their write */
  get pendingCount(): number {
    return this.picked.size;
  }
}
