// Moved to the node canvas library as `useNodeCanvasMinimap`, which takes the nodes it draws
// (task 110, step 6); this re-export goes in step 12
export {
  useNodeCanvasMinimap as useCalculatorMinimap,
  type UseNodeCanvasMinimapOptions as UseCalculatorMinimapOptions,
} from '@features/node-canvas/minimap/use-node-canvas-minimap';
