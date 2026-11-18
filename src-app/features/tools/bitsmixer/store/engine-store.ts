/**
 * What the engine says about each node (UI.md, "Status and results"): its status from the
 * engine's events (state, progress, error, cut), its result strip (the size and the first bytes,
 * from one 64 KB window), and whether the user cancelled it. Kept apart from the sheet so a
 * status event re-renders only the nodes whose status changed: unchanged entries keep their
 * identity.
 */
import { create } from 'zustand';
import type { BmErrorInfo, BmNodeState, BmNodeStatus } from '@shared/bitsmixer/client/types';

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
}

/** Why there's no engine on the sheet (the sheet says so once, discreetly) */
export type EngineProblem =
  /** No engine in this build or host */
  | { kind: 'unavailable'; message: string }
  /** The engine stopped twice in a row without a result between: restarts aren't helping */
  | { kind: 'failing'; reason: string };

export interface EngineState {
  status: Record<string, BmNodeStatus>;
  results: Record<string, StripResult>;
  /** Nodes the user cancelled (and those waiting on them): no new requests until Run */
  cancelled: Record<string, true>;
  /** When each node's current run started (performance.now()), for the 300 ms rule (4.5) */
  runningSince: Record<string, number>;
  problem: EngineProblem | null;
  /** The engine's bytes on disk (its store's spill), from `stats` while work goes on */
  spilledBytes: number;
  generation: number;
  /**
   * The generation the engine had when the sheet last synced (the runtime's refreshAll): a value
   * can change only when this does
   */
  synced: number;

  setSynced(generation: number): void;
  mergeStatus(nodes: Record<string, BmNodeStatus>, generation: number): void;
  setResult(id: string, result: StripResult | null): void;
  setCancelled(ids: string[], cancelled: boolean): void;
  setProblem(problem: EngineProblem | null): void;
  setSpilled(bytes: number): void;
  /** Forgets nodes the sheet no longer has */
  prune(ids: ReadonlySet<string>): void;
  reset(): void;
}

const EMPTY = {
  status: {},
  results: {},
  cancelled: {},
  runningSince: {},
  problem: null,
  spilledBytes: 0,
  generation: 0,
  synced: 0,
};

function sameStatus(a: BmNodeStatus | undefined, b: BmNodeStatus): boolean {
  return a !== undefined && JSON.stringify(a) === JSON.stringify(b);
}

function pick<T>(record: Record<string, T>, keep: ReadonlySet<string>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(record)) if (keep.has(k)) out[k] = v;
  return out;
}

export const useEngineStore = create<EngineState>()((set, get) => ({
  ...EMPTY,

  setSynced(synced) {
    if (synced !== get().synced) set({ synced });
  },

  mergeStatus(nodes, generation) {
    const { status, runningSince } = get();
    let nextStatus: Record<string, BmNodeStatus> | null = null;
    let nextSince: Record<string, number> | null = null;
    const now = performance.now();
    for (const [id, s] of Object.entries(nodes)) {
      if (sameStatus(status[id], s)) continue;
      nextStatus ??= { ...status };
      nextStatus[id] = s;
      const wasRunning = status[id]?.state === 'running';
      if (s.state === 'running' && !wasRunning) {
        nextSince ??= { ...runningSince };
        nextSince[id] = now;
      } else if (s.state !== 'running' && runningSince[id] !== undefined) {
        nextSince ??= { ...runningSince };
        delete nextSince[id];
      }
    }
    if (nextStatus || generation !== get().generation) {
      set({
        ...(nextStatus ? { status: nextStatus } : {}),
        ...(nextSince ? { runningSince: nextSince } : {}),
        generation,
      });
    }
  },

  setResult(id, result) {
    const results = { ...get().results };
    if (result) results[id] = result;
    else delete results[id];
    set({ results });
  },

  setCancelled(ids, cancelled) {
    const next = { ...get().cancelled };
    for (const id of ids) {
      if (cancelled) next[id] = true;
      else delete next[id];
    }
    set({ cancelled: next });
  },

  setProblem(problem) {
    if (JSON.stringify(problem) !== JSON.stringify(get().problem)) set({ problem });
  },

  setSpilled(spilledBytes) {
    if (spilledBytes !== get().spilledBytes) set({ spilledBytes });
  },

  prune(ids) {
    const s = get();
    set({
      status: pick(s.status, ids),
      results: pick(s.results, ids),
      cancelled: pick(s.cancelled, ids),
      runningSince: pick(s.runningSince, ids),
    });
  },

  reset() {
    set({ ...EMPTY });
  },
}));
