/**
 * A monitor's Save the data as a file… (save-value.ts): the value wired into it, read from the
 * engine a window at a time and written through the engine into the file the host opened
 * (`saveBytesAs`, the sources' save path). A save running longer than about a second shows its
 * progress in a quiet notice along the canvas's bottom (save-notice.tsx), with a Cancel; one that
 * fails or is cancelled says why there, and whether the partial file was removed. A cancel of the
 * host's dialog says nothing. A web picker that wants a new click (the click that asked was too
 * long ago) is offered there as "Ready to save", its Save… going on with the same save.
 */
import { create } from 'zustand';
import i18n from 'i18next';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { errorText } from '@/bitsmixer/engine/ops';
import { windowValueKey } from '@/bitsmixer/engine/value-keys';
import { runtime } from '@/bitsmixer/engine/runtime';
import { docErrorText } from '@/bitsmixer/features/document/document';
import {
  saveBytesAs,
  SaveFailed,
  SaveNeedsClick,
  type FillFile,
  type SaveWatch,
} from '@/bitsmixer/features/document/links';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { missingInput, wiredPort, wiredSource } from '@/bitsmixer/stores/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { MONITOR_IN, type BmEdge } from '@shared/tools/bitsmixer/projection/sheet';
import {
  copyInChunks,
  extensionOf,
  SAVE_CHUNK,
  saveBlocked,
  SaveCancelled,
  SaveValueChanged,
  suggestedName,
  type SaveBlocked,
} from './save-value';

const PRIORITY = 3;
/** A save's progress shows once it has run this long */
export const PROGRESS_AFTER_MS = 1000;
/** A window read or written again after the engine restarted, or the first read after an edit */
const RETRIES = 20;
const RETRY_MS = 50;

/** A save running: the bytes written, of the total when known */
export interface SaveRun {
  id: number;
  /** Writing the value into the file, or (on the web) copying that file into the chosen one */
  stage: 'fill' | 'copy';
  written: number;
  total: number | null;
  /** Shown once it has run long enough */
  shown: boolean;
  cancel: () => void;
}

/** A save waiting for a click to choose its file (the web's picker wants one) */
export interface SaveOffer {
  name: string;
  save: () => void;
}

interface SaveNoticeState {
  /** Why the last save failed, in words, or null */
  failed: string | null;
  /** Counts the notices, so the same reason twice shows again for its full time */
  seq: number;
  /** The saves running, oldest first */
  runs: SaveRun[];
  /** A save waiting for a click, or null */
  offer: SaveOffer | null;
  show: (why: string) => void;
  hide: () => void;
  offerSave: (offer: SaveOffer) => void;
  /** The offer closed: its save isn't made */
  closeOffer: () => void;
  put: (run: SaveRun) => void;
  end: (id: number) => void;
}

export const useSaveNotice = create<SaveNoticeState>()(set => ({
  failed: null,
  seq: 0,
  runs: [],
  offer: null,
  show: why => set(s => ({ failed: why, offer: null, seq: s.seq + 1 })),
  hide: () => set({ failed: null }),
  offerSave: offer => set({ offer, failed: null }),
  closeOffer: () => set({ offer: null }),
  // A save starting puts away what an earlier one said: the notice is the current save's
  put: run =>
    set(s =>
      s.runs.some(r => r.id === run.id)
        ? { runs: s.runs.map(r => (r.id === run.id ? run : r)) }
        : { runs: [...s.runs, run], failed: null, offer: null }
    ),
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
      : reason instanceof SaveValueChanged
        ? i18n.t('tools.bitsmixer.nodes.menu.save.changedWhy')
        : reason instanceof BmError && reason.key
          ? errorText({ key: reason.key, values: reason.values ?? {}, node: reason.node })
          : docErrorText(reason);
  const said = i18n.t('tools.bitsmixer.nodes.menu.save.notSaved', { why });
  // A sentence ends before the file's: the reason's own stop, else one added
  const text = /[.!?…]$/.test(said) ? said : `${said}.`;
  const partial = failed?.partial;
  if (partial === 'removed')
    return `${text} ${i18n.t('tools.bitsmixer.nodes.menu.save.partialRemoved')}`;
  if (partial === 'kept') return `${text} ${i18n.t('tools.bitsmixer.nodes.menu.save.partialKept')}`;
  if (partial === 'untouched')
    return `${text} ${i18n.t('tools.bitsmixer.nodes.menu.save.partialUntouched')}`;
  return text;
}

/** What's shown: the document, its tab and the definitions open over it (node ids repeat) */
function shownView(): unknown[] {
  return [
    useDocStore.getState().docId,
    useSheetsStore.getState().activeId,
    useOpenChain.getState().levels,
  ];
}

const sameItems = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((x, k) => x === b[k]);

/**
 * Keeps an offer while what it was made for is still shown: the same document, tab and
 * definition, and the same value (`value`'s items, compared as they were when it was offered).
 * Anything else drops it: its save would write a value or a node the user no longer sees
 */
function watchOffer(offer: SaveOffer, value: () => readonly unknown[]): void {
  const view = shownView();
  const was = value();
  const stores = [
    useEngineStore,
    useSheetsStore,
    useDocStore,
    useOpenChain,
    useSourceStore,
    useSaveNotice,
  ];
  const offs = stores.map(store => store.subscribe(check));
  function check() {
    if (useSaveNotice.getState().offer !== offer) {
      for (const off of offs) off();
      return;
    }
    if (!sameItems(shownView(), view) || !sameItems(value(), was))
      useSaveNotice.setState({ offer: null });
  }
}

/**
 * Ends a save's run in the notice: a failure said there; a picker that wants a new click offered
 * there as "Ready to save", whose Save… goes on with the same save, until what `value` gives
 * changes or another sheet or document is shown. A save starting puts away what an earlier one
 * said, as a run does
 */
export function settleSave(saving: Promise<unknown>, value: () => readonly unknown[] = () => []) {
  useSaveNotice.setState({ failed: null, offer: null });
  saving.catch((error: unknown) => {
    const notice = useSaveNotice.getState();
    if (error instanceof SaveNeedsClick) {
      const offer: SaveOffer = {
        name: error.fileName,
        save: () => {
          useSaveNotice.setState({ offer: null });
          settleSave(error.resume(), value);
        },
      };
      notice.offerSave(offer);
      watchOffer(offer, value);
    } else notice.show(saveFailureText(error));
  });
}

/**
 * A monitor whose save is a text it makes, not the value wired into it (the Diff monitor's unified
 * diff): by monitor id; `pieces` null while it has nothing to save
 */
export interface MonitorText {
  name: string;
  pieces: (() => AsyncIterable<Uint8Array> | Iterable<Uint8Array>) | null;
}

/**
 * Each view of a monitor (its node, the sidebar's) holds its own text; the monitor's is the one
 * held last of those still open, so closing one view leaves the other's
 */
export const useMonitorTexts = create<{
  texts: Record<string, MonitorText | undefined>;
  held: Record<string, readonly { view: object; text: MonitorText }[]>;
  hold: (monitor: string, view: object, text: MonitorText) => void;
  release: (monitor: string, view: object) => void;
}>()(set => {
  const withHeld = (
    s: {
      texts: Record<string, MonitorText | undefined>;
      held: Record<string, readonly { view: object; text: MonitorText }[]>;
    },
    monitor: string,
    list: readonly { view: object; text: MonitorText }[]
  ) => {
    const held = { ...s.held };
    const texts = { ...s.texts };
    if (list.length) {
      held[monitor] = list;
      texts[monitor] = list[list.length - 1].text;
    } else {
      delete held[monitor];
      delete texts[monitor];
    }
    return { held, texts };
  };
  return {
    texts: {},
    held: {},
    hold: (monitor, view, text) =>
      set(s => {
        const list = s.held[monitor] ?? [];
        const at = list.findIndex(h => h.view === view);
        // A view's new text keeps its place; a view opened since holds the newer one
        const next =
          at >= 0 ? list.map((h, i) => (i === at ? { view, text } : h)) : [...list, { view, text }];
        return withHeld(s, monitor, next);
      }),
    release: (monitor, view) =>
      set(s =>
        withHeld(
          s,
          monitor,
          (s.held[monitor] ?? []).filter(h => h.view !== view)
        )
      ),
  };
});

/** A text written into the file the host opened, a chunk at a time */
export function saveMonitorText(text: MonitorText): Promise<string | null> {
  const pieces = text.pieces;
  if (!pieces) return Promise.resolve(null);
  return saveBytesAs(text.name, async (c, file) => {
    let at = 0;
    let chunk = new Uint8Array(SAVE_CHUNK);
    let used = 0;
    const flush = async (last: boolean) => {
      await retrying(() => c.fileWrite(file, at, chunk.subarray(0, used), last));
      at += used;
      used = 0;
    };
    for await (const p of pieces()) {
      let from = 0;
      while (from < p.length) {
        const n = Math.min(p.length - from, SAVE_CHUNK - used);
        chunk.set(p.subarray(from, from + n), used);
        used += n;
        from += n;
        if (used === SAVE_CHUNK) {
          await flush(false);
          chunk = new Uint8Array(SAVE_CHUNK);
        }
      }
    }
    await flush(true);
  });
}

/** A list item's range in the list value: what a view on a list saves, in place of the list */
export interface SaveItem {
  offset: number;
  length: number;
}

/** The menu's entry: the save, its failure shown rather than lost; its offer the value's */
export function saveMonitorDataFromMenu(
  monitor: string,
  input?: BmEdge['to'],
  item?: SaveItem
): void {
  const text = input ? undefined : useMonitorTexts.getState().texts[monitor];
  if (text) {
    if (text.pieces) settleSave(saveMonitorText(text));
    return;
  }
  settleSave(saveMonitorData(monitor, input, item), () => {
    const v = valueOf(monitor, input);
    return [v ? windowValueKey(useEngineStore.getState().keys, v.node, v.port) : null];
  });
}

interface MonitorValue {
  /** The engine's node and port of the value */
  node: string;
  port: string | undefined;
  /** The title of the node the value comes from (through reroutes): the name a save suggests */
  upstream: string;
  missing: boolean;
}

function valueOf(monitor: string, input?: BmEdge['to']): MonitorValue | null {
  const s = useSheetStore.getState();
  if (input) {
    const wire = wiredSource(s, input);
    const edge = s.edges.find(e => e.to.node === input.node && e.to.port === input.port);
    if (!wire || !edge || edge.converter?.raw) return null;
    return {
      node: wire.resultId,
      port: wire.first ? undefined : wire.port,
      upstream: nodeTitle(s.nodes.find(n => n.id === edge.from.node)),
      missing: missingInput(s, edge.from.node) !== null,
    };
  }
  const view = s.nodes.find(n => n.id === monitor);
  const inputs = s.edges.filter(x => x.to.node === monitor);
  // Check has lettered inputs. Its save follows the first wired letter in the view's order.
  const e =
    view?.kind === 'monitor.check'
      ? view.inputs.map(port => inputs.find(x => x.to.port === port)).find(Boolean)
      : inputs.find(x => x.to.port === MONITOR_IN);
  if (!e) return null;
  const end = engineEndOf(s, e.from);
  if (!end) return null;
  const from = s.nodes.find(n => n.id === end.node) ?? s.nodes.find(n => n.id === e.from.node);
  return {
    node: end.node,
    port: wiredPort(s, e.to),
    upstream: nodeTitle(from),
    missing:
      missingInput(
        s,
        monitor,
        undefined,
        undefined,
        view?.kind === 'monitor.check' ? e.to.port : undefined
      ) !== null,
  };
}

/**
 * A monitor's value as the greying asks it, walked once per change: a button's several stores ask
 * the same question, and the walk's answer stands while what it reads does
 */
const walked = new Map<string, { reads: unknown[]; value: MonitorValue | null }>();
function blockedValue(monitor: string, input?: BmEdge['to']): MonitorValue | null {
  const sheet = useSheetStore.getState();
  const reads = [
    sheet.nodes,
    sheet.edges,
    useSourceStore.getState(),
    useEngineStore.getState().results,
  ];
  const key = JSON.stringify([monitor, input?.node, input?.port]);
  const last = walked.get(key);
  if (last && last.reads.every((read, i) => read === reads[i])) return last.value;
  const value = valueOf(monitor, input);
  walked.set(key, { reads, value });
  return value;
}

/** Why the monitor's save is greyed now, or null */
export function monitorSaveBlocked(monitor: string, input?: BmEdge['to']): SaveBlocked {
  const text = input ? undefined : useMonitorTexts.getState().texts[monitor];
  if (text) return text.pieces ? null : 'noValue';
  const v = blockedValue(monitor, input);
  const engine = useEngineStore.getState();
  return saveBlocked({
    wired: v !== null,
    missingInput: v?.missing ?? false,
    cancelled: v ? engine.cancelled[v.node] === true : false,
    failed: v ? !!engine.results[v.node]?.error : false,
  });
}

/**
 * Resolves once no edit is in flight: the engine's graph is the one the last sync took the keys
 * from (the store's `synced` is the client's generation). A stop rejects it with its reason
 */
function settled(client: BmClient, signal?: AbortSignal): Promise<void> {
  const done = () => client.generation === useEngineStore.getState().synced;
  if (done()) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(signal.reason as Error);
  return new Promise((resolve, reject) => {
    const stopped = () => {
      off();
      reject(signal?.reason as Error);
    };
    const unsubscribe = useEngineStore.subscribe(() => {
      if (!done()) return;
      off();
      resolve();
    });
    function off() {
      unsubscribe();
      signal?.removeEventListener('abort', stopped);
    }
    signal?.addEventListener('abort', stopped, { once: true });
  });
}

const gone = (e: unknown) => e instanceof BmError && e.code === 'engine-gone';
const stale = (e: unknown) => e instanceof BmError && e.code === 'stale';
const pause = () => new Promise(resolve => setTimeout(resolve, RETRY_MS));

/** A read or write of a window, again after an engine restart, as monitors do */
async function retrying<T>(work: () => Promise<T>): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await work();
    } catch (e) {
      if (!gone(e) || n >= RETRIES) throw e;
      await pause();
    }
  }
}

let runsMade = 0;

/** A save's run in the notice: shown after a second, its Cancel stopping the save */
function startRun(total: number | null, stop: AbortController) {
  const notice = useSaveNotice.getState();
  const run: SaveRun = {
    id: ++runsMade,
    stage: 'fill',
    written: 0,
    total,
    shown: false,
    cancel: () => stop.abort(new SaveCancelled()),
  };
  let current = run;
  notice.put(run);
  const timer = setTimeout(() => {
    current = { ...current, shown: true };
    notice.put(current);
  }, PROGRESS_AFTER_MS);
  return {
    wrote: (written: number) => {
      current = { ...current, written };
      notice.put(current);
    },
    copied: (written: number, total: number) => {
      current = {
        ...current,
        stage: 'copy',
        written: current.stage === 'copy' ? Math.max(current.written, written) : written,
        total,
      };
      notice.put(current);
    },
    end: () => {
      clearTimeout(timer);
      notice.end(run.id);
    },
  };
}

/**
 * Saves the monitor's value as a file the user chooses; the path where the host gives one. The
 * file holds one value: the key the value had at its first window. An edit that changes it (its
 * key, or a window ending stale) fails the save, and the file is removed as any failed save's.
 * The keys change only when a sync ends, and a window asked after an edit reached the engine is
 * the new value's, so a window counts only when no edit was in flight while it was read (the
 * generation unchanged and synced); otherwise the save waits for the sync, compares the keys and
 * reads the window again.
 */
async function prepareMonitorSave(
  monitor: string,
  title?: string,
  signal?: AbortSignal,
  input?: BmEdge['to'],
  item?: SaveItem
) {
  const v = valueOf(monitor, input);
  if (!v || monitorSaveBlocked(monitor, input)) return null;
  const client = await runtime.ensureClient();
  const keyNow = () => windowValueKey(useEngineStore.getState().keys, v.node, v.port);
  // An item's bytes are read from its range, as if they were the whole value
  const readWindow = async (offset: number, length: number) => {
    const at = (item?.offset ?? 0) + offset;
    const asked = item ? Math.max(0, Math.min(length, item.length - offset)) : length;
    const w = await retrying(
      () => client.request(v.node, v.port, at, asked, { priority: PRIORITY }).result
    );
    return item ? { ...w, size: item.length } : w;
  };
  /** A window read with no edit in flight from its ask to its answer, or null */
  const settledWindow = async (offset: number, length: number) => {
    const asked = client.generation;
    const window = await readWindow(offset, length);
    return client.generation === asked && asked === useEngineStore.getState().synced
      ? window
      : null;
  };
  // The first window names the file's type; it's written first, not read again. Its key is the
  // value's: one taken with no edit in flight, read again if an edit came meanwhile
  await settled(client, signal);
  let key = keyNow();
  let head: Awaited<ReturnType<typeof readWindow>> | null = null;
  for (let n = 0; ; n++) {
    try {
      head = await settledWindow(0, SAVE_CHUNK);
      if (head && keyNow() === key) break;
    } catch (e) {
      if (!stale(e) || n >= RETRIES) throw e;
    }
    if (n >= RETRIES) throw new SaveValueChanged();
    await pause();
    await settled(client, signal);
    key = keyNow();
  }
  const same = () => {
    if (keyNow() !== key) throw new SaveValueChanged();
  };
  const size = head.size;
  const whole = head.bytes.length < SAVE_CHUNK || (size !== null && size <= SAVE_CHUNK);
  const name = suggestedName(title, v.upstream, extensionOf(head.bytes, whole));
  return { client, settledWindow, same, size, bytes: head.bytes, name };
}

export async function monitorSaveName(monitor: string, title?: string): Promise<string> {
  const prepared = await prepareMonitorSave(monitor, title);
  return prepared?.name ?? suggestedName(title, valueOf(monitor)?.upstream, '.bin');
}

export async function saveMonitorData(
  monitor: string,
  input?: BmEdge['to'],
  item?: SaveItem
): Promise<string | null> {
  return (await writeMonitorValue(monitor, undefined, undefined, input, item))?.path ?? null;
}

export async function writeMonitorValue(
  monitor: string,
  title?: string,
  target: (name: string, fill: FillFile, watch?: SaveWatch) => Promise<string | null> = saveBytesAs,
  input?: BmEdge['to'],
  item?: SaveItem
): Promise<{ path: string | null; size: number } | null> {
  const stop = new AbortController();
  const prepared = await prepareMonitorSave(monitor, title, stop.signal, input, item);
  if (!prepared) return null;
  const { client, settledWindow, same, size, bytes, name } = prepared;
  let run: ReturnType<typeof startRun> | null = null;
  let written: number | null = null;
  const finish = (saving: Promise<string | null>) =>
    saving.finally(() => {
      run?.end();
      run = null;
    });
  const saving = target(
    name,
    async (c, file) => {
      // The progress counts from here: after the host's dialog
      run = startRun(size, stop);
      const counted = run;
      written = await copyInChunks(
        async (offset, length) => {
          try {
            for (;;) {
              const window = await settledWindow(offset, length);
              same();
              if (window) return window.bytes;
              await settled(client, stop.signal);
              same();
            }
          } catch (e) {
            throw stale(e) ? new SaveValueChanged() : e;
          }
        },
        async (at, bytes, last) => {
          same();
          await retrying(() => c.fileWrite(file, at, bytes, last));
          counted.wrote(at + bytes.length);
        },
        size,
        bytes,
        SAVE_CHUNK,
        () => stop.signal.aborted
      );
    },
    { signal: stop.signal, copying: (copied, total) => run?.copied(copied, total) }
  );
  try {
    const path = await finish(saving);
    return written === null ? null : { path, size: written };
  } catch (e) {
    // The picker's new click goes on with this save: its run ends with it
    if (e instanceof SaveNeedsClick) throw new SaveNeedsClick(e.fileName, () => finish(e.resume()));
    throw e;
  }
}
