import React from 'react';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { NodeCanvasMinimap } from '@features/node-canvas/minimap/node-canvas-minimap';
import type { MinimapNodes } from '@features/node-canvas/minimap/use-node-canvas-minimap';
import { getCalculatorNodes, useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { sheetFrames } from '@/words/features/calculator/export/shown-sheet';
import { nodeAccentColor } from '@shared/tools/words/node-types/node-colors';
import { nodeColorToken, nodeMinSize } from '@/words/features/calculator/node-types/registry';

/** The shown sheet's nodes, from the document store */
function shownNodes() {
  return selectCalculatorSheet(useDocumentStore.getState(), useCalculatorStore.getState().sheetId)
    ?.nodes;
}

const CALCULATOR_MINIMAP_NODES: MinimapNodes<CalculatorNode> = {
  getNodes: getCalculatorNodes,
  // Redraw when the shown sheet's nodes change, or another sheet is shown
  subscribeNodes(listener) {
    let nodes = shownNodes();
    const redrawOnNodes = () => {
      const next = shownNodes();
      if (next !== nodes) {
        nodes = next;
        listener();
      }
    };
    const unsubscribeDocument = useDocumentStore.subscribe(redrawOnNodes);
    const unsubscribeStore = useCalculatorStore.subscribe(redrawOnNodes);
    return () => {
      unsubscribeDocument();
      unsubscribeStore();
    };
  },
  nodeSize: nodeMinSize,
  frames: sheetFrames,
  nodeColor: node => nodeAccentColor(nodeColorToken(node)),
};

interface CalculatorMinimapProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
}

/** The node canvas's minimap, drawing the shown calculator sheet's nodes in their kinds' colours */
export function CalculatorMinimap({ containerRef }: CalculatorMinimapProps) {
  return <NodeCanvasMinimap containerRef={containerRef} nodes={CALCULATOR_MINIMAP_NODES} />;
}
