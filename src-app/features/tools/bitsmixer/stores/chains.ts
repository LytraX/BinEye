/**
 * The document's chain definitions (bitsmixer-chains.md 2.2, 4.1): every readable version it
 * holds, the base each edit records (2.4), and the unreadable entries, kept as read.
 *
 * - **Read** with the document (`loadRead`); until an edit, the manifest's `chains` are written back
 *   as read.
 * - **An edit** goes through the shared step (`commitDefinition`); the page then moves the
 *   instances (open-chain.ts) and every sheet takes the new catalogue (`catalogueOf`).
 * - **Unused versions** leave the store when nothing names them, so the engine drops them too;
 *   the write drops them as well (the format's `chainsForWrite`).
 */
import { create } from 'zustand';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type { ChainRead } from '@shared/format/bitsmixer/chains';
import type { BmChain } from '@shared/tools/bitsmixer/client/types';
import type { SheetChains } from '@shared/tools/bitsmixer/projection/sheet';
import { projectDefinition } from '@shared/tools/bitsmixer/projection';
import {
  chainReadOf,
  unusedVersions,
  versionKey,
  type ChainBase,
  type ChainRef,
  type ChainVersions,
} from '@shared/tools/bitsmixer/chain-edit';
import { specOf } from '@/bitsmixer/engine/ops';

export interface ChainsState extends ChainVersions {
  versions: ChainDoc[];
  bases: Record<string, ChainBase>;
  /** Entries this build can't read, written back as they were */
  unreadable: unknown[];
  /** An edit was made: the manifest's `chains` are the store's from now on */
  edited: boolean;
  /** Bumped by every change of the versions (what reads the catalogue listens to it) */
  revision: number;

  loadRead(read: ChainRead): void;
  /** The versions after an edit, a copy or a new chain */
  setVersions(state: ChainVersions): void;
  /** Versions nothing names any more go (`roots`: every instance of every sheet) */
  prune(roots: Iterable<ChainRef>, keep?: Iterable<ChainRef>): void;
  reset(): void;
}

const EMPTY = { versions: [], bases: {}, unreadable: [], edited: false };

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
    set({ versions, bases: {}, unreadable, edited: false, revision: get().revision + 1 });
  },

  setVersions({ versions, bases }) {
    set({
      versions: [...versions],
      bases: { ...bases },
      edited: true,
      revision: get().revision + 1,
    });
  },

  prune(roots, keep = []) {
    const gone = unusedVersions(get().versions, roots, keep);
    if (!gone.length) return;
    const drop = new Set(gone.map(versionKey));
    const bases = { ...get().bases };
    for (const key of drop) delete bases[key];
    set({
      versions: get().versions.filter(v => !drop.has(versionKey(v))),
      bases,
      edited: true,
      revision: get().revision + 1,
    });
  },

  reset() {
    set({ ...EMPTY, revision: get().revision + 1 });
  },
}));

export function versionOf(ref: ChainRef): ChainDoc | undefined {
  return useChainsStore.getState().versions.find(v => versionKey(v) === versionKey(ref));
}

const projected = new WeakMap<ChainDoc, BmChain>();

/** Every version's engine form by hash, and its name: what every sheet resolves instances with */
export function catalogueOf(versions: readonly ChainDoc[]): SheetChains | undefined {
  if (!versions.length) return undefined;
  const read = chainReadOf(versions);
  const graph: Record<string, BmChain> = {};
  const names: Record<string, string> = {};
  for (const v of versions) {
    let chain = projected.get(v);
    if (!chain) {
      chain = projectDefinition(v, read, specOf);
      projected.set(v, chain);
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
