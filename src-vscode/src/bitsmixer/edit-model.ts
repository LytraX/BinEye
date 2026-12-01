/**
 * What VS Code keeps for a custom editor's document, mirrored, so the extension knows when VS Code
 * shows the document modified (VSCODE.md, "Document history").
 *
 * VS Code's custom editor model holds the edits the extension reported, the index it is at and a
 * save point. Reading its source (the workbench's custom editor model):
 * - a reported edit drops the edits after the index and becomes the index;
 * - undo and redo move the index before the extension's callback runs;
 * - a save sets the save point to the index when the save resolves;
 * - a revert sets the index to the save point and drops the edits after it;
 * - it shows the document modified when a content change was signalled, else, once any edit was
 *   reported, when the index differs from the save point, else when it came from a backup.
 * So the document shows clean whenever the index equals the save point, whatever the content:
 * an undo past the oldest edit the page still has, or a new edit that lands on the save point's
 * index after an undo, would hide a change. The tracker finds those and signals a content change,
 * which keeps the document modified until the next save or revert.
 */

/** VS Code's own bookkeeping, as far as the modified mark goes */
export class EditModel {
  private index = -1;
  private length = 0;
  private savePoint = -1;
  private signalled = false;

  constructor(private fromBackup = false) {}

  push(): void {
    this.index += 1;
    this.length = this.index + 1;
  }

  undo(): void {
    if (this.index >= 0) this.index -= 1;
  }

  redo(): void {
    if (this.index < this.length - 1) this.index += 1;
  }

  saved(): void {
    this.savePoint = this.index;
    this.signalled = false;
    this.fromBackup = false;
  }

  reverted(): void {
    this.index = this.savePoint;
    this.length = this.index + 1;
    this.signalled = false;
    this.fromBackup = false;
  }

  signal(): void {
    this.signalled = true;
  }

  get modified(): boolean {
    if (this.signalled) return true;
    return this.length > 0 ? this.savePoint !== this.index : this.fromBackup;
  }

  get position(): { index: number; length: number; savePoint: number } {
    return { index: this.index, length: this.length, savePoint: this.savePoint };
  }
}

/** A save the tracker was told of */
export interface SaveToken {
  id: number;
  holding: boolean;
  /** A Save As moves VS Code's save point whatever else is running */
  always: boolean;
}

/** What the tracker does to VS Code */
export interface EditSink {
  /** Reports an edit; VS Code calls back for its undo and redo with the step */
  edit(step: number, label: string): void;
  /** Signals a content change: the document stays modified until a save or a revert */
  keepModified(): void;
  log(message: string): void;
}

/** What the page answers to a request for a step of its history */
export interface HistoryReply {
  ok: boolean;
  dirty: boolean;
}

interface Reported {
  step: number;
  label: string;
  dirty: boolean;
}

/**
 * One document's steps as VS Code holds them, and whether the page's document differs from its
 * file. A step made while a save runs is reported after the save resolves, so VS Code's save point
 * doesn't cover it.
 */
export class EditTracker {
  readonly model: EditModel;
  /** Saves that began and have not ended; the latest one is the one VS Code keeps */
  private open = 0;
  private latest = 0;
  private started = 0;
  /** The saves that took the page's content and wait for the file */
  private holding = 0;
  /** A step was undone or redone while a save ran: the page no longer holds what it saves */
  private moved = false;
  private queue: Reported[] = [];
  /** Whether the page's document differs from its file, as the page last said */
  private pageDirty = false;

  constructor(
    private readonly sink: EditSink,
    fromBackup = false
  ) {
    this.model = new EditModel(fromBackup);
    this.pageDirty = fromBackup;
  }

  /** The page made a step (or opened one: typing) */
  edit(step: number, label: string, dirty: boolean): void {
    const reported = { step, label, dirty };
    if (this.holding > 0) this.queue.push(reported);
    else this.report(reported);
  }

  /** The page's document differs from its file in a way no step undoes */
  unsaved(): void {
    this.pageDirty = true;
    this.keep();
  }

  /** VS Code ran the callback of a step's undo or redo; `ask` puts the request to the page */
  async move(
    direction: 'undo' | 'redo',
    step: number,
    ask: () => Promise<HistoryReply>
  ): Promise<void> {
    if (direction === 'undo') this.model.undo();
    else this.model.redo();
    if (this.open > 0) this.moved = true;
    let reply: HistoryReply | undefined;
    try {
      reply = await ask();
    } catch (error) {
      this.sink.log(`the page failed to ${direction} step ${step}: ${String(error)}`);
    }
    if (!reply || !reply.ok) {
      this.sink.log(`the page did not ${direction} step ${step}; the document stays modified`);
      this.pageDirty = true;
      this.keep();
      return;
    }
    this.pageDirty = reply.dirty;
    this.reconcile();
  }

  /**
   * A save was asked of the document. VS Code cancels the save running when another starts and
   * ignores the first one's result, so only the latest save moves the save point.
   */
  startSave(saveAs = false): SaveToken {
    this.open += 1;
    this.latest = ++this.started;
    return { id: this.latest, holding: false, always: saveAs };
  }

  /** The page took the content a save writes; steps after this one wait for the save */
  beginSave(save: SaveToken): void {
    save.holding = true;
    this.holding += 1;
  }

  /** The save resolved (or failed); the steps made meanwhile are reported now */
  endSave(save: SaveToken, ok: boolean): void {
    if (save.holding) this.holding -= 1;
    this.open -= 1;
    if (ok && (save.always || save.id === this.latest)) {
      this.model.saved();
      this.pageDirty = this.moved;
      this.reconcile();
    }
    if (this.open === 0) this.moved = false;
    if (this.holding > 0) return;
    const waiting = this.queue;
    this.queue = [];
    for (const reported of waiting) this.report(reported);
  }

  /** The page loaded the file again, keeping the steps up to the save point */
  reverted(): void {
    this.model.reverted();
    this.queue = [];
    this.pageDirty = false;
  }

  private report({ step, label, dirty }: Reported): void {
    this.model.push();
    this.pageDirty = dirty;
    this.sink.edit(step, label);
    this.reconcile();
  }

  private keep(): void {
    this.model.signal();
    this.sink.keepModified();
  }

  /** VS Code must never show clean while the page's document differs from its file */
  private reconcile(): void {
    if (this.pageDirty && !this.model.modified) this.keep();
  }
}
