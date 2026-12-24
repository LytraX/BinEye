/** The calculator sheet shown, as what exports it takes it */
import type { CanvasFrames } from '@features/node-canvas/frames/canvas-frames';
import {
  getCalculatorFrames,
  selectionSettled,
  useCalculatorStore,
} from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import type { ExportedSheet } from '@features/node-canvas/export/export-sheet';
import { ShownCanvas } from '@features/node-canvas/export/shown-canvas';
import { sheetNodes } from '../hooks/sheet-values';

/** The calculator's canvas, while the tool is drawn */
export const shownCanvas = new ShownCanvas();

export const sheetFrames: CanvasFrames = {
  list: getCalculatorFrames,
  subscribe(listener) {
    const offDocument = useDocumentStore.subscribe(listener);
    const offSheet = useCalculatorStore.subscribe(listener);
    return () => {
      offDocument();
      offSheet();
    };
  },
  actions: useCalculatorStore.getState,
  selectNodes(ids) {
    useCalculatorStore.getState().setSelected(ids);
    selectionSettled();
  },
  readOnly: () => null,
  canvas: shownCanvas,
};

/** The shown calculator sheet, with its name */
export function shownSheet(engine: NodeCanvasEngine): ExportedSheet & { name: string } {
  const { sheetId } = useCalculatorStore.getState();
  const document = useDocumentStore.getState();
  return {
    tool: 'words',
    engine,
    nodeIds: sheetNodes(selectCalculatorSheet(document, sheetId)).map(node => node.id),
    name: document.sheets[sheetId]?.displayName ?? 'calculator',
    clearPointer() {
      const store = useCalculatorStore.getState();
      store.setHoveredPointId(null);
      store.setConnectionState(null);
    },
  };
}
