/** Nodes taken from the sheet to be added again, and the last that this window put on the clipboard */
import { isEmbedded, type ManifestDoc, type SourceDoc } from '@shared/format/bitsmixer';
import type { WiresOutside } from '@shared/tools/bitsmixer/edit/copy-nodes';
import { documents } from '@/bitsmixer/features/document/document';
import { isDamaged } from '@/bitsmixer/stores/damaged-values';
import { rewrittenRef } from '@/bitsmixer/stores/history';
import { shownChain } from '@/bitsmixer/stores/open-chain';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import type { SourceRuntime } from '@/bitsmixer/stores/source-store';

/** With what the window knows of their sources */
export interface TakenNodes {
  document: ManifestDoc;
  sources: ReadonlyMap<string, SourceRuntime>;
  docId: string;
  /** The sheet they're of (`placeNow`), and their wires with the rest of it */
  place: SheetPlace;
  wires: WiresOutside;
  /** Cut, and not copied */
  isMoved?: boolean;
  /** Which of the sources were damaged in the document's file, once that's known */
  damaged?: ReadonlySet<string>;
}

interface SheetPlace {
  /** The document's load (`documentLoad`) */
  load: number;
  /** The tab, or the chain whose definition is shown */
  sheet: string;
}

export const placeNow = (): SheetPlace => {
  const { documentLoad: load, activeId } = useSheetsStore.getState();
  return { load, sheet: shownChain()?.id ?? activeId };
};

export interface OwnCopy extends TakenNodes {
  /** What was put on the clipboard for it */
  texts: string[];
  /** The values that had to be read for it: a copy made again has them in its first text */
  read: Map<SourceDoc, Uint8Array>;
}

let last: OwnCopy | null = null;

export function keepCopy(nodes: TakenNodes, read: OwnCopy['read']): OwnCopy {
  last = { ...nodes, texts: [], read };
  return last;
}

/**
 * The entries of the document that is open which that copy names, as the document's writes made
 * them: a paste may come when nothing else names them any more
 */
export function copiedEntries(): string[] {
  if (last?.place.load !== placeNow().load) return [];
  return [...last.sources.values()]
    .map(source => rewrittenRef(source.ref))
    .flatMap(ref => (isEmbedded(ref) ? ref.entry : []));
}

/** A source's value is to be nowhere any more: a copy that has it is kept no longer */
export function dropCopyOf(source: string): void {
  if (last?.sources.has(source) && last.place.load === placeNow().load) last = null;
}

/** The same for a variable's text that is a secret's now: a copy has the groups of its nodes */
export function dropCopyOfVariables(text: string): void {
  const groups = JSON.stringify(last?.document.variables ?? null);
  if (groups.includes(JSON.stringify(text)) && last?.place.load === placeNow().load) last = null;
}

export const lastCopy = (): OwnCopy | null => last;

/** Which of these sources' values are damaged in the document's file, once that's known */
export async function damagedOf(
  sources: ReadonlyMap<string, SourceRuntime>
): Promise<ReadonlySet<string>> {
  await documents.checks.known([...sources.values()].map(({ ref }) => ref));
  const damaged = [...sources].filter(([, { ref }]) => isDamaged({ ref: rewrittenRef(ref) }));
  return new Set(damaged.map(([id]) => id));
}

/** The copy that this window made, by its text */
export const ownCopy = (text: string): TakenNodes | null =>
  last?.texts.includes(text) ? last : null;
