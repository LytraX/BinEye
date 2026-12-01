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
  /** The step numbers of the edits reported, in VS Code's order */
  private ids: number[] = [];

  constructor(private fromBackup = false) {}

  push(step = 0): void {
    this.index += 1;
    this.length = this.index + 1;
    this.ids.length = this.index;
    this.ids.push(step);
  }

  /** The step number of the edit VS Code stands on; 0 before the first */
  get standingOn(): number {
    return this.index < 0 ? 0 : this.ids[this.index];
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
    this.ids.length = this.length;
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

/**
 * Where the page stood when it took the content a save writes: the step it stood on, and the next
 * one it could redo (none: null). VS Code's place in its list when the save resolves must be
 * between the two, or the save point names a state the file doesn't hold.
 */
export interface SaveCover {
  standing: number;
  next: number | null;
  /** The last step number made when the content was taken: later ones are not in the file */
  issued: number;
}

/** A save the tracker was told of */
export interface SaveToken {
  cover?: SaveCover;
  reports?: number;
  id: number;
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
 * file. Every step is reported when it is made, so the two lists are the same; a step made while a
 * save runs is not in the file, and VS Code's save point (its place when the save resolves) names
 * it, so the tracker keeps the document modified then.
 */
export class EditTracker {
  readonly model: EditModel;
  /** Saves that began and have not ended; the latest one is the one VS Code keeps */
  private open = 0;
  private latest = 0;
  private started = 0;
  /** Whether the page's document differs from its file, as the page last said */
  private pageDirty = false;
  private keepAfterRevert = false;
  /** Changes of the page so far, steps and undos; a save that ends after more does not hold them */
  private reports = 0;
  /** The page and VS Code no longer share their lists: nothing VS Code does is passed on */
  private apart = false;
  private reverting = false;

  constructor(
    private readonly sink: EditSink,
    fromBackup = false
  ) {
    this.model = new EditModel(fromBackup);
    this.pageDirty = fromBackup;
  }

  /** The page made a step (or opened one: typing) */
  edit(step: number, label: string, dirty: boolean): void {
    this.report({ step, label, dirty });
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
    if (this.reverting) return;
    if (this.apart) {
      this.sink.log(`the lists are apart; the page was not asked to ${direction} step ${step}`);
      this.keep();
      return;
    }
    let reply: HistoryReply | undefined;
    try {
      reply = await ask();
    } catch (error) {
      this.sink.log(`the page failed to ${direction} step ${step}: ${String(error)}`);
    }
    if (!reply || !reply.ok) {
      this.sink.log(`the page did not ${direction} step ${step}; the document stays modified`);
      this.apart = true;
      this.pageDirty = true;
      this.keep();
      return;
    }
    // The page changed too, as a step does
    this.reports += 1;
    this.pageDirty = reply.dirty;
    this.reconcile();
  }

  /**
   * A save was asked of the document. VS Code cancels the save running when another starts and
   * ignores the first one's result, so only the latest save moves the save point.
   */
  startSave(saveAs = false): SaveToken {
    this.open += 1;
    // A Save As neither replaces nor cancels the save running, so it doesn't become the latest
    const id = ++this.started;
    if (!saveAs) this.latest = id;
    return { id, always: saveAs };
  }

  /** The page took the content a save writes, and stood where `cover` says */
  beginSave(save: SaveToken, cover?: SaveCover): void {
    save.cover = cover;
    save.reports = this.reports;
  }

  /**
   * The save resolved (or failed). VS Code's place in its list when a save it keeps resolves is
   * its save point: it names what the file holds only if VS Code stands where the page did, and
   * otherwise (a step made or undone while the save ran) the document stays modified.
   */
  endSave(save: SaveToken, ok: boolean): void {
    this.open -= 1;
    if (ok && (save.always || save.id === this.latest)) {
      const at = this.model.standingOn;
      const cover = save.cover;
      const limit = cover ? (cover.next ?? cover.issued + 1) : Infinity;
      const where = !cover || (at >= cover.standing && at < limit);
      this.model.saved();
      // With the lists apart, VS Code's place means nothing to the page: what counts is whether
      // the page made a step after it took the content
      this.pageDirty = this.apart ? this.reports !== save.reports : !where;
      this.reconcile();
    }
  }

  /**
   * The page loaded the file again, keeping the steps up to the save point, and stands on step
   * `standing`. VS Code stands on the step its save point named: when that is a step made while
   * the save ran, which the file does not hold, the lists differ and the document stays modified.
   */
  reverted(standing?: number): void {
    this.model.reverted();
    this.pageDirty = false;
    if (standing !== undefined && this.model.standingOn !== standing) {
      this.sink.log(
        `the revert left the page on step ${standing} and VS Code on ${this.model.standingOn}`
      );
      this.apart = true;
      this.pageDirty = true;
      this.keepAfterRevert = true;
    }
  }

  /**
   * VS Code started a revert: it sets its place in its list to the save point when the revert ends,
   * so a step it undoes or redoes meanwhile is not one to ask the page for
   */
  beginRevert(): void {
    this.reverting = true;
  }

  /** After VS Code finished its revert, which clears what was signalled during it */
  endRevert(): void {
    this.reverting = false;
    if (!this.keepAfterRevert) return;
    this.keepAfterRevert = false;
    this.keep();
  }

  private report({ step, label, dirty }: Reported): void {
    this.reports += 1;
    this.model.push(step);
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
    // With the lists apart the mirror cannot be trusted to say what VS Code shows: say it again
    if (this.pageDirty && (this.apart || !this.model.modified)) this.keep();
  }
}

/**
 * Runs a save the way VS Code counts it: asked now, the page's content taken when `began` is
 * called, ended after VS Code has handled the save's result (`later`), so the steps made while
 * the save ran are reported after VS Code moved its save point.
 */
export function trackedSave<T>(
  tracker: EditTracker | null,
  saveAs: boolean,
  run: (began: (cover?: SaveCover) => void) => Promise<T>,
  later: (fn: () => void) => void = fn => void setTimeout(fn, 0)
): Promise<T> {
  const save = tracker?.startSave(saveAs);
  const finish = (ok: boolean): void => {
    later(() => {
      if (save) tracker?.endSave(save, ok);
    });
  };
  return run(cover => {
    if (save) tracker?.beginSave(save, cover);
  }).then(
    value => {
      finish(true);
      return value;
    },
    error => {
      finish(false);
      throw error;
    }
  );
}
