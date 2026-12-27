/**
 * The document's chain definitions (bitsmixer-chains.md 2.2, 4.1): every readable version it
 * holds, the base each edit records (2.4), and the unreadable entries, kept as read.
 *
 * - **Read** with the document (`loadRead`); until an edit, the manifest's `chains` are written back
 *   as read.
 * - **An edit** goes through the shared step (`commitDefinition`); the page then moves the
 *   instances (open-chain.ts) and every sheet takes the new catalogue (`catalogueOf`).
 * - **What's kept** is the format's rule (`keptChainEntries`): what the sheets name, each chain's
 *   latest versions, what those hold. The others leave the store (open-chain.ts `settle`), so the
 *   engine drops them too, and the write drops them as well (`chainsForWrite`).
 */
import { create } from 'zustand';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { entryKey, type ChainRead } from '@shared/format/bitsmixer/chains';
import type { BmChain } from '@shared/tools/bitsmixer/client/types';
import type { SheetChains } from '@shared/tools/bitsmixer/projection/sheet';
import { awaitsText, projectDefinition } from '@shared/tools/bitsmixer/projection';
import { loadChainTexts } from '@shared/tools/bitsmixer/projection/inline-data';
import {
  chainReadOf,
  versionKey,
  type ChainBase,
  type ChainMove,
  type ChainRef,
  type ChainVersions,
} from '@shared/tools/bitsmixer/chain-edit';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { builtInVersions } from './builtin-versions';

export interface ChainsState extends ChainVersions {
  versions: ChainDoc[];
  bases: Record<string, ChainBase>;
  /** Entries this build can't read, written back as they were */
  unreadable: unknown[];
  /** An edit was made: the manifest's `chains` are the store's from now on */
  edited: boolean;
  /**
   * The versions another version of their id replaced in this session (by `versionKey`, with the
   * hash that replaced them), and that no change made again since: what nothing uses of them goes,
   * though no history names them (an edit records its base, never the steps between)
   */
  superseded: ReadonlyMap<string, string>;
  /** A commit's moves: each `from` another version replaced is superseded, each `to` is current */
  supersede(moves: readonly ChainMove[]): void;
  /** Bumped by every change of the versions (what reads the catalogue listens to it) */
  revision: number;

  loadRead(read: ChainRead): void;
  /** The versions after an edit, a copy or a new chain */
  setVersions(state: ChainVersions): void;
  /** Only these versions stay (what the document keeps: open-chain.ts `settle`) */
  keepOnly(kept: readonly ChainDoc[]): void;
  /**
   * A source's version taken in place of a version: *Keep it here* of that version and of the ones
   * in its history, pruned by this session's edits, is forgotten, so an edit back to one of them is
   * a change here again. Another lineage of the chain keeps its own
   */
  forgetKept(id: string, hashes: readonly string[]): void;
  /**
   * What the store still holds of a chain deleted from the document: its unreadable entries, its
   * remembered *Keep it here* entries and what its versions superseded all go
   */
  forgetChain(id: string): void;
  /** Entries of copied nodes' chains that this build can't read, unless the document has them */
  addUnreadable(entries: readonly unknown[]): void;
  reset(): void;
}

const EMPTY = {
  versions: [],
  bases: {},
  unreadable: [],
  remembered: new Map<string, ChainBase>(),
  edited: false,
  superseded: new Map<string, string>() as ReadonlyMap<string, string>,
};

export const useChainsStore = create<ChainsState>()((set, get) => ({
  ...EMPTY,
  revision: 0,

  loadRead(read) {
    const versions: ChainDoc[] = [];
    const unreadable: unknown[] = [];
    for (const entry of read.entries) {
      if ('definition' in entry) {
        if (!versions.some(v => versionKey(v) === versionKey(entry.definition)))
          versions.push(entry.definition);
      } else unreadable.push(entry.raw);
    }
    set({
      versions,
      bases: {},
      unreadable,
      remembered: new Map(),
      edited: false,
      superseded: new Map(),
      revision: get().revision + 1,
    });
  },

  setVersions({ versions, bases }) {
    set({
      versions: [...versions],
      bases: { ...bases },
      edited: true,
      revision: get().revision + 1,
    });
  },

  supersede(moves) {
    const superseded = new Map(get().superseded);
    for (const m of moves)
      if (m.to.hash !== m.from.hash) superseded.set(versionKey(m.from), m.to.hash);
    // A version made again (an edit back to its hash) is current, whatever replaced it before
    for (const m of moves) superseded.delete(versionKey(m.to));
    set({ superseded });
  },

  keepOnly(kept) {
    const keys = new Set(kept.map(versionKey));
    const bases = { ...get().bases };
    for (const key of Object.keys(bases)) if (!keys.has(key)) delete bases[key];
    const remembered = new Map(get().remembered);
    for (const version of get().versions) {
      if (version.keptHere && !keys.has(versionKey(version)))
        remembered.set(versionKey(version), { hash: version.hash, history: version.history });
    }
    set({
      remembered,
      versions: get().versions.filter(v => keys.has(versionKey(v))),
      bases,
      edited: true,
      revision: get().revision + 1,
    });
  },

  forgetKept(id, hashes) {
    const remembered = new Map(get().remembered);
    for (const hash of hashes) remembered.delete(versionKey({ id, hash }));
    if (remembered.size !== get().remembered?.size) set({ remembered });
  },

  forgetChain(id) {
    const ofId = (key: string) => key.startsWith(`${id} `);
    const remembered = new Map([...(get().remembered ?? [])].filter(([k]) => !ofId(k)));
    const superseded = new Map([...get().superseded].filter(([k]) => !ofId(k)));
    const unreadable = get().unreadable.filter(raw => (raw as { id?: unknown } | null)?.id !== id);
    set({ remembered, superseded, unreadable, edited: true, revision: get().revision + 1 });
  },

  addUnreadable(entries) {
    const have = new Set(get().unreadable.map(entryKey));
    const missing = entries.filter(raw => !have.has(entryKey(raw)));
    if (!missing.length) return;
    const unreadable = [...get().unreadable, ...missing];
    set({ unreadable, edited: true, revision: get().revision + 1 });
  },

  reset() {
    set({ ...EMPTY, revision: get().revision + 1 });
  },
}));

/** The ids of the chains the document holds, those this build can't read too */
export function heldChainIds(): Set<string> {
  const { versions, unreadable } = useChainsStore.getState();
  const unread = unreadable.map(raw => (raw as { id?: unknown } | null)?.id);
  return new Set([...versions.map(v => v.id), ...unread].filter(id => typeof id === 'string'));
}

/** Every version of a chain leaves the document: the caller has seen that nothing uses it */
export function dropChain(id: string): void {
  const store = useChainsStore.getState();
  store.keepOnly(store.versions.filter(v => v.id !== id));
  store.forgetChain(id);
}

/** The versions a nested chain is found among: the document's, then the built-in ones */
export function chainPool(): ChainDoc[] {
  return [...useChainsStore.getState().versions, ...builtInVersions().values()];
}

export function versionOf(ref: ChainRef): ChainDoc | undefined {
  return useChainsStore.getState().versions.find(v => versionKey(v) === versionKey(ref));
}

const projected = new WeakMap<ChainDoc, BmChain>();

/**
 * What gives every sheet its catalogue again (open-chain.ts) once the tables are here that a
 * chain's text waited for. Who brings chains into the page loads them before (`loadChainTexts`);
 * this is for what comes at once
 */
let textsHere = (): void => undefined;

export function onTextsHere(fn: () => void): void {
  textsHere = fn;
}

let lastCatalogue: { versions: readonly ChainDoc[]; catalogue: SheetChains | undefined } | null =
  null;

export function catalogueOf(versions: readonly ChainDoc[]): SheetChains | undefined {
  // The same versions give the same catalogue object, so a sheet that has it sees no change
  if (lastCatalogue?.versions === versions) return lastCatalogue.catalogue;
  const catalogue = buildCatalogue(versions);
  void loadChainTexts(versions)?.then(() => {
    // Even when they didn't load: the next one who asks tries again
    if (lastCatalogue?.catalogue === catalogue) lastCatalogue = null;
    if (!Object.values(catalogue?.graph ?? {}).some(awaitsText)) textsHere();
  });
  lastCatalogue = { versions, catalogue };
  return catalogue;
}

/** Every version's engine form by hash, and its name: what every sheet resolves instances with */
function buildCatalogue(versions: readonly ChainDoc[]): SheetChains | undefined {
  if (!versions.length) return undefined;
  const read = chainReadOf(versions);
  const graph: Record<string, BmChain> = {};
  const names: Record<string, string> = {};
  for (const v of versions) {
    let chain = projected.get(v);
    if (!chain) {
      chain = projectDefinition(v, read, specOf);
      if (!awaitsText(chain)) projected.set(v, chain);
    }
    graph[v.hash] = chain;
    names[v.hash] = v.card.name;
  }
  return { graph, names };
}

/** The manifest's `chains`: as read until an edit, then the store's versions and what it can't read */
export function chainsForManifest(read: unknown[] | undefined): unknown[] | undefined {
  const s = useChainsStore.getState();
  if (!s.edited) return read;
  const all = [...s.versions, ...s.unreadable];
  return all.length ? all : undefined;
}
