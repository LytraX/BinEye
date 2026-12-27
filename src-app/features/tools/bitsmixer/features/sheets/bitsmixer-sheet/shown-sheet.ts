/** The sheet shown, the tab's or an open chain's own, as what exports it takes it */
import i18n from 'i18next';
import type { CanvasFrames } from '@features/node-canvas/frames/canvas-frames';
import { chainTitle } from '@shared/tools/bitsmixer/chain-texts';
import type { Rect } from '@shared/domain/placement';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { sheetNodeRect } from '@/bitsmixer/stores/node-size';
import { versionOf } from '@/bitsmixer/stores/chains';
import { shownReadOnly, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { selectionSettled, useSheetStore } from '@/bitsmixer/stores/sheet-store';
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

/** Every node's place, as it's drawn */
export function drawnRects(nodes: readonly BmUiNode[]): Map<string, Rect> {
  const drawn = shownCanvas.engine?.getNodeRects();
  return new Map(nodes.map(n => [n.id, drawn?.get(n.id) ?? sheetNodeRect(n)]));
}

export const sheetFrames: CanvasFrames = {
  list: () => useSheetStore.getState().frames,
  subscribe: useSheetStore.subscribe,
  actions: useSheetStore.getState,
  selectNodes(ids) {
    useSheetStore.getState().setSelected(ids);
    selectionSettled();
  },
  readOnly: () => (shownReadOnly() ? i18n.t('tools.bitsmixer.promote.readOnly') : null),
  canvas: shownCanvas,
};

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
