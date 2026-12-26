import React, { createContext, useContext, useState, useCallback } from 'react';
import { useSnapshot } from '@utils/store/shown-value';
import { NodeCanvasEngine, NodeLayout } from './node-canvas-engine';

const NodeCanvasEngineContext = createContext<NodeCanvasEngine | null>(null);

/**
 * Gives the canvas's engine to the UI below: one of its own, or the one given (UI drawn outside
 * the canvas's tree that acts on it)
 */
export function NodeCanvasEngineProvider({
  engine,
  children,
}: {
  engine?: NodeCanvasEngine;
  children: React.ReactNode;
}) {
  const [own] = useState(() => engine ?? new NodeCanvasEngine());
  return (
    <NodeCanvasEngineContext.Provider value={engine ?? own}>
      {children}
    </NodeCanvasEngineContext.Provider>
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
  return useSnapshot(subscribe, getSnapshot);
}
