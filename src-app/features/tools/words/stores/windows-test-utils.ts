/** BinEye windows over one storage file, for tests: each start loads the app's modules anew */
import { createEmptyDocument } from '@shared/format/words';

export type WordsWindow = Awaited<ReturnType<Windows['start']>>;

export class Windows {
  file: Record<string, string> = {};
  running: string[] = [];
  private stamp = 1;
  private sheets = 0;

  /** A window's start over the storage file as it is now; `fresh`: one an agent's server started */
  async start(id: string, fresh = false) {
    jest.resetModules();
    const bineye: Window['bineye'] = {
      backend: { implementation: 'cpp', msPackageName: null, installKind: null },
      args: { error: null, filePath: null, ...(fresh ? { fresh: id } : {}) },
      storage: { ...this.file },
      otherWindows: () => this.running.filter(one => one !== id),
      readStorage: () => ({
        status: 'changed',
        storage: { ...this.file },
        stamp: String(this.stamp),
      }),
    };
    const writeStorage = (json: string, since?: string) => {
      if (since !== undefined && since !== String(this.stamp))
        return Promise.resolve({ success: false, error: 'file-changed' });
      this.file = JSON.parse(json) as Record<string, string>;
      return Promise.resolve({ success: true, data: String(++this.stamp) });
    };
    const isThis = () => Object.assign(window, { bineye, writeStorage });
    isThis();
    const words = await import('@/words/stores');
    const { sessionPlace } = await import('@utils/store/session-place');
    this.running.push(id);
    // What the start took in is written before anybody does something
    await words.flushSession();
    const { useDocumentStore, useViewStateStore } = words;
    /** Something the user does in this window, and its session written after it */
    const does = async (what: () => void, isWritten = true) => {
      isThis();
      what();
      if (isWritten) await words.flushSession();
    };
    const gone = () => (this.running = this.running.filter(one => one !== id));
    return {
      id,
      fresh,
      open: (name: string, unsaved: boolean) =>
        does(() => words.openDocument(createEmptyDocument(), { name }, { unsaved })),
      /** A start with a file, beside other windows: nothing is asked */
      openHanded: (name: string) =>
        does(() => {
          words.disownSession();
          words.openDocument(createEmptyDocument(), { name }, { unsaved: false });
        }),
      edit: (isWritten = true) =>
        does(() => {
          words.addSheet('number');
          words.renameSheet(
            useDocumentStore.getState().sheetOrder.at(-1) ?? '',
            `s${++this.sheets}`
          );
        }, isWritten),
      /** Another sheet is shown: not a change of the document */
      look: () =>
        does(() => {
          const { sheetOrder } = useDocumentStore.getState();
          const at = sheetOrder.indexOf(useViewStateStore.getState().activeSheetId ?? '');
          if (sheetOrder.length) words.setActiveSheet(sheetOrder[(at + 1) % sheetOrder.length]);
        }),
      save: () =>
        does(() => {
          const name = useViewStateStore.getState().file?.name ?? `saved${++this.sheets}`;
          words.markSaved({ name, path: `C:/${name}` }, words.historySnapshot());
        }),
      shown: () => useViewStateStore.getState().file?.name ?? null,
      path: () => useViewStateStore.getState().file?.path ?? null,
      /** The document as the names of the sheets that `edit` added say it */
      content: () => {
        const { sheetOrder, sheets } = useDocumentStore.getState();
        const name = useViewStateStore.getState().file?.name ?? 'none';
        const added = sheetOrder.map(sheet => sheets[sheet].displayName);
        return [name, ...added.filter(one => /^s\d/.test(one))].join(' ');
      },
      unsaved: () => useViewStateStore.getState().isUnsaved,
      async close() {
        isThis();
        await bineye.beforeClose?.();
        // An agent's window whose question had no answer to wait for
        if (fresh) {
          sessionPlace('words')?.share();
          sessionPlace('words')?.forget();
          await words.flushSession();
        }
        gone();
      },
      kill: gone,
    };
  }
}

export function endWindows(): void {
  delete (window as Partial<Window>).bineye;
  delete window.writeStorage;
}
