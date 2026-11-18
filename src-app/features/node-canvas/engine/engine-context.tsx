import React, {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  useCallback,
} from 'react';
import { NodeCanvasEngine, NodeLayout } from './node-canvas-engine';

const NodeCanvasEngineContext = createContext<NodeCanvasEngine | null>(null);

export function NodeCanvasEngineProvider({ children }: { children: React.ReactNode }) {
  const [engine] = useState(() => new NodeCanvasEngine());
  return (
    <NodeCanvasEngineContext.Provider value={engine}>{children}</NodeCanvasEngineContext.Provider>
  );
}

export function useNodeCanvasEngine(): NodeCanvasEngine {
  const engine = useContext(NodeCanvasEngineContext);
  if (!engine) {
    throw new Error('useNodeCanvasEngine must be used within NodeCanvasEngineProvider');
  }
  return engine;
}

/** Measured layout of a node (size, body offset, port offsets); null until first measured */
export function useNodeLayout(nodeId: string): NodeLayout | null {
  const engine = useNodeCanvasEngine();
  const subscribe = useCallback(
    (listener: () => void) => engine.subscribeNode(nodeId, listener),
    [engine, nodeId]
  );
  const getSnapshot = useCallback(() => engine.getNodeLayout(nodeId), [engine, nodeId]);
  return useSyncExternalStore(subscribe, getSnapshot);
}
