/**
 * A monitor's Save the data as a file… (save-value.ts): the value wired into it, written by the
 * engine a stretch at a time into the file the host opened (`saveBytesAs`, the sources' save path).
 * A save running longer than about a second shows its progress in a quiet notice along the canvas's
 * bottom (save-notice.tsx), with a Cancel; one that fails or is cancelled says why there, and
 * whether the partial file was removed. A save asked in another window (the sidebar's) opens that
 * window's picker and is told there. A cancel of the host's dialog says nothing. A web picker that
 * wants a new click (the click that asked was too long ago) is offered there as "Ready to save",
 * its Save… going on with the same save.
 */
import { create } from 'zustand';
import i18n from 'i18next';
import { focusedWindow } from '@ui/owner-window';
import { sameItems } from '@shared/utils/same-items';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { errorKind, errorText } from '@shared/tools/bitsmixer/ops';
import { windowValueKey } from '@/bitsmixer/engine/value-keys';
import { runtime } from '@/bitsmixer/engine/runtime';
import { docErrorText } from '@/bitsmixer/features/document/document-errors';
import {
  saveBytesAs,
  SaveFailed,
  SaveNeedsClick,
  type FillFile,
  type SaveWatch,
} from '@/bitsmixer/features/document/links';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { outputRead } from '@/bitsmixer/features/nodes/use-wired-source';
import { coversInto, isViewShown, mayBeSaved } from '@/bitsmixer/features/secrets/covers';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { wireIsEmpty } from '@/bitsmixer/stores/ports';
import {
  isNamedChainOutput,
  outputTypeOf,
  wiredPort,
  wiredSource,
} from '@shared/tools/bitsmixer/edit/wires';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { isList, itemOf } from '@shared/tools/bitsmixer/list-types';
import { imageOpId, viewItemId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { givenName } from '@shared/tools/bitsmixer/projection/node-names';
import { MONITOR_IN, type BmEdge, type BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { extensionOf, suggestedName } from '@shared/tools/bitsmixer/save-name';
import {
  SAVE_CHUNK,
  saveBlocked,
  SaveCancelled,
  SaveValueChanged,
  writeInStretches,
  type SaveBlocked,
} from './save-value';
import { retrying, steadyReads } from './steady-reads';
import { saveNoticeOf, type SaveOffer, type SaveRun } from './save-notice-store';

const PRIORITY = 3;
/** A save's progress shows once it has run this long */
export const PROGRESS_AFTER_MS = 1000;

/**
 * A failed save in words: "The data wasn’t saved: …" with the engine's words for its error (the
 * host's or the browser's otherwise), and what became of the file it was writing. `stopped`: of a
 * list's files, how many are written and which one failed
 */
export function saveFailureText(
  error: unknown,
  stopped?: { written: number; total: number; at?: string }
): string {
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
  const said = stopped
    ? i18n.t(`tools.bitsmixer.nodes.save.folder.${stopped.at ? 'stoppedAt' : 'stoppedWhy'}`, {
        ...stopped,
        why,
      })
    : i18n.t('tools.bitsmixer.nodes.menu.save.notSaved', { why });
  // A sentence ends before the file's: the reason's own stop, else one added
  const text = /[.!?…]$/.test(said) ? said : `${said}.`;
  const told = [text];
  const partial = failed?.partial;
  const left = failed?.left;
  if (partial === 'removed') told.push(i18n.t('tools.bitsmixer.nodes.menu.save.partialRemoved'));
  if (partial === 'kept' && !left) told.push(i18n.t('tools.bitsmixer.nodes.menu.save.partialKept'));
  if (partial === 'untouched')
    told.push(i18n.t('tools.bitsmixer.nodes.menu.save.partialUntouched'));
  if (left) told.push(i18n.t('tools.bitsmixer.nodes.menu.save.partialLeft', { path: left }));
  return told.join(' ');
}

/** What's shown: the document, its tab and the definitions open over it (node ids repeat) */
function shownView(): unknown[] {
  return [
    useDocStore.getState().docId,
    useSheetsStore.getState().activeId,
    useOpenChain.getState().levels,
  ];
}

/**
 * Keeps an offer while what it was made for is still shown: the same document, tab and
 * definition, and the same value (`value`'s items, compared as they were when it was offered).
 * Anything else drops it: its save would write a value or a node the user no longer sees
 */
function watchOffer(offer: SaveOffer, value: () => readonly unknown[], win: Window): void {
  const view = shownView();
  const was = value();
  const stores = new Set([
    useEngineStore,
    useSheetsStore,
    useDocStore,
    useOpenChain,
    useSourceStore,
    saveNoticeOf(win),
    // Its window closed, the offer is the page's
    saveNoticeOf(window),
  ]);
  const offs = [...stores].map(store => store.subscribe(check));
  function check() {
    if (saveNoticeOf(win).getState().offer !== offer) {
      for (const off of offs) off();
      return;
    }
    if (!sameItems(shownView(), view) || !sameItems(value(), was))
      saveNoticeOf(win).setState({ offer: null });
  }
}

/**
 * Ends a save's run in the notice: a failure said there; a picker that wants a new click offered
 * there as "Ready to save", whose Save… goes on with the same save, until what `value` gives
 * changes or another sheet or document is shown. A save starting puts away what an earlier one
 * said, as a run does. The notice is that of the window the save was asked in: the one focused at
 * the call, which is the press's own
 */
export function settleSave(
  saving: Promise<unknown>,
  value: () => readonly unknown[] = () => [],
  win: Window = focusedWindow()
) {
  saveNoticeOf(win).setState({ failed: null, offer: null });
  saving.catch((error: unknown) => {
    const notice = saveNoticeOf(win).getState();
    if (error instanceof SaveNeedsClick) {
      const offer: SaveOffer = {
        name: error.fileName,
        save: () => {
          saveNoticeOf(win).setState({ offer: null });
          settleSave(error.resume(), value, win);
        },
      };
      notice.offerSave(offer);
      watchOffer(offer, value, win);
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

/** A view's own text, of what it shows: a covered value's is asked for as the value is */
async function saveOwnText(monitor: string, text: MonitorText): Promise<string | null> {
  const isReport = useSheetStore.getState().nodes.some(isReportOf(monitor));
  if (!isReport && !(await mayBeSaved(coversInto(monitor)))) return null;
  return saveMonitorText(text);
}

/** A report writes a covered value as such, so its text has none */
const isReportOf = (monitor: string) => (n: BmUiNode) =>
  n.id === monitor && n.kind === 'monitor.report';

/** The menu's entry: the save, its failure shown rather than lost; its offer the value's */
export function saveMonitorDataFromMenu(
  monitor: string,
  input?: BmEdge['to'],
  item?: SaveItem
): void {
  const text = useMonitorTexts.getState().texts[monitor];
  if (text) {
    if (text.pieces) settleSave(saveOwnText(monitor, text));
    return;
  }
  settleSave(saveMonitorData(monitor, input, item), () => {
    const v = valueOf(monitor, input);
    return [v ? windowValueKey(useEngineStore.getState().keys, v.node, v.port) : null];
  });
}

interface MonitorValue {
  type: string;
  endPort: string;
  /** An image: where its PNG is, which is what's written */
  png?: string;
  /** The engine's node and port of the value */
  node: string;
  port: string | undefined;
  /** The title of the node the value comes from (through reroutes): the name a save suggests */
  upstream: string;
  missing: boolean;
}

/** Where the PNG is of what a view shows: an image, or the item of a list of them */
function pngOf(monitor: string, type: string, node: string, port: string): { png?: string } {
  if (type === 'image') return { png: imageOpId('png', node, port) };
  return itemOf(type) === 'image' ? { png: imageOpId('png', viewItemId(monitor), 'out') } : {};
}

export function valueOf(monitor: string, input?: BmEdge['to']): MonitorValue | null {
  const s = useSheetStore.getState();
  if (input) {
    const wire = wiredSource(s, input);
    const edge = s.edges.find(e => e.to.node === input.node && e.to.port === input.port);
    if (!wire || !edge) return null;
    return {
      node: wire.resultId,
      type: wire.type,
      endPort: wire.port,
      port: wire.first ? undefined : wire.port,
      upstream: nodeTitle(s.nodes.find(n => n.id === edge.from.node)),
      missing: wireIsEmpty(s, input),
      ...pngOf(monitor, wire.type, wire.resultId, wire.port),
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
    type: outputTypeOf(s, e.from),
    endPort: end.port,
    node: end.node,
    port: wiredPort(s, e.to),
    ...pngOf(monitor, outputTypeOf(s, e.from), end.node, end.port),
    upstream: nodeTitle(from),
    missing: wireIsEmpty(s, e.to),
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

/**
 * Why the monitor's save is greyed now, or null. An output that failed beside its node's first
 * isn't known here (`useMonitorSaveBlocked` asks for it): its save fails with its error
 */
export function monitorSaveBlocked(monitor: string, input?: BmEdge['to']): SaveBlocked {
  const text = useMonitorTexts.getState().texts[monitor];
  if (text) return text.pieces ? null : 'noValue';
  const v = blockedValue(monitor, input);
  // Asked at each change of each view: with nothing covered, the first question ends it
  if (!isViewShown(monitor) && savesWhatItShows(monitor, v)) return 'covered';
  const engine = useEngineStore.getState();
  return saveBlocked({
    wired: v !== null,
    missingInput: v?.missing ?? false,
    cancelled: v ? engine.cancelled[v.node] === true : false,
    failed: v ? stripFailed(v) : false,
  });
}

/** Whether a view's file is made by the view itself, from a diff's lines or a list's item: none while it's covered */
function savesWhatItShows(monitor: string, v: MonitorValue | null): boolean {
  const kind = useSheetStore.getState().nodes.find(n => n.id === monitor)?.kind;
  if (kind === 'monitor.save' || kind === 'monitor.report') return false;
  return kind === 'monitor.diff' || (v !== null && isList(v.type));
}

/** Whether the strip of the value's node says that the value failed */
function stripFailed({ node, port }: MonitorValue): boolean {
  const engine = useEngineStore.getState();
  const chainOutput = isNamedChainOutput(useSheetStore.getState(), node, port);
  const error = engine.results[node]?.error;
  if (!error || errorKind(error.key) === 'covered') return false;
  return outputRead(chainOutput, engine, node, port) === 'strip';
}

/** The output the monitor's save writes, as [its node, its port] in JSON; '' when it writes none */
export function savedOutput(monitor: string, input?: BmEdge['to']): string {
  if (useMonitorTexts.getState().texts[monitor]) return '';
  const v = blockedValue(monitor, input);
  return v ? JSON.stringify([v.node, v.port]) : '';
}

let runsMade = 0;

/**
 * A save followed in its window's notice from its first bytes on (`startRun`): `saving` gives what
 * it's given on to what writes the file
 */
export async function followSave(
  saving: (watch: SaveWatch) => Promise<string | null>,
  win: Window = focusedWindow(),
  stop = new AbortController()
): Promise<string | null> {
  let run: ReturnType<typeof startRun> | null = null;
  const finish = (ending: Promise<string | null>) =>
    ending.finally(() => {
      run?.end();
      run = null;
    });
  const watch: SaveWatch = {
    win,
    signal: stop.signal,
    filling: (written, total) => (run ??= startRun(total, stop, win)).wrote(written),
    copying: (copied, total) => run?.copied(copied, total),
  };
  try {
    return await finish(saving(watch));
  } catch (e) {
    // The picker's new click goes on with this save: its run ends with it
    if (e instanceof SaveNeedsClick) throw new SaveNeedsClick(e.fileName, () => finish(e.resume()));
    throw e;
  }
}

/** A save's run in its window's notice: shown after a second, its Cancel stopping the save */
export function startRun(total: number | null, stop: AbortController, win: Window, files = false) {
  const put = () => saveNoticeOf(win).getState().put(current);
  const run: SaveRun = {
    id: ++runsMade,
    stage: 'fill',
    ...(files ? { files } : {}),
    written: 0,
    total,
    shown: false,
    cancel: () => {
      stop.abort(new SaveCancelled());
      void runtime
        .ensureClient()
        .then(client => client.enforceCancels())
        .catch(() => undefined);
    },
  };
  let current = run;
  put();
  const timer = setTimeout(() => {
    current = { ...current, shown: true };
    put();
  }, PROGRESS_AFTER_MS);
  return {
    wrote: (written: number) => {
      current = { ...current, written };
      put();
    },
    copied: (written: number, total: number) => {
      current = {
        ...current,
        stage: 'copy',
        written: current.stage === 'copy' ? Math.max(current.written, written) : written,
        total,
      };
      put();
    },
    end: () => {
      clearTimeout(timer);
      saveNoticeOf(win).getState().end(run.id);
    },
  };
}

/**
 * The name a save suggests first: the view's own. One input of several saved by itself (`input`, a
 * Report's slot) is one part of what the view shows, so it's named by its own node
 */
function ownName(monitor: string, input?: BmEdge['to']): string | undefined {
  const view = input ? undefined : useSheetStore.getState().nodes.find(n => n.id === monitor);
  return view && givenName(view);
}

/**
 * Saves the monitor's value as a file the user chooses; the path where the host gives one. The
 * file holds one value, the one its first window was read from (steady-reads.ts): an edit that
 * changes it fails the save, and the file is removed as any failed save's.
 */
async function prepareMonitorSave(
  monitor: string,
  title?: string,
  signal?: AbortSignal,
  input?: BmEdge['to'],
  listItem?: SaveItem
) {
  const wired = valueOf(monitor, input);
  if (!wired || monitorSaveBlocked(monitor, input)) return null;
  const v = wired.png ? { ...wired, node: wired.png, port: undefined } : wired;
  // An image's PNG is of the item already
  const item = wired.png ? undefined : listItem;
  const shown = coversInto(monitor, input);
  if (!(await mayBeSaved(shown))) return null;
  const client = await runtime.ensureClient({ now: true, shown });
  const keyNow = () => windowValueKey(useEngineStore.getState().keys, v.node, v.port);
  // An item's bytes are read from its range, as if they were the whole value
  const readWindow = async (offset: number, length: number) => {
    const at = (item?.offset ?? 0) + offset;
    const asked = item ? Math.max(0, Math.min(length, item.length - offset)) : length;
    const w = await client.request(v.node, v.port, at, asked, { priority: PRIORITY }).result;
    return item ? { ...w, size: item.length } : w;
  };
  const steady = steadyReads(client, keyNow, { signal });
  // The first window names the file's type: the only bytes of the value the page reads
  const head = await steady.first(() => readWindow(0, SAVE_CHUNK));
  const size = head.size;
  const whole = head.bytes.length < SAVE_CHUNK || (size !== null && size <= SAVE_CHUNK);
  const own = title ?? ownName(monitor, input);
  const name = suggestedName(own, v.upstream, extensionOf(head.bytes, whole));
  return { from: v, base: item?.offset ?? 0, steady, size, name, shown };
}

export async function monitorSaveName(monitor: string, title?: string): Promise<string> {
  // The name's type is read from the value
  const prepared = coversInto(monitor).length ? null : await prepareMonitorSave(monitor, title);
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
  // The press's window: taken before anything is waited for
  const win = focusedWindow();
  const stop = new AbortController();
  const prepared = await prepareMonitorSave(monitor, title, stop.signal, input, item);
  if (!prepared) return null;
  const { from, base, steady, size, name, shown } = prepared;
  let written: number | null = null;
  const fill =
    (watch: SaveWatch): FillFile =>
    async (c, file) => {
      // The progress counts from here: after the host's dialog
      watch.filling?.(0, size);
      const write = async (at: number, length: number, last: boolean) => {
        stop.signal.throwIfAborted();
        const offset = base + at;
        const into = { file, at, last };
        const options = { priority: PRIORITY, signal: stop.signal, shown };
        return c.writeValue(from.node, from.port, offset, length, into, options);
      };
      try {
        written = await writeInStretches(
          async (at, length, last) => {
            if (!last) return (await steady.next(() => write(at, length, false))).written;
            steady.same();
            return (await retrying(() => write(at, 0, true))).written;
          },
          size,
          sofar => watch.filling?.(sofar, size)
        );
      } catch (e) {
        // However the engine's answer to the cancel reads
        throw stop.signal.aborted ? stop.signal.reason : e;
      }
    };
  const path = await followSave(watch => target(name, fill(watch), watch), win, stop);
  return written === null ? null : { path, size: written };
}
