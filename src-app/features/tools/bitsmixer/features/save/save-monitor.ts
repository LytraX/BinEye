/**
 * A monitor's Save the data as a file… (save-value.ts): the value wired into it, read from the
 * engine a window at a time and written through the engine into the file the host opened
 * (`saveBytesAs`, the sources' save path). A save running longer than about a second shows its
 * progress in a quiet notice along the canvas's bottom (save-notice.tsx), with a Cancel; one that
 * fails or is cancelled says why there, and whether the partial file was removed. A cancel of the
 * host's dialog says nothing.
 */
import { create } from 'zustand';
import i18n from 'i18next';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { errorText } from '@/bitsmixer/engine/ops';
import { runtime } from '@/bitsmixer/engine/runtime';
import { docErrorText } from '@/bitsmixer/features/document/document';
import { saveBytesAs, SaveFailed } from '@/bitsmixer/features/document/links';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { missingInput, wiredPort } from '@/bitsmixer/stores/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { MONITOR_IN } from '@shared/tools/bitsmixer/projection/sheet';
import {
  copyInChunks,
  extensionOf,
  SAVE_CHUNK,
  saveBlocked,
  SaveCancelled,
  suggestedName,
  type SaveBlocked,
} from './save-value';

const PRIORITY = 3;
/** A save's progress shows once it has run this long */
export const PROGRESS_AFTER_MS = 1000;
/** A window read or written again after the engine restarted or the value changed, at most */
const RETRIES = 20;
const RETRY_MS = 50;

/** A save running: the bytes written, of the total when known */
export interface SaveRun {
  id: number;
  written: number;
  total: number | null;
  /** Shown once it has run long enough */
  shown: boolean;
  cancel: () => void;
}

interface SaveNoticeState {
  /** Why the last save failed, in words, or null */
  failed: string | null;
  /** Counts the notices, so the same reason twice shows again for its full time */
  seq: number;
  /** The saves running, oldest first */
  runs: SaveRun[];
  show: (why: string) => void;
  hide: () => void;
  put: (run: SaveRun) => void;
  end: (id: number) => void;
}

export const useSaveNotice = create<SaveNoticeState>()(set => ({
  failed: null,
  seq: 0,
  runs: [],
  show: why => set(s => ({ failed: why, seq: s.seq + 1 })),
  hide: () => set({ failed: null }),
  put: run =>
    set(s => ({
      runs: s.runs.some(r => r.id === run.id)
        ? s.runs.map(r => (r.id === run.id ? run : r))
        : [...s.runs, run],
    })),
  end: id => set(s => ({ runs: s.runs.filter(r => r.id !== id) })),
}));

/**
 * A failed save in words: "The data wasn’t saved: …" with the engine's words for its error (the
 * host's or the browser's otherwise), and what became of the file it was writing
 */
export function saveFailureText(error: unknown): string {
  const failed = error instanceof SaveFailed ? error : null;
  const reason = failed ? failed.reason : error;
  const why =
    reason instanceof SaveCancelled
      ? i18n.t('tools.bitsmixer.nodes.menu.save.cancelledWhy')
      : reason instanceof BmError && reason.key
        ? errorText({ key: reason.key, values: reason.values ?? {}, node: reason.node })
        : docErrorText(reason);
  const said = i18n.t('tools.bitsmixer.nodes.menu.save.notSaved', { why });
  // A sentence ends before the file's: the reason's own stop, else one added
  const text = /[.!?…]$/.test(said) ? said : `${said}.`;
  if (failed?.partial === 'removed')
    return `${text} ${i18n.t('tools.bitsmixer.nodes.menu.save.partialRemoved')}`;
  if (failed?.partial === 'kept')
    return `${text} ${i18n.t('tools.bitsmixer.nodes.menu.save.partialKept')}`;
  return text;
}

/** The menu's entry: the save, its failure shown rather than lost */
export function saveMonitorDataFromMenu(monitor: string): void {
  saveMonitorData(monitor).catch((error: unknown) =>
    useSaveNotice.getState().show(saveFailureText(error))
  );
}

interface MonitorValue {
  /** The engine's node and port of the value */
  node: string;
  port: string | undefined;
  /** The title of the node the value comes from (through reroutes): the name a save suggests */
  upstream: string;
}

function valueOf(monitor: string): MonitorValue | null {
  const s = useSheetStore.getState();
  const e = s.edges.find(x => x.to.node === monitor && x.to.port === MONITOR_IN);
  if (!e) return null;
  const end = engineEndOf(s, e.from);
  if (!end) return null;
  const from = s.nodes.find(n => n.id === end.node) ?? s.nodes.find(n => n.id === e.from.node);
  return {
    node: end.node,
    port: wiredPort(s, { node: monitor, port: MONITOR_IN }),
    upstream: nodeTitle(from),
  };
}

/** Why the monitor's save is greyed now, or null */
export function monitorSaveBlocked(monitor: string): SaveBlocked {
  const s = useSheetStore.getState();
  const v = valueOf(monitor);
  const engine = useEngineStore.getState();
  return saveBlocked({
    wired: v !== null,
    missingInput: missingInput(s, monitor) !== null,
    cancelled: v ? engine.cancelled[v.node] === true : false,
    failed: v ? !!engine.results[v.node]?.error : false,
  });
}

function retryable(e: unknown): boolean {
  return e instanceof BmError && (e.code === 'engine-gone' || e.code === 'stale');
}

/** A read or write of a window, again after an engine restart or a changed value, as monitors do */
async function retrying<T>(work: () => Promise<T>): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await work();
    } catch (e) {
      if (!retryable(e) || n >= RETRIES) throw e;
      await new Promise(resolve => setTimeout(resolve, RETRY_MS));
    }
  }
}

let runsMade = 0;

/** A save's run in the notice: shown after a second, its Cancel stopping the copy */
function startRun(total: number | null) {
  const notice = useSaveNotice.getState();
  let cancelled = false;
  const run: SaveRun = {
    id: ++runsMade,
    written: 0,
    total,
    shown: false,
    cancel: () => {
      cancelled = true;
    },
  };
  let current = run;
  notice.put(run);
  const timer = setTimeout(() => {
    current = { ...current, shown: true };
    notice.put(current);
  }, PROGRESS_AFTER_MS);
  return {
    cancelled: () => cancelled,
    wrote: (written: number) => {
      current = { ...current, written };
      notice.put(current);
    },
    end: () => {
      clearTimeout(timer);
      notice.end(run.id);
    },
  };
}

/** Saves the monitor's value as a file the user chooses; the path where the host gives one */
export async function saveMonitorData(monitor: string): Promise<string | null> {
  const v = valueOf(monitor);
  if (!v || monitorSaveBlocked(monitor)) return null;
  const client = await runtime.ensureClient();
  const readWindow = (offset: number, length: number) =>
    retrying(() => client.request(v.node, v.port, offset, length, { priority: PRIORITY }).result);
  // The first window names the file's type; it's written first, not read again
  const head = await readWindow(0, SAVE_CHUNK);
  const size = head.size;
  const whole = head.bytes.length < SAVE_CHUNK || (size !== null && size <= SAVE_CHUNK);
  const name = suggestedName(null, v.upstream, extensionOf(head.bytes, whole));
  return saveBytesAs(name, async (c, file) => {
    // The progress counts from here: after the host's dialog
    const run = startRun(size);
    try {
      await copyInChunks(
        async (offset, length) => (await readWindow(offset, length)).bytes,
        async (at, bytes, last) => {
          await retrying(() => c.fileWrite(file, at, bytes, last));
          run.wrote(at + bytes.length);
        },
        size,
        head.bytes,
        SAVE_CHUNK,
        run.cancelled
      );
    } finally {
      run.end();
    }
  });
}
