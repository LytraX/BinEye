import { EditTracker, readHistoryReply, type EditSink, type HistoryReply } from './edit-model';

function setup(fromBackup = false) {
  const log: string[] = [];
  const edits: number[] = [];
  let kept = 0;
  const sink: EditSink = {
    edit: step => edits.push(step),
    keepModified: () => kept++,
    log: message => log.push(message),
  };
  const tracker = new EditTracker(sink, fromBackup);
  const ok =
    (dirty: boolean): (() => Promise<HistoryReply>) =>
    () =>
      Promise.resolve({ ok: true, dirty });
  return { tracker, edits, log, kept: () => kept, ok };
}

describe('the mirror of VS Code’s edit list', () => {
  it('shows modified after an edit and clean again at the save point', async () => {
    const { tracker, ok } = setup();
    tracker.edit(1, 'a', true);
    expect(tracker.model.modified).toBe(true);
    await tracker.move('undo', 1, ok(false));
    expect(tracker.model.modified).toBe(false);
    await tracker.move('redo', 1, ok(true));
    expect(tracker.model.modified).toBe(true);
  });

  it('reports a step made during a save at once and keeps the document modified after it', () => {
    const { tracker, edits, kept } = setup();
    tracker.edit(1, 'a', true);
    const first = tracker.startSave();
    tracker.beginSave(first, { standing: 1, next: null, issued: 1 });
    tracker.edit(2, 'during', true);
    expect(edits).toEqual([1, 2]);
    tracker.endSave(first, true);
    expect(tracker.model.modified).toBe(true);
    expect(kept()).toBe(1);
  });

  it('is clean after a save that covers the step VS Code stands on, skipped steps beside it', () => {
    const { tracker, kept } = setup();
    tracker.edit(1, 'a', true);
    tracker.edit(3, 'b', true);
    const save = tracker.startSave();
    tracker.beginSave(save, { standing: 1, next: 3, issued: 3 });
    tracker.endSave(save, true);
    // VS Code stands on step 3 while the page's next redo is 3: the page stood on step 1
    expect(kept()).toBe(1);
    const again = tracker.startSave();
    tracker.beginSave(again, { standing: 3, next: null, issued: 3 });
    tracker.endSave(again, true);
    expect(tracker.model.position.savePoint).toBe(1);
  });

  it('leaves the edits alone when a save fails', () => {
    const { tracker, edits } = setup();
    tracker.edit(1, 'a', true);
    const first = tracker.startSave();
    tracker.beginSave(first);
    tracker.edit(2, 'during', true);
    tracker.endSave(first, false);
    expect(edits).toEqual([1, 2]);
    expect(tracker.model.modified).toBe(true);
    expect(tracker.model.position.savePoint).toBe(-1);
  });

  it('keeps the document modified when a new edit lands on the save point', async () => {
    const { tracker, kept, ok } = setup();
    tracker.edit(1, 'a', true);
    tracker.edit(2, 'b', true);
    const first = tracker.startSave();
    tracker.beginSave(first);
    tracker.endSave(first, true);
    await tracker.move('undo', 2, ok(true));
    expect(tracker.model.modified).toBe(true);
    tracker.edit(3, 'c', true);
    expect(tracker.model.position).toMatchObject({ index: 1, savePoint: 1 });
    expect(kept()).toBe(1);
    await tracker.move('undo', 3, ok(true));
    await tracker.move('redo', 3, ok(true));
    expect(tracker.model.modified).toBe(true);
  });

  it('keeps the document modified when the page cannot follow a request', async () => {
    const { tracker, kept, log } = setup();
    tracker.edit(1, 'a', true);
    await tracker.move('undo', 1, () =>
      Promise.resolve(readHistoryReply({ ok: true, outcome: 'missing', dirty: true }))
    );
    expect(kept()).toBe(1);
    expect(tracker.model.modified).toBe(true);
    expect(log.join('\n')).toMatch(/did not undo step 1/);
  });

  it('keeps it modified when the request fails', async () => {
    const { tracker, kept } = setup();
    tracker.edit(1, 'a', true);
    await tracker.move('undo', 1, () => Promise.reject(new Error('gone')));
    expect(kept()).toBe(1);
  });

  it('goes back to the save point on a revert', () => {
    const { tracker } = setup();
    tracker.edit(1, 'a', true);
    const first = tracker.startSave();
    tracker.beginSave(first);
    tracker.endSave(first, true);
    tracker.edit(2, 'b', true);
    tracker.reverted();
    expect(tracker.model.position).toEqual({ index: 0, length: 1, savePoint: 0 });
    expect(tracker.model.modified).toBe(false);
  });

  it('stays modified from a backup whatever is undone, with the restore as a step', async () => {
    const { tracker, ok } = setup(true);
    expect(tracker.model.modified).toBe(true);
    tracker.edit(1, 'Restore unsaved changes', true);
    tracker.edit(2, 'b', true);
    await tracker.move('undo', 2, ok(true));
    expect(tracker.model.modified).toBe(true);
    await tracker.move('undo', 1, ok(false));
    expect(tracker.model.modified).toBe(false);
  });

  it('keeps a document modified when the page says it differs from a file nothing undoes', () => {
    const { tracker, kept } = setup(true);
    tracker.unsaved();
    expect(kept()).toBe(1);
    expect(tracker.model.modified).toBe(true);
    tracker.edit(1, 'a', true);
    const first = tracker.startSave();
    tracker.beginSave(first);
    tracker.endSave(first, true);
    expect(tracker.model.modified).toBe(false);
  });

  it('moves the save point only for the latest save, the one VS Code keeps', async () => {
    const { tracker, kept, ok } = setup();
    tracker.edit(1, 'a', true);
    tracker.edit(2, 'b', true);
    const one = tracker.startSave();
    tracker.beginSave(one);
    const two = tracker.startSave();
    tracker.endSave(one, true);
    expect(tracker.model.position.savePoint).toBe(-1);
    tracker.beginSave(two);
    tracker.endSave(two, false);
    expect(tracker.model.position.savePoint).toBe(-1);
    // undone to VS Code's old save point, the file holds the first save
    await tracker.move('undo', 2, ok(true));
    await tracker.move('undo', 1, ok(true));
    expect(tracker.model.position.index).toBe(-1);
    expect(kept()).toBe(1);
    expect(tracker.model.modified).toBe(true);
  });

  it('moves the save point for the latest save when the earlier one fails', () => {
    const { tracker } = setup();
    tracker.edit(1, 'a', true);
    const one = tracker.startSave();
    tracker.beginSave(one);
    const two = tracker.startSave();
    tracker.endSave(one, false);
    tracker.beginSave(two);
    tracker.endSave(two, true);
    expect(tracker.model.position.savePoint).toBe(0);
    expect(tracker.model.modified).toBe(false);
  });

  it('keeps the document modified when a step is undone while a save runs', async () => {
    const { tracker, kept, ok } = setup();
    tracker.edit(1, 'a', true);
    tracker.edit(2, 'b', true);
    const save = tracker.startSave();
    tracker.beginSave(save, { standing: 2, next: null, issued: 2 });
    await tracker.move('undo', 2, ok(true));
    tracker.endSave(save, true);
    expect(tracker.model.position).toMatchObject({ index: 0, savePoint: 0 });
    expect(kept()).toBe(1);
    expect(tracker.model.modified).toBe(true);
  });

  it('is clean after a save when nothing was undone meanwhile', () => {
    const { tracker, kept } = setup();
    tracker.edit(1, 'a', true);
    const save = tracker.startSave();
    tracker.beginSave(save);
    tracker.endSave(save, true);
    expect(tracker.model.modified).toBe(false);
    expect(kept()).toBe(0);
  });
});
