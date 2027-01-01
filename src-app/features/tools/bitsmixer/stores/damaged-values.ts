/**
 * Values that aren't what was stored: something changed their bytes in the document's file. They
 * are shown and computed with as they are, and whatever shows one or passes it on asks here
 * (features/document/entry-checks.ts finds them).
 */
import { create } from 'zustand';
import { isEmbedded, type SourceDoc } from '@shared/format/bitsmixer/schema';
import { patchOfRef } from '@shared/tools/bitsmixer/edit/input-value';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useRequestFacts } from './replies';
import { useSourceStore, type SourceRuntime } from './source-store';

interface DamagedValuesState {
  /** The names of the document's entries */
  entries: ReadonlySet<string>;
}

export const useDamagedValues = create<DamagedValuesState>(() => ({ entries: new Set() }));

/** The entry a value is read from as it is; none of a value that was edited since */
export function wholeEntry(ref: SourceDoc | undefined): string | null {
  return ref && isEmbedded(ref) && !patchOfRef(ref).length ? ref.entry : null;
}

export function isDamaged(
  source: Pick<SourceRuntime, 'ref'> | undefined,
  damaged = useDamagedValues.getState().entries
): boolean {
  const entry = wholeEntry(source?.ref);
  return entry !== null && damaged.has(entry);
}

/** Whether a node keeps a damaged value: its own, a picture of its text, or what came back for it */
export function useHasDamagedValue(node: BmUiNode | undefined): boolean {
  const damaged = useDamagedValues(state => state.entries);
  const { saved } = useRequestFacts(node?.id ?? '');
  const isInSources = useSourceStore(
    ({ sources }) =>
      damaged.size > 0 && !!node && nodeSources(node).some(id => isDamaged(sources[id], damaged))
  );
  return isInSources || isDamaged(saved?.runtime, damaged);
}
