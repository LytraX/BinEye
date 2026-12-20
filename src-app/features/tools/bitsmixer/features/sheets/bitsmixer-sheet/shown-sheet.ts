/** The sheet shown, the tab's or an open chain's own, as what exports it takes it */
import { chainTitle } from '@shared/tools/bitsmixer/chain-texts';
import { versionOf } from '@/bitsmixer/stores/chains';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import type { ExportedSheet } from '@features/node-canvas/export/export-sheet';
import { ShownCanvas } from '@features/node-canvas/export/shown-canvas';

/** The open chain's name, else the tab's */
function shownName(): string {
  const chain = useOpenChain.getState().levels.at(-1)?.chain;
  if (chain) {
    const version = versionOf(chain);
    return version ? chainTitle(version) : chain.id;
  }
  const { tabs, activeId } = useSheetsStore.getState();
  return tabs.find(tab => tab.id === activeId)?.displayName ?? 'sheet';
}

/** The canvas, while the tool is drawn */
export const shownCanvas = new ShownCanvas();

export function shownSheet(engine: NodeCanvasEngine): ExportedSheet & { name: string } {
  return {
    tool: 'bitsmixer',
    engine,
    nodeIds: useSheetStore.getState().nodes.map(node => node.id),
    name: shownName(),
    clearPointer() {
      const sheet = useSheetStore.getState();
      sheet.setHoveredPortKey(null);
      sheet.setConnectionState(null);
    },
  };
}
