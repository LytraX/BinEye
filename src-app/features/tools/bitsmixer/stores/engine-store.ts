/**
 * What the engine says about each node (UI.md, "Status and results"): its status from the
 * engine's events (state, progress, error, cut), its result strip (the size and the first bytes,
 * from one 64 KB window), and whether the user cancelled it. Kept apart from the sheet so a
 * status event re-renders only the nodes whose status changed: unchanged entries keep their
 * identity.
 */
import { windowValueKey } from '@/bitsmixer/engine/value-keys';
import { create } from 'zustand';
import { OLD_RESULT_MS, OldResults, STALE_MS } from './old-results';
import type { FormatDetection } from '@shared/format/detection/types';
import type {
  BmErrorInfo,
  BmNodeState,
  BmNodeStatus,
  BmLiftFacts,
  BmRepeatFacts,
} from '@shared/tools/bitsmixer/client/types';

/** A node's result strip: what one 64 KB window at offset 0 gave */
export interface StripResult {
  /** The first bytes (up to 16) */
  head: Uint8Array;
  /** The value's size once it's complete, else null (a prefix so far) */
  size: number | null;
  /** How many bytes of the value are known (the window's length while a prefix) */
  known: number;
  state: BmNodeState;
  cut?: { limit: string; value: string };
  /** The node gave no value: its error (or the error upstream that stopped it) */
  error?: BmErrorInfo;
  /** A repeating node's passes, as the value came */
  repeat?: BmRepeatFacts;
  /** A node run per item: its items, as the value came */
  lift?: BmLiftFacts;
  formats?: FormatDetection;
  /** The node's value key when it was asked (`keys`): a reply of the same key and content is
   * the value already shown, and keeps this object */
  key?: string;
}

/** Why there's no engine on the sheet (the sheet says so once, discreetly) */
export type EngineProblem =
  | { kind: 'load'; message: string }
  /** No engine in this build or host; `offline`: the web, offline with no .wasm kept yet */
  | { kind: 'unavailable'; message: string; offline?: boolean }
  /**
   * Each engine ends at the same work, which waits: at these nodes by their engine ids, or at the graph
   * as it's sent (`graph`)
   */
  | { kind: 'failing'; reason: string; nodes: readonly string[]; graph: boolean };

/** Whether the rest of the sheet still has its results: one or more of its nodes end the engine */
export const isAboutNodes = (problem: EngineProblem): boolean =>
  problem.kind === 'failing' && !problem.graph;

export interface EngineState {
  status: Record<string, BmNodeStatus>;
  results: Record<string, StripResult>;
  /** The nodes whose result is of older inputs and shown as old, until it goes or they have another one */
  aged: Record<string, true>;
  /** The nodes whose result went as it was of older inputs, until they have another one */
  late: Record<string, true>;
  /** Nodes the user cancelled (and those waiting on them): no new requests until Run */
  cancelled: Record<string, true>;
  /** When each node's current run started (performance.now()), for the 300 ms rule (4.5) */
  runningSince: Record<string, number>;
  /** When each node last said it was running: a fused run's nodes take turns, so a run lasts
   * until a final state or a second without running (`inRun`) */
  runningSeen: Record<string, number>;
  /**
   * The covered outputs of each node, by port, with the secrets' nodes each is made with: the
   * engine's word for it, kept apart from `status`, which goes when a run ends or a sheet changes
   */
  covered: Covered;
  problem: EngineProblem | null;
  /** The engine's bytes on disk (its store's spill), from `stats` while work goes on */
  spilledBytes: number;
  generation: number;
  /**
   * The generation the engine had when the sheet last synced (the runtime's refreshAll): a value
   * can change only when this does, or when the engine restarted, which counts anew
   */
  synced: number;
  /**
   * Each engine node's value key as of the last sync (`value-keys.ts`): a node's
   * value can change only when its key does, so what reads a node's value asks again on its key,
   * not on `synced` (an edit elsewhere changes nothing a node shows)
   */
  keys: Record<string, string>;
  /**
   * Bumped each time the graph's sync has nothing more to send, a change that came to nothing and
   * a refused edit included (when `synced` doesn't move)
   */
  settled: number;
  /** The hidden probe nodes whose last edit the engine refused, with why, as of `settled` */
  refusedProbes: Record<string, BmErrorInfo>;

  setSynced(generation: number): void;
  /** The sync has nothing more to send; these probes' edits were refused */
  settle(refusedProbes: Record<string, BmErrorInfo>): void;
  /** The keys of a sync: an unchanged node's entry, and the map when nothing changed, stay */
  setKeys(keys: Record<string, string>): void;
  /** `working`: the cancelled nodes that work for one behind them (cancellations.ts) */
  mergeStatus(
    nodes: Record<string, BmNodeStatus>,
    generation: number,
    working?: ReadonlySet<string>
  ): void;
  /** What the engine said is covered of these nodes; `isAll`: they are all it has */
  setCovered(nodes: Record<string, BmNodeStatus>, isAll?: boolean): void;
  setResult(id: string, result: StripResult | null): void;
  /**
   * These nodes' results are of older inputs: they're shown as old, and go later. A result does both by itself
   * after its node has another key (old-results.ts)
   */
  ageOld(ids: readonly string[]): void;
  /** They go, and an error that the engine said of them */
  dropOld(ids: readonly string[]): void;
  /** What `changes` does to the store, as one change of it: subscribers hear of it once */
  atOnce(changes: () => void): void;
  /** A node's result, also one an `atOnce` under way has set: `results` doesn't have it yet */
  resultOf(id: string): StripResult | undefined;
  setCancelled(ids: string[], cancelled: boolean): void;
  /**
   * These nodes' runs are over, whatever the engine said last: their run start
   * goes, and a status still running or waiting becomes `state` (or goes, when the state isn't
   * known). The page never waits for a later status to end a run that can't be live: a node is busy
   * only while a run of it is.
   */
  endRuns(ids: Iterable<string>, state?: BmNodeState): void;
  /** The engine that ran the nodes went (killed, a cancel past its deadline, a crash): every run
   * it had is over; the next engine says what runs */
  engineGone(): void;
  setProblem(problem: EngineProblem | null): void;
  setSpilled(bytes: number): void;
  /** Forgets nodes the sheet no longer has */
  prune(ids: ReadonlySet<string>): void;
  /** Forgets these nodes' statuses (a run that left the graph): not running, not cancelled */
  clearStatus(ids: readonly string[]): void;
  /** Forgets every node (another sheet is shown: its node ids may be the same) */
  forgetNodes(): void;
  reset(): void;
}

export type Covered = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;

export const NONE_COVERED: Covered = {};

export const coveredIn = (nodes: Record<string, BmNodeStatus>): Covered =>
  Object.fromEntries(
    Object.entries(nodes).flatMap(([id, s]) => (s.covered ? [[id, s.covered]] : []))
  );

const EMPTY = {
  status: {},
  results: {},
  aged: {},
  late: {},
  cancelled: {},
  runningSince: {},
  runningSeen: {},
  covered: NONE_COVERED,
  problem: null,
  spilledBytes: 0,
  generation: 0,
  synced: 0,
  keys: {},
  settled: 0,
  refusedProbes: {},
};

/** A run ends at these states; a node waiting between its turns in a fused run is still in it */
const FINAL_STATES: ReadonlySet<string> = new Set([
  'done',
  'error',
  'cancelled',
  'cut',
  'idle',
  'stale',
  'bypassed',
  'opaque',
]);

/** How long a node may not say "running" and still be in its run */
export const RUN_GRACE_MS = 1000;

/** Whether a node is in a run now: it started, and it said "running" within the grace */
export function inRun(
  s: Pick<EngineState, 'runningSince' | 'runningSeen' | 'status'>,
  id: string,
  now: number
): boolean {
  if (s.runningSince[id] === undefined) return false;
  return s.status[id]?.state === 'running' || now - (s.runningSeen[id] ?? 0) <= RUN_GRACE_MS;
}

function sameStatus(a: BmNodeStatus | undefined, b: BmNodeStatus): boolean {
  return a !== undefined && JSON.stringify(a) === JSON.stringify(b);
}

function pick<T>(record: Record<string, T>, keep: ReadonlySet<string>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(record)) if (keep.has(k)) out[k] = v;
  return out;
}

/**
 * Whether a strip's reply is the result already shown: the same value key, and the same content
 * (a value still coming, or its size found, is new)
 */
export function sameResult(a: StripResult | undefined, b: StripResult): boolean {
  if (!a || a.key === undefined || a.key !== b.key) return false;
  if (a.size !== b.size || a.known !== b.known || a.state !== b.state) return false;
  if (a.head.byteLength !== b.head.byteLength || a.head.some((v, i) => v !== b.head[i])) {
    return false;
  }
  return (
    JSON.stringify([a.cut, a.error, a.repeat, a.formats]) ===
    JSON.stringify([b.cut, b.error, b.repeat, b.formats])
  );
}

/** A node's value key (`EngineState.keys`): changes only when the node's value can */
export function useValueKey(
  id: string | null | undefined,
  port?: string | null
): string | undefined {
  return useEngineStore(s => (id ? windowValueKey(s.keys, id, port) : undefined));
}

export const useEngineStore = create<EngineState>()((write, read) => {
  /** The changes of an `atOnce` under way, not in the store yet */
  let held: Partial<EngineState> | null = null;
  const get = (): EngineState => (held ? { ...read(), ...held } : read());
  /**
   * Of the cancelled nodes, those whose value was there and made again, its bytes having been
   * dropped: the engine says "done" of them although the run didn't end
   */
  const madeAgain = new Set<string>();
  const set = (
    change: Partial<EngineState> | ((state: EngineState) => Partial<EngineState>)
  ): void => {
    if (held) Object.assign(held, typeof change === 'function' ? change(get()) : change);
    else write(change);
  };
  const aging = new OldResults(OLD_RESULT_MS, ids => get().ageOld(ids));
  const going = new OldResults(STALE_MS, ids => get().dropOld(ids));
  const keepOld = (ids: ReadonlySet<string>) => {
    aging.keep(ids);
    going.keep(ids);
  };
  const noteOld = (ids: readonly string[]) => {
    const { results, keys, aged } = get();
    const next = { ...aged };
    for (const id of ids) {
      const key = results[id]?.key;
      const isOld = key !== undefined && keys[id] !== undefined && key !== keys[id];
      aging.note(id, isOld && !aged[id]);
      going.note(id, isOld);
      if (!isOld) delete next[id];
    }
    if (ids.some(id => aged[id] && !next[id])) set({ aged: next });
  };
  return {
    ...EMPTY,

    atOnce(changes) {
      if (held) {
        changes();
        return;
      }
      const all: Partial<EngineState> = (held = {});
      try {
        changes();
      } finally {
        held = null;
        if (Object.keys(all).length) write(all);
      }
    },

    resultOf: id => get().results[id],

    setSynced(synced) {
      if (synced !== get().synced) set({ synced });
    },

    settle(refusedProbes) {
      const prev = get().refusedProbes;
      const same =
        JSON.stringify(Object.entries(prev)) === JSON.stringify(Object.entries(refusedProbes));
      set(s => ({ settled: s.settled + 1, ...(same ? {} : { refusedProbes }) }));
    },

    setKeys(keys) {
      const prev = get().keys;
      const ids = Object.keys(keys);
      const isSame =
        ids.length === Object.keys(prev).length && ids.every(id => prev[id] === keys[id]);
      if (!isSame) set({ keys: { ...keys } });
      // Also with the same keys: a change that was on its way to the engine may have been taken back
      noteOld(Object.keys(get().results));
    },

    mergeStatus(nodes, generation, working) {
      const { status, runningSince, runningSeen, cancelled } = get();
      let nextStatus: Record<string, BmNodeStatus> | null = null;
      let nextSince: Record<string, number> | null = null;
      let nextSeen: Record<string, number> | null = null;
      let nextCancelled: Record<string, true> | null = null;
      const now = performance.now();
      for (const [id, s] of Object.entries(nodes)) {
        const works = working?.has(id) && (s.state === 'running' || s.state === 'waiting');
        if (cancelled[id] && !works) {
          if (s.state !== 'done' && s.state !== 'cut' && s.state !== 'error') continue;
          if (s.state !== 'error' && madeAgain.has(id)) continue;
          nextCancelled ??= { ...cancelled };
          delete nextCancelled[id];
        }
        if (!sameStatus(status[id], s)) {
          nextStatus ??= { ...status };
          nextStatus[id] = s;
        }
        if (s.state === 'running') {
          if (runningSince[id] === undefined) {
            nextSince ??= { ...runningSince };
            nextSince[id] = now;
          }
          nextSeen ??= { ...runningSeen };
          nextSeen[id] = now;
        } else if (
          runningSince[id] !== undefined &&
          (FINAL_STATES.has(s.state) || now - (runningSeen[id] ?? 0) > RUN_GRACE_MS)
        ) {
          nextSince ??= { ...runningSince };
          delete nextSince[id];
        }
      }
      if (nextStatus || nextSince || nextCancelled || generation !== get().generation) {
        set({
          ...(nextStatus ? { status: nextStatus } : {}),
          ...(nextCancelled ? { cancelled: nextCancelled } : {}),
          ...(nextSince ? { runningSince: nextSince } : {}),
          ...(nextSeen ? { runningSeen: nextSeen } : {}),
          generation,
        });
      } else if (nextSeen) {
        // Only the time seen moved: no subscriber reads it to render
        useEngineStore.setState({ runningSeen: nextSeen });
      }
    },

    setCovered(nodes, isAll = false) {
      const { covered } = get();
      const next = isAll ? {} : { ...covered };
      for (const [id, s] of Object.entries(nodes)) {
        if (s.covered) next[id] = s.covered;
        else delete next[id];
      }
      if (JSON.stringify(next) === JSON.stringify(covered)) return;
      set({ covered: Object.keys(next).length ? next : NONE_COVERED });
    },

    setResult(id, result) {
      if (result && sameResult(get().results[id], result)) return;
      const { [id]: wasLate, ...late } = get().late;
      const results = { ...get().results };
      if (result) results[id] = result;
      else delete results[id];
      set(wasLate ? { results, late } : { results });
      noteOld([id]);
    },

    ageOld(ids) {
      const { results } = get();
      const old = ids.filter(id => results[id]);
      if (!old.length) return;
      const since = performance.now() - OLD_RESULT_MS;
      for (const id of old) going.note(id, true, since);
      set({ aged: { ...get().aged, ...Object.fromEntries(old.map(id => [id, true as const])) } });
    },

    dropOld(ids) {
      const results = { ...get().results };
      const status = { ...get().status };
      const aged = { ...get().aged };
      const late = { ...get().late };
      for (const id of ids) {
        late[id] = true;
        delete aged[id];
        delete results[id];
        if (status[id]?.state === 'error') delete status[id];
      }
      set({ results, status, aged, late });
    },

    setCancelled(ids, cancelled) {
      const { status, results, keys } = get();
      const next = { ...get().cancelled };
      for (const id of ids) {
        const shown = results[id];
        const again =
          status[id]?.state === 'running' && shown?.state === 'done' && shown.key === keys[id];
        if (cancelled && again) madeAgain.add(id);
        else if (!cancelled || !next[id]) madeAgain.delete(id);
        if (cancelled) next[id] = true;
        else delete next[id];
      }
      set({ cancelled: next });
    },

    endRuns(ids, state) {
      const { status, runningSince } = get();
      let nextStatus: Record<string, BmNodeStatus> | null = null;
      let nextSince: Record<string, number> | null = null;
      for (const id of ids) {
        if (runningSince[id] !== undefined) {
          nextSince ??= { ...runningSince };
          delete nextSince[id];
        }
        const s = status[id];
        // A cached value can finish without a running event to replace the previous error.
        const recovered = s?.state === 'error' && (state === 'done' || state === 'cut');
        if (s && (s.state === 'running' || s.state === 'waiting' || recovered)) {
          nextStatus ??= { ...status };
          if (state) nextStatus[id] = { state };
          else delete nextStatus[id];
        }
      }
      if (nextStatus || nextSince) {
        set({
          ...(nextStatus ? { status: nextStatus } : {}),
          ...(nextSince ? { runningSince: nextSince } : {}),
        });
      }
    },

    engineGone() {
      const { status, runningSince } = get();
      get().endRuns(new Set([...Object.keys(status), ...Object.keys(runningSince)]));
    },

    setProblem(problem) {
      if (JSON.stringify(problem) !== JSON.stringify(get().problem)) set({ problem });
    },

    setSpilled(spilledBytes) {
      if (spilledBytes !== get().spilledBytes) set({ spilledBytes });
    },

    prune(ids) {
      const s = get();
      const of = [s.status, s.results, s.aged, s.late, s.cancelled, s.runningSince, s.runningSeen];
      // Every change of the sheet comes here, and each change of the store asks all the nodes
      if (of.every(r => Object.keys(r).every(id => ids.has(id)))) return;
      keepOld(ids);
      set({
        status: pick(s.status, ids),
        results: pick(s.results, ids),
        aged: pick(s.aged, ids),
        late: pick(s.late, ids),
        cancelled: pick(s.cancelled, ids),
        runningSince: pick(s.runningSince, ids),
        runningSeen: pick(s.runningSeen, ids),
      });
    },

    clearStatus(ids) {
      const s = get();
      if (!ids.some(id => id in s.status || id in s.cancelled || id in s.runningSince)) return;
      const drop = <T>(r: Record<string, T>) => {
        const next = { ...r };
        for (const id of ids) delete next[id];
        return next;
      };
      set({
        status: drop(s.status),
        cancelled: drop(s.cancelled),
        runningSince: drop(s.runningSince),
        runningSeen: drop(s.runningSeen),
      });
    },

    forgetNodes() {
      keepOld(new Set());
      const none = { status: {}, results: {}, aged: {}, late: {}, cancelled: {}, keys: {} };
      set({ ...none, runningSince: {}, runningSeen: {}, covered: NONE_COVERED });
    },

    reset() {
      keepOld(new Set());
      set({ ...EMPTY });
    },
  };
});
