import '@i18n';
import {
  EditTracker,
  readHistoryReply,
  trackedSave,
  type SaveCover,
} from '../../../../../src-vscode/src/bitsmixer/edit-model';
import { VsHistory } from '@/bitsmixer/features/document/vs-history';
import { installHistoryGestureGuards } from '@/bitsmixer/features/document/history-controls';
import { useChainsStore } from './chains';
import {
  applyHistoryStep,
  finishHistoryTyping,
  flushHistory,
  HISTORY_BYTES,
  historyActionLabel,
  historyContentNow,
  historyDirty,
  historySnapshot,
  historyStanding,
  historyStepIds,
  historyTyping,
  historyTypingTarget,
  isHistoryStepOpen,
  loadKeepingSavedSteps,
  markHistorySaved,
  onHistoryChange,
  recordRestoreStep,
  resetHistory,
  sameHistoryContent,
  setHistoryByteLimit,
  type HistorySnapshot,
} from './history';
import { useSheetStore } from './sheet-store';
import { useSheetsStore } from './sheets-store';
import { useSourceStore } from './source-store';

/**
 * A model test of the two lists. The page's history (the real module, the sheet store and the
 * page's glue to VS Code) is driven with a model of the workbench's custom editor bookkeeping
 * and the extension's tracker, in seeded random orders. Each event checks their bookkeeping
 * and the modified mark against the file, allowing for requests still crossing between them.
 */

const SEQUENCES = Number(process.env.HISTORY_MODEL_SEQUENCES ?? 1200);
const FIRST = Number(process.env.HISTORY_MODEL_FIRST ?? 1);
const EVENTS = 45;
const viewport = { x: 0, y: 0, zoom: 1 };

class Rng {
  constructor(private state: number) {}
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  pick<T>(items: readonly T[]): T {
    return items[this.int(items.length)];
  }
  weighted<T>(items: readonly (readonly [T, number])[]): T {
    const total = items.reduce((sum, [, w]) => sum + w, 0);
    let at = this.next() * total;
    for (const [item, w] of items) {
      at -= w;
      if (at < 0) return item;
    }
    return items[0][0];
  }
}

interface WorkbenchEdit {
  step: number;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

interface Job {
  phase: 'info' | 'compact' | 'write';
  advance: () => void;
  done: (ok: boolean) => void;
}

interface SaveResult {
  extension?: () => void;
  workbench?: () => void;
  acknowledge?: () => void;
  workbenchSavedAt?: number;
  signalled: boolean;
  extensionFirst: boolean;
}

/** What the workbench's custom editor model and its undo service do (VS Code's own source) */
class Workbench {
  edits: WorkbenchEdit[] = [];
  index = -1;
  savePoint = -1;
  signalled = false;
  undoElements = 0;
  redoElements = 0;
  ongoing: { cancelled: boolean } | undefined;
  unforwardedMove = false;

  constructor(public fromBackup = false) {}

  isDirty(): boolean {
    if (this.signalled) return true;
    return this.edits.length > 0 ? this.savePoint !== this.index : this.fromBackup;
  }

  pushEdit(edit: WorkbenchEdit): void {
    this.edits.splice(this.index + 1);
    this.edits.push(edit);
    this.index = this.edits.length - 1;
    this.undoElements += 1;
    this.redoElements = 0;
  }

  async userUndo(): Promise<void> {
    if (!this.undoElements) return;
    this.undoElements -= 1;
    this.redoElements += 1;
    if (this.index < 0) return;
    const edit = this.edits[this.index];
    this.index -= 1;
    if (!edit) {
      this.unforwardedMove = true;
      return;
    }
    await edit.undo();
  }

  async userRedo(): Promise<void> {
    if (!this.redoElements) return;
    this.redoElements -= 1;
    this.undoElements += 1;
    if (this.index >= this.edits.length - 1) return;
    const edit = this.edits[this.index + 1];
    this.index += 1;
    await edit.redo();
  }
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function embedded(entry: string, size: number) {
  return {
    ref: {
      id: 'big',
      kind: 'file',
      kindVersion: 1,
      mode: 'embedded',
      name: 'big.bin',
      size,
      entry,
      masking: null,
    } as never,
    state: 'ready' as never,
    value: null,
    size,
  };
}

class World {
  wb = new Workbench();
  tracker!: EditTracker;
  glue!: VsHistory;
  busy: null | 'saving' | 'loading' = null;
  file!: HistorySnapshot;
  /** Requests and reverts not answered yet, across events */
  waiting = new Set<Promise<unknown>>();
  inflight = {
    push: (promise: Promise<unknown>): void => {
      const done: Promise<unknown> = promise.then(
        () => this.waiting.delete(done),
        () => this.waiting.delete(done)
      );
      this.waiting.add(done);
    },
  };
  running: Job | undefined;
  diverged = false;
  movesPending = 0;
  reverting = false;
  saveResults: SaveResult[] = [];
  mirrorSaveMayDiffer = false;
  mirrorIndexMayDiffer = false;
  violations: string[] = [];
  log: string[] = [];
  fields = [document.createElement('input'), document.createElement('input')];
  entry = 1;
  edited = 0;

  constructor(readonly rng: Rng) {
    for (const field of this.fields) document.body.append(field);
    this.attach(false);
  }

  /** A page and an extension for a document: new at the start and after a reload */
  attach(fromBackup: boolean): void {
    this.wb = new Workbench(fromBackup);
    this.tracker = new EditTracker(
      {
        edit: step =>
          this.wb.pushEdit({
            step,
            undo: () => this.move('undo', step),
            redo: () => this.move('redo', step),
          }),
        keepModified: () => {
          this.log.push('kept modified');
          const result = this.saveResults.filter(result => result.workbench).at(-1);
          if (result) result.signalled = true;
          else this.wb.signalled = true;
        },
        log: message => {
          this.log.push(message);
          this.diverged = true;
        },
      },
      fromBackup
    );
    this.glue = new VsHistory({
      send: edit => this.tracker.edit(edit.step, edit.label, edit.dirty),
      state: () => (this.busy === 'loading' ? 'busy' : 'free'),
      apply: (direction, step) => {
        const outcome = applyHistoryStep(direction, step);
        this.log.push(`apply ${direction} ${step} ${outcome}`);
        return outcome;
      },
      dirty: () => historyDirty(),
      refused: (direction, step, outcome) => {
        this.log.push(`refused ${direction} ${step} ${outcome}`);
        // Only a step the page dropped (the window, the bytes bound) may be refused, and only once
        // the lists are the same: a page that is busy waits
        const ids = historyStepIds();
        const dropped = direction === 'undo' && (!ids.undo.length || step < ids.undo[0]);
        if (!this.diverged && (outcome === 'unavailable' || !dropped))
          this.violations.push(`the page refused ${direction} ${step}: ${outcome}`);
        this.diverged = true;
      },
      pollMs: 25,
    });
    this.running = undefined;
    this.pendingJobs = 0;
    this.chain = Promise.resolve();
    this.saveResults = [];
    this.mirrorSaveMayDiffer = false;
    this.mirrorIndexMayDiffer = false;
    this.expectedMirrorSavePoint = -1;
    this.lastSaveRequest = undefined;
  }

  /** What a request still waiting for the page leaves behind goes with the document */
  dispose(): void {
    jest.clearAllTimers();
    for (const field of this.fields) field.remove();
  }

  async move(direction: 'undo' | 'redo', step: number): Promise<void> {
    this.movesPending += 1;
    await this.tracker.move(direction, step, async () => {
      const reply = await this.glue.request(direction, step);
      return readHistoryReply({ ...reply, ok: true });
    });
    this.movesPending -= 1;
  }

  // ---- the page -------------------------------------------------------------------------

  reported(step: Parameters<Parameters<typeof onHistoryChange>[0]>[0]): void {
    if (!step) return;
    this.glue.report({
      step: step.id,
      label: historyActionLabel(step.name),
      dirty: isHistoryStepOpen(step) || historyDirty(),
    });
  }

  nodes() {
    return useSheetStore.getState().nodes;
  }

  // ---- the extension's save jobs, one at a time as the document's queue runs them --------

  chain: Promise<unknown> = Promise.resolve();
  pendingJobs = 0;
  expectedMirrorSavePoint = -1;
  lastSaveRequest: Workbench['ongoing'];

  startSave(saveAs: boolean): void {
    let token: { cancelled: boolean } | undefined;
    if (!saveAs) {
      if (this.wb.ongoing) this.wb.ongoing.cancelled = true;
      token = { cancelled: false };
      this.wb.ongoing = token;
      this.lastSaveRequest = token;
    }
    this.pendingJobs += 1;
    const result: SaveResult = { extensionFirst: false, signalled: false };
    let acknowledged: () => void;
    const promise = trackedSave(
      this.tracker,
      saveAs,
      () => new Promise<void>(resolve => (acknowledged = resolve)),
      began => {
        const run = this.chain.then(() => this.runJob(began, saveAs, token));
        this.chain = run.catch(() => undefined);
        return run;
      },
      fn => {
        result.extension = fn;
        result.extensionFirst = this.rng.int(2) === 0;
        this.saveResults.push(result);
      }
    );
    this.inflight.push(
      promise.then(
        () => {
          result.workbench = () => {
            result.workbenchSavedAt = this.resolved(token, saveAs, true);
          };
          result.acknowledge = () => {
            const mirrorSaved = saveAs || this.lastSaveRequest === token;
            if (mirrorSaved) this.expectedMirrorSavePoint = this.tracker.model.position.index;
            if (mirrorSaved || result.workbenchSavedAt !== undefined) {
              this.mirrorSaveMayDiffer =
                !mirrorSaved || result.workbenchSavedAt !== this.expectedMirrorSavePoint;
            }
            acknowledged();
          };
        },
        () => {
          result.workbench = () => this.resolved(token, saveAs, false);
          if (!result.extension) this.saveResults.push(result);
        }
      )
    );
  }

  private async runJob(
    began: (cover?: SaveCover) => void,
    saveAs: boolean,
    token?: { cancelled: boolean }
  ) {
    this.pendingJobs -= 1;
    const job: Job = { phase: 'info', advance: () => undefined, done: () => undefined };
    this.running = job;
    // The page takes the content before reading the container and compacting it.
    this.busy = 'saving';
    const checkpoint = historySnapshot();
    const cover = historyStanding();
    this.log.push(`snapshot ${cover.standing}/${cover.issued}`);
    await new Promise<void>(resolve => (job.advance = resolve));
    job.phase = 'compact';
    await new Promise<void>(resolve => (job.advance = resolve));
    job.phase = 'write';
    this.log.push(`page answered at ${historyStanding().issued}`);
    began(cover);
    const ok = await new Promise<boolean>(resolve => {
      job.done = resolve;
    });
    this.running = undefined;
    const cancelled = !saveAs && token?.cancelled;
    if (!ok || cancelled) {
      this.busy = null;
      throw new Error(cancelled ? 'cancelled' : 'failed');
    }
    this.file = checkpoint;
    markHistorySaved(checkpoint);
    this.busy = null;
  }

  deliverSaveResult(): void {
    const result = this.saveResults[0];
    if (!result) return;
    if (result.extension && (result.extensionFirst || !result.workbench)) {
      this.log.push(`extension timer at index ${this.tracker.model.position.index}`);
      result.extension();
      result.extension = undefined;
    } else {
      result.workbench?.();
      result.workbench = undefined;
      if (result.signalled) this.wb.signalled = true;
    }
    if (!result.extension && !result.workbench) {
      result.acknowledge?.();
      this.saveResults.shift();
    }
  }

  /** VS Code handles a save's result: only the save it still keeps moves its save point */
  private resolved(
    token: { cancelled: boolean } | undefined,
    saveAs: boolean,
    ok: boolean
  ): number | undefined {
    this.log.push(
      `resolved ${saveAs ? 'saveAs' : 'save'} ${ok ? 'ok' : 'failed'} index ${this.wb.index} ongoing ${this.wb.ongoing === token}`
    );
    const accepted = ok && (saveAs || this.wb.ongoing === token);
    if (accepted) {
      this.wb.savePoint = this.wb.index;
      this.wb.signalled = false;
      this.wb.fromBackup = false;
    }
    if (!saveAs && this.wb.ongoing === token) this.wb.ongoing = undefined;
    return accepted ? this.wb.savePoint : undefined;
  }

  // ---- revert and reload ------------------------------------------------------------------

  async revert(): Promise<void> {
    const wb = this.wb;
    if (wb.index === wb.savePoint && !wb.signalled && !wb.fromBackup) return;
    this.reverting = true;
    if (wb.savePoint !== this.tracker.model.position.savePoint) this.mirrorIndexMayDiffer = true;
    this.tracker.beginRevert();
    await this.glue.revert(() =>
      loadKeepingSavedSteps(async () => {
        await delay(40);
        const file = this.file;
        useSourceStore.getState().replaceAll(file.sources);
        useSheetsStore.getState().loadAll(
          useSheetsStore.getState().tabs.map(tab => ({
            id: tab.id,
            displayName: tab.displayName,
            nodes: file.sheets[tab.id].nodes,
            edges: file.sheets[tab.id].edges,
            viewport,
            hideSpeedNotes: false,
          })),
          'a'
        );
      })
    );
    this.tracker.reverted(historyStanding().standing);
    wb.signalled = false;
    wb.fromBackup = false;
    wb.index = wb.savePoint;
    wb.edits.splice(wb.index + 1);
    this.tracker.endRevert();
    this.reverting = false;
    // the lists agree again, or the tracker said they could not
    this.diverged = this.diverged && Boolean(listsDiffer(this));
  }

  reload(): void {
    const backup = historySnapshot();
    const tab = useSheetsStore.getState().tabs[0];
    const load = (content: HistorySnapshot) => {
      useSourceStore.getState().replaceAll(content.sources);
      useSheetsStore.getState().loadAll(
        [
          {
            id: tab.id,
            displayName: tab.displayName,
            nodes: content.sheets[tab.id].nodes,
            edges: content.sheets[tab.id].edges,
            viewport,
            hideSpeedNotes: false,
          },
        ],
        'a'
      );
    };
    this.attach(true);
    load(this.file);
    const fileContent = historySnapshot();
    load(backup);
    recordRestoreStep(fileContent);
    this.diverged = false;
  }
}

function makeWorld(seed: number): World {
  useChainsStore.getState().reset();
  useSourceStore.getState().reset();
  useSheetsStore.getState().loadAll(
    [
      {
        id: 'a',
        displayName: 'First',
        nodes: [
          { id: 'n1', kind: 'monitor.hex', x: 0, y: 0 },
          { id: 'n2', kind: 'monitor.hex', x: 10, y: 10 },
          {
            id: 'n3',
            kind: 'op',
            op: 'text.encoding.encode',
            x: 20,
            y: 20,
            params: { encoding: 'utf-8', bom: false, unencodable: 'error' },
          },
        ] as never,
        edges: [],
        viewport,
        hideSpeedNotes: false,
      },
    ],
    'a'
  );
  resetHistory();
  const world = new World(new Rng(seed));
  world.file = historySnapshot();
  current = world;
  return world;
}

let current: World | undefined;
const stopGuards = installHistoryGestureGuards();
onHistoryChange(step => current?.reported(step));

const micro = async (times = 40) => {
  for (let i = 0; i < times; i++) await Promise.resolve();
};

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    jest.advanceTimersByTime(30);
    await micro();
  }
}

type Name =
  | 'move'
  | 'moveSame'
  | 'typeOpen'
  | 'typeChange'
  | 'typeSame'
  | 'typeBlur'
  | 'typeEnter'
  | 'typeIdle'
  | 'press'
  | 'chord'
  | 'undo'
  | 'redo'
  | 'save'
  | 'saveAs'
  | 'saveAdvance'
  | 'finishOk'
  | 'finishFail'
  | 'loadingOn'
  | 'loadingOff'
  | 'revert'
  | 'undoRevert'
  | 'revertUndo'
  | 'stuckUndo'
  | 'undoMove'
  | 'reload'
  | 'burst'
  | 'source'
  | 'wait';

const EVENTS_WEIGHTED: readonly (readonly [Name, number])[] = [
  ['move', 20],
  ['moveSame', 3],
  ['typeOpen', 5],
  ['typeChange', 8],
  ['typeSame', 3],
  ['typeBlur', 4],
  ['typeEnter', 2],
  ['typeIdle', 4],
  ['press', 3],
  ['chord', 2],
  ['undo', 14],
  ['redo', 8],
  ['save', 6],
  ['saveAs', 2],
  ['saveAdvance', 15],
  ['finishOk', 6],
  ['finishFail', 2],
  ['loadingOn', 2],
  ['loadingOff', 3],
  ['revert', 4],
  ['undoRevert', 3],
  ['revertUndo', 3],
  ['stuckUndo', 2],
  ['undoMove', 3],
  ['reload', 2],
  ['burst', 0.4],
  ['source', 1.5],
  ['wait', Number(process.env.HISTORY_MODEL_WAIT ?? 1)],
];

async function apply(world: World, name: Name): Promise<{ noChange?: boolean }> {
  const { rng } = world;
  const editable = world.busy !== 'loading';
  const sheet = useSheetStore.getState();
  switch (name) {
    case 'move': {
      if (!editable) return {};
      const id = rng.pick(['n1', 'n2']);
      sheet.moveNode(id, ++world.edited, rng.int(50));
      flushHistory();
      return {};
    }
    case 'moveSame': {
      if (!editable) return {};
      const node = sheet.nodes.find(n => n.id === 'n1') as { x: number; y: number };
      sheet.moveNode('n1', node.x, node.y);
      flushHistory();
      return { noChange: true };
    }
    case 'typeOpen':
      if (!editable) return {};
      historyTyping(rng.pick(world.fields), undefined, true);
      await micro();
      return { noChange: true };
    case 'typeChange':
      if (!editable) return {};
      if (!world.fields.some(f => f === (historyTypingTarget() as unknown))) {
        historyTyping(world.fields[0], undefined, true);
      }
      sheet.setParam(
        'n3',
        'encoding',
        rng.pick(['utf-8', 'utf-16le', 'ascii', 'latin1', 'utf-16be'])
      );
      await micro();
      return {};
    case 'typeSame': {
      if (!editable) return {};
      historyTyping(world.fields[1], undefined, true);
      const op = sheet.nodes.find(n => n.id === 'n3') as unknown as {
        params: { encoding: string };
      };
      sheet.setParam('n3', 'encoding', op.params.encoding);
      await micro();
      return { noChange: true };
    }
    case 'typeBlur':
    case 'typeEnter': {
      const target = historyTypingTarget();
      if (target) finishHistoryTyping(target);
      await micro();
      return {};
    }
    case 'typeIdle':
      jest.advanceTimersByTime(520);
      await micro();
      return {};
    case 'press':
      world.fields[1].dispatchEvent(new Event('pointerdown', { bubbles: true }));
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      return {};
    case 'chord':
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, bubbles: true })
      );
      return {};
    case 'undo':
      world.inflight.push(world.wb.userUndo());
      return {};
    case 'redo':
      world.inflight.push(world.wb.userRedo());
      return {};
    case 'save':
      world.startSave(false);
      return {};
    case 'saveAs':
      world.startSave(true);
      return {};
    case 'saveAdvance':
    case 'finishOk':
      if (world.running?.phase === 'write') {
        if (name === 'finishOk') world.running.done(true);
      } else {
        world.running?.advance();
      }
      return {};
    case 'finishFail':
      if (world.running?.phase === 'write') world.running.done(false);
      return {};
    case 'loadingOn':
      if (!world.busy) world.busy = 'loading';
      return {};
    case 'loadingOff':
      if (world.busy === 'loading') world.busy = null;
      return {};
    case 'revert':
      if (world.running || world.pendingJobs || world.saveResults.length || world.busy) return {};
      world.inflight.push(world.revert());
      return {};
    case 'undoRevert':
      // VS Code asks for an undo and the user reverts before the page has answered
      if (world.running || world.pendingJobs || world.saveResults.length || world.busy) return {};
      world.inflight.push(world.wb.userUndo());
      world.inflight.push(world.revert());
      return {};
    case 'revertUndo':
      // the undo reaches the page while the revert is still loading the file
      if (world.running || world.pendingJobs || world.saveResults.length || world.busy) return {};
      world.inflight.push(world.revert());
      jest.advanceTimersByTime(10);
      await micro();
      world.inflight.push(world.wb.userUndo());
      return {};
    case 'stuckUndo':
      // the page is busy for longer than any limit, with a request waiting for it
      if (world.busy) return {};
      sheet.moveNode('n1', ++world.edited, rng.int(50));
      flushHistory();
      world.busy = 'loading';
      world.inflight.push(world.wb.userUndo());
      await micro();
      jest.advanceTimersByTime(200_000);
      await micro();
      return {};
    case 'undoMove':
      // an undo and then an edit, each a task of its own: the undo is applied first
      if (!editable) return {};
      world.inflight.push(world.wb.userUndo());
      await micro(12);
      sheet.moveNode('n2', ++world.edited, rng.int(50));
      flushHistory();
      return {};
    case 'reload':
      if (
        world.running ||
        world.pendingJobs ||
        world.saveResults.length ||
        world.busy ||
        world.waiting.size
      )
        return {};
      if (!world.wb.isDirty()) return {};
      world.reload();
      return {};
    case 'burst':
      if (!editable) return {};
      for (let i = 0; i < 205; i++) {
        sheet.moveNode('n2', ++world.edited, i % 7);
        flushHistory();
      }
      return {};
    case 'source':
      if (!editable) return {};
      useSourceStore.getState().put('big', embedded(`sources/big/${++world.entry}.bin`, 1000));
      flushHistory();
      return {};
    case 'wait':
      jest.advanceTimersByTime(200_000);
      await micro();
      return {};
  }
}

/** The two lists, as the rule compares them; the first difference, or nothing */
function listsDiffer(world: World): string | undefined {
  const { wb } = world;
  const page = historyStepIds();
  const skipped = page.skipped;
  const vUndo = wb.edits
    .slice(0, wb.index + 1)
    .map(e => e.step)
    .filter(s => !skipped.has(s));
  const vRedo = wb.edits
    .slice(wb.index + 1)
    .map(e => e.step)
    .filter(s => !skipped.has(s));
  // The page may have dropped the oldest steps (the window, the bytes bound), never the newest
  const dropped = vUndo.length - page.undo.length;
  if (dropped < 0 || vUndo.slice(dropped).join() !== page.undo.join())
    return `undo lists differ: page [${page.undo.join()}] workbench [${vUndo.join()}]`;
  if (vRedo.join() !== page.redo.join())
    return `redo lists differ: page [${page.redo.join()}] workbench [${vRedo.join()}]`;
  return undefined;
}

function checkWorld(
  world: World,
  before: ReturnType<typeof historyStepIds> | undefined,
  noChange: boolean
) {
  const { wb } = world;
  const page = historyStepIds();
  const mirror = world.tracker.model;
  const { index, savePoint } = mirror.position;
  if (index !== wb.index && !world.mirrorIndexMayDiffer && !wb.unforwardedMove)
    throw new Error(`mirror index ${index}, workbench index ${wb.index}`);
  const settlingSave = world.saveResults.length > 0;
  const mirrorMatches = savePoint === wb.savePoint && mirror['signalled'] === wb.signalled;
  if (!world.diverged && !world.movesPending && !world.reverting) {
    const differ = listsDiffer(world);
    if (differ) throw new Error(differ);
  }
  if (
    !settlingSave &&
    !world.movesPending &&
    !world.reverting &&
    !wb.isDirty() &&
    !sameHistoryContent(historyContentNow(), world.file)
  )
    throw new Error(
      `the workbench shows the document clean, and it differs from its file (mirror ${index}/${savePoint}, matches ${mirrorMatches})` +
        (process.env.HISTORY_MODEL_DETAIL
          ? ` page ${JSON.stringify(historyContentNow().sheets.a.nodes)} file ${JSON.stringify(world.file.sheets.a.nodes)}`
          : '')
    );
  if (savePoint !== world.expectedMirrorSavePoint)
    throw new Error(`mirror save point ${savePoint}, expected ${world.expectedMirrorSavePoint}`);
  if (!settlingSave && !world.mirrorSaveMayDiffer && !mirrorMatches)
    throw new Error(
      `mirror save point ${savePoint}, signalled ${mirror['signalled']}; workbench save point ${wb.savePoint}, signalled ${wb.signalled}`
    );
  if (noChange && before) {
    if (before.redo.join() !== page.redo.join())
      throw new Error('a change that changes nothing cleared the redo list');
  }
}

async function runSequence(seed: number): Promise<string | undefined> {
  const world = makeWorld(seed);
  const trail: string[] = [];
  try {
    for (let i = 0; i < EVENTS; i++) {
      const name = world.rng.weighted(EVENTS_WEIGHTED);
      trail.push(name);
      const before = historyStepIds();
      const redoBefore = { ...before, redo: [...before.redo] };
      const outcome = await apply(world, name);
      await settle();
      const quiet = !world.busy && !world.running;
      if (quiet) {
        for (let k = 0; k < 60 && world.waiting.size; k++) await settle();
      }
      if (process.env.HISTORY_MODEL_TRACE)
        process.stdout.write(
          `${name.padEnd(12)} wb ${world.wb.index}/${world.wb.savePoint} [${world.wb.edits.map(e => e.step).join()}] dirty ${world.wb.isDirty()} page [${historyStepIds().undo.join()}|${historyStepIds().redo.join()}] busy ${world.busy} running ${Boolean(world.running)} pend ${world.pendingJobs} div ${world.diverged}
`
        );
      if (world.violations.length) throw new Error(world.violations[0]);
      checkWorld(world, redoBefore, Boolean(outcome.noChange) && !world.wb.signalled);
      if (world.saveResults.length) {
        world.deliverSaveResult();
        await micro();
        checkWorld(world, undefined, false);
      }
    }
    world.dispose();
    return undefined;
  } catch (error) {
    world.dispose();
    return `seed ${seed}: ${(error as Error).message}; events ${trail.join(' ')}; log ${world.log.slice(-30).join(' | ')}; wb ${JSON.stringify({ index: world.wb.index, savePoint: world.wb.savePoint, ids: world.wb.edits.map(e => e.step), signalled: world.wb.signalled })} page ${JSON.stringify({ ...historyStepIds(), skipped: [...historyStepIds().skipped] })}`;
  }
}

describe('the two lists, driven together', () => {
  beforeAll(() => {
    jest.useFakeTimers();
    setHistoryByteLimit(3000);
  });
  afterAll(() => {
    jest.useRealTimers();
    setHistoryByteLimit(HISTORY_BYTES);
    stopGuards();
  });

  it(`keep the rule in ${SEQUENCES} seeded sequences`, async () => {
    const failures: string[] = [];
    for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) {
      const started = Number(process.hrtime.bigint() / 1_000_000n);
      const failure = await runSequence(seed);
      const took = Number(process.hrtime.bigint() / 1_000_000n) - started;
      if (process.env.HISTORY_MODEL_TIMES && took > 150)
        process.stdout.write(`slow seed ${seed}: ${took} ms
`);
      if (failure) failures.push(failure);
    }
    if (process.env.HISTORY_MODEL_REPORT)
      process.stdout.write(
        failures.map(f => f.slice(0, Number(process.env.HISTORY_MODEL_WIDTH ?? 160))).join('\n') +
          '\n' +
          failures.length +
          ' failed\n'
      );
    expect(failures.slice(0, 5)).toEqual([]);
  }, 600_000);
});
