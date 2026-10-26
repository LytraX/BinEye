import React, {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  useCallback,
} from 'react';
import { CalculatorEngine, NodeLayout } from './calculator-engine';

const CalculatorEngineContext = createContext<CalculatorEngine | null>(null);

export function CalculatorEngineProvider({ children }: { children: React.ReactNode }) {
  const [engine] = useState(() => new CalculatorEngine());
  return (
    <CalculatorEngineContext.Provider value={engine}>{children}</CalculatorEngineContext.Provider>
  );
}

export function useCalculatorEngine(): CalculatorEngine {
  const engine = useContext(CalculatorEngineContext);
  if (!engine) {
    throw new Error('useCalculatorEngine must be used within CalculatorEngineProvider');
  }
  return engine;
}

/** Measured layout of a node (size, body offset, port offsets); null until first measured */
export function useNodeLayout(nodeId: string): NodeLayout | null {
  const engine = useCalculatorEngine();
  const subscribe = useCallback(
    (listener: () => void) => engine.subscribeNode(nodeId, listener),
    [engine, nodeId]
  );
  const getSnapshot = useCallback(() => engine.getNodeLayout(nodeId), [engine, nodeId]);
  return useSyncExternalStore(subscribe, getSnapshot);
}
