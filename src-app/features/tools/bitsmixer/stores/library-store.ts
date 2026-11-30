/**
 * The chain library as the page knows it (bitsmixer-chains.md 2.3, 2.6): its entries, read when the
 * tool opens and again whenever the library says it changed (this window's own write, another
 * window's, this window shown again). Every instance's mark is worked out from them, so a change in
 * the library shows on every sheet at once.
 *
 * - **The lineage** of a version (`lineageOfVersion`, `useLineage`) is the shared pure rule
 *   (chain-lineage.ts) over the document's version, these entries and this BinEye's built-in
 *   chains.
 * - **Until the library is read**, a user chain's case is `unknown`: nothing is said.
 */
import { useMemo } from 'react';
import { create } from 'zustand';
import i18n from 'i18next';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import {
  keptHereOf,
  lineageOf,
  type LibrarySide,
  type Lineage,
  type LineageSources,
} from '@shared/tools/bitsmixer/chain-lineage';
import type { Library, LibraryEntry } from '@/bitsmixer/features/library/library';
import { builtInVersions } from './builtin-versions';
import { useChainsStore } from './chains';

export interface LibraryState {
  /** Every chain the library holds, readable or not; null until it's read */
  entries: readonly LibraryEntry[] | null;
  /** Why the library couldn't be read, in words, when it couldn't */
  failed: string | null;
}

export const useLibraryStore = create<LibraryState>()(() => ({ entries: null, failed: null }));

let reading: Promise<void> = Promise.resolve();

/**
 * Why the library couldn't be read, in the app's words for the error's code (a host's refusal, the
 * browser's storage error); an error with no code says its own text
 */
export function libraryErrorText(error: unknown): string {
  const K = 'tools.bitsmixer.library.readErrors';
  const codes =
    error instanceof BmError
      ? [String(error.reason ?? ''), error.code]
      : error instanceof DOMException
        ? [error.name]
        : [];
  for (const code of codes) if (code && i18n.exists(`${K}.${code}`)) return i18n.t(`${K}.${code}`);
  if (codes.length) return i18n.t(`${K}.other`);
  return error instanceof Error ? error.message : String(error);
}

/** The library read again into the store (one read at a time, in order) */
export function readLibrary(library: Library): Promise<void> {
  reading = reading.then(async () => {
    try {
      const entries = await library.list();
      useLibraryStore.setState({ entries, failed: null });
    } catch (error) {
      console.warn('BitsMixer: the chain library couldn’t be read', error);
      useLibraryStore.setState({
        entries: null,
        failed: libraryErrorText(error),
      });
    }
  });
  return reading;
}

/** Reads the library now and at each of its changes; the stop */
export function watchLibrary(library: Library): () => void {
  void readLibrary(library);
  return library.onChange(() => void readLibrary(library));
}

const sidesMemo = new WeakMap<readonly LibraryEntry[], Map<string, LibrarySide>>();

/** The library's entries as the lineage reads them */
export function librarySides(
  entries: readonly LibraryEntry[] | null
): ReadonlyMap<string, LibrarySide> | null {
  if (!entries) return null;
  let sides = sidesMemo.get(entries);
  if (!sides) {
    sides = new Map(
      entries.map(e => [
        e.id,
        e.ok ? { id: e.id, chain: e.chain, uses: e.uses } : ({ id: e.id } as LibrarySide),
      ])
    );
    sidesMemo.set(entries, sides);
  }
  return sides;
}

export function lineageSources(
  entries: readonly LibraryEntry[] | null = useLibraryStore.getState().entries
): LineageSources {
  return { library: librarySides(entries), builtIn: builtInVersions() };
}

/** A version of the document against its source, now */
export function lineageOfVersion(version: ChainDoc): Lineage {
  return lineageOf(version, lineageSources(), {
    keptHere: keptHereOf(version),
  });
}

/** The library's readable entry of a chain, when it has one */
export function libraryEntryOf(id: string): Extract<LibraryEntry, { ok: true }> | undefined {
  const e = useLibraryStore.getState().entries?.find(x => x.id === id);
  return e?.ok ? e : undefined;
}

/** A version's lineage, kept fresh with the library and the document */
export function useLineage(version: ChainDoc | undefined): Lineage | null {
  const entries = useLibraryStore(s => s.entries);
  return useMemo(
    () =>
      version
        ? lineageOf(version, lineageSources(entries), {
            keptHere: keptHereOf(version),
          })
        : null,
    [version, entries]
  );
}

/**
 * Watches the library from the first time the document holds a chain: a page that never shows one
 * never opens the library. The stop
 */
export function watchLibraryForChains(library: () => Library): () => void {
  let stop: (() => void) | null = null;
  const start = () => {
    if (stop || !useChainsStore.getState().versions.length) return;
    stop = watchLibrary(library());
  };
  const unsubscribe = useChainsStore.subscribe(start);
  start();
  return () => {
    unsubscribe();
    stop?.();
  };
}
