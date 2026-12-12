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
    this.ids.splice(this.index + 1);
    this.ids.push(step);
    this.length = this.ids.length;
    this.index = this.length - 1;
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
    this.ids.splice(this.index + 1);
    this.length = this.ids.length;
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
  fallbackIssued?: number;
  id: number;
  /** A Save As moves VS Code's save point whatever else is running */
  always: boolean;
}

interface SaveResult {
  first: number;
  last: number;
  outsideCover: boolean;
  signalled: boolean;
  wasLatest: boolean;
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

export function readHistoryReply({ outcome, dirty }: Record<string, unknown>): HistoryReply {
  // The channel's ok flag describes delivery. Only the outcome says the page took the request.
  return {
    ok: outcome === 'applied' || outcome === 'skipped' || outcome === 'superseded',
    dirty: dirty !== false,
  };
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
  private readonly finishing = new Map<SaveToken, SaveResult>();
  private latest = 0;
  private started = 0;
  private possibleSavePoints?: { first: number; last: number };
  /** Whether the page's document differs from its file, as the page last said */
  private pageDirty = false;
  private keepAfterRevert = false;
  private lastReportedStep = 0;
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
    this.observeSavePositions();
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
    this.pageDirty = reply.dirty;
    this.reconcile();
  }

  /**
   * A save was asked of the document. VS Code cancels the save running when another starts and
   * ignores the first one's result, so only the latest save moves the save point.
   */
  startSave(saveAs = false): SaveToken {
    // A Save As neither replaces nor cancels the save running, so it doesn't become the latest
    const id = ++this.started;
    if (!saveAs) this.latest = id;
    return { id, always: saveAs };
  }

  /** The page took the content a save writes, and stood where `cover` says */
  beginSave(save: SaveToken, cover?: SaveCover): void {
    save.cover = cover;
    if (!cover) save.fallbackIssued = this.lastReportedStep;
  }

  /**
   * The provider is returning the result. VS Code can move before it takes the result, so every
   * position observed until it acknowledges the round trip is a possible save point.
   */
  finishSave(save: SaveToken): void {
    const { index } = this.model.position;
    this.finishing.set(save, {
      first: index,
      last: index,
      outsideCover: !this.covers(save),
      signalled: false,
      wasLatest: save.id === this.latest,
    });
  }

  /** After the workbench has had a chance to take the result, reassert any modified mark it cleared. */
  endSave(save: SaveToken, ok: boolean): void {
    const result = this.finishing.get(save);
    this.finishing.delete(save);
    if (!ok) return;
    const { savePoint } = this.model.position;
    if (save.always || save.id === this.latest) {
      this.model.saved();
      this.possibleSavePoints =
        result && result.first !== result.last
          ? { first: result.first, last: result.last }
          : undefined;
      if (result?.signalled) this.model.signal();
    } else if (result?.wasLatest) {
      // Another save started while this result was crossing to VS Code. Either point may be live.
      this.possibleSavePoints = {
        first: Math.min(this.possibleSavePoints?.first ?? savePoint, result.first),
        last: Math.max(this.possibleSavePoints?.last ?? savePoint, result.last),
      };
    }
    // With the lists apart only the page's step numbers describe what its file contains.
    this.pageDirty = this.apart
      ? this.lastReportedStep > (save.cover?.issued ?? save.fallbackIssued ?? 0)
      : (result?.outsideCover ?? false) || !this.covers(save);
    this.reconcile();
  }

  private covers({ cover }: SaveToken): boolean {
    if (!cover) return true;
    const at = this.model.standingOn;
    return at >= cover.standing && at < (cover.next ?? cover.issued + 1);
  }

  private observeSavePositions(): void {
    const { index } = this.model.position;
    for (const [save, result] of this.finishing) {
      result.first = Math.min(result.first, index);
      result.last = Math.max(result.last, index);
      result.outsideCover ||= !this.covers(save);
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
    const points = this.possibleSavePoints;
    this.possibleSavePoints = undefined;
    const uncertain = points && points.first !== points.last;
    if (uncertain || (standing !== undefined && this.model.standingOn !== standing)) {
      this.sink.log(
        uncertain
          ? 'VS Code may have reverted to a different step'
          : `the revert left the page on step ${standing} and VS Code on ${this.model.standingOn}`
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
    this.lastReportedStep = step;
    this.model.push(step);
    this.observeSavePositions();
    this.pageDirty = dirty;
    this.sink.edit(step, label);
    this.reconcile();
  }

  private keep(): void {
    this.model.signal();
    for (const result of this.finishing.values()) result.signalled = true;
    this.sink.keepModified();
  }

  /** VS Code must never show clean while the page's document differs from its file */
  private reconcile(): void {
    const { index } = this.model.position;
    const points = this.possibleSavePoints;
    const mayBeClean = points && index >= points.first && index <= points.last;
    if (this.pageDirty && (this.apart || !this.model.modified || mayBeClean)) this.keep();
  }
}

/**
 * Tracks the content the page describes with `began`, and the positions VS Code can save at
 * between the returned result and a round trip started on the next turn.
 */
export function trackedSave<T>(
  tracker: EditTracker | null,
  saveAs: boolean,
  acknowledge: () => PromiseLike<unknown>,
  run: (began: (cover?: SaveCover) => void) => Promise<T>,
  later: (fn: () => void) => void = fn => void setTimeout(fn, 0)
): Promise<T> {
  const save = tracker?.startSave(saveAs);
  return run(cover => {
    if (save) tracker?.beginSave(save, cover);
  }).then(value => {
    if (tracker && save) {
      tracker.finishSave(save);
      later(() => {
        const end = () => tracker.endSave(save, true);
        void acknowledge().then(end, end);
      });
    }
    return value;
  });
}
