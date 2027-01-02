/** A manifest as its sheets, each with the chains it uses projected, for any host that has the ops */
import { chainsOf, definitionsIn, type ChainRead } from '../../../format/bitsmixer/chains';
import type { ManifestDoc, SourceDoc } from '../../../format/bitsmixer/schema';
import { variablesOf, type VariablesRead } from '../../../format/bitsmixer/variables';
import { NO_FRAMES, type SheetFrame } from '../../../format/common/frames';
import type { BmChain } from '../client/types';
import { documentSheetReader } from './document-sheet';
import { projectDefinition } from './index';
import type { OpLookup } from './ports';
import type { BmSheet } from './sheet';
import { withGroups } from './variables';

/** A sheet as its document gives it */
export interface ReadSheet extends BmSheet {
  id: string;
  displayName: string;
  viewport: { x: number; y: number; zoom: number };
  hideSpeedNotes: boolean;
  frames: readonly SheetFrame[];
}

export interface ReadDocument {
  /** Every sheet, in the manifest's order (at least one) */
  sheets: ReadSheet[];
  /** The sheet to show: the manifest's `activeSheet` when it names one, else the first */
  activeSheet: string;
  sources: SourceDoc[];
  chains: ChainRead;
  variables: VariablesRead;
}

export function manifestReader(specOf: OpLookup) {
  const sheetFromDoc = documentSheetReader(specOf);

  /** The graph of every chain, by its hash */
  const chainGraphs = (chains: ChainRead): Record<string, BmChain> =>
    Object.fromEntries(
      definitionsIn(chains).map(d => [d.hash, projectDefinition(d, chains, specOf)])
    );

  /** Every sheet, the one to show, and every source */
  function fromManifest(m: ManifestDoc): ReadDocument {
    const chains = chainsOf(m.chains);
    const sheets: ReadSheet[] = m.sheets.map(sheet => sheetFromDoc(sheet, chains));
    const definitions = definitionsIn(chains);
    if (definitions.length) {
      const names = Object.fromEntries(definitions.map(d => [d.hash, d.card.name]));
      const context = { graph: chainGraphs(chains), names };
      for (const sheet of sheets) sheet.chains = context;
    }
    if (sheets.length === 0) {
      sheets.push({
        id: 'sheet-1',
        displayName: 'Sheet 1',
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        hideSpeedNotes: false,
        frames: NO_FRAMES,
      });
    }
    const variables = variablesOf(m.variables);
    for (const sheet of sheets) {
      sheet.nodes = withGroups(sheet.nodes, variables);
      sheet.variables = variables;
    }
    const named = typeof m.activeSheet === 'string' ? m.activeSheet : null;
    const activeSheet = sheets.some(s => s.id === named) ? (named as string) : sheets[0].id;
    return { sheets, activeSheet, sources: m.sources, chains, variables };
  }

  return { sheetFromDoc, fromManifest, chainGraphs };
}
