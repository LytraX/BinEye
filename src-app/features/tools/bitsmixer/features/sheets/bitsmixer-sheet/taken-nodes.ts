/** Nodes taken from the sheet to be added again, and the last that this window put on the clipboard */
import type { ManifestDoc } from '@shared/format/bitsmixer';
import type { WiresOutside } from '@shared/tools/bitsmixer/edit/copy-nodes';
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

interface OwnCopy extends TakenNodes {
  /** What was put on the clipboard for it */
  texts: string[];
}

let last: OwnCopy | null = null;

export function keepCopy(nodes: TakenNodes): OwnCopy {
  last = { ...nodes, texts: [] };
  return last;
}

export const lastCopy = (): OwnCopy | null => last;

/** The copy that this window made, by its text */
export const ownCopy = (text: string): TakenNodes | null =>
  last?.texts.includes(text) ? last : null;
