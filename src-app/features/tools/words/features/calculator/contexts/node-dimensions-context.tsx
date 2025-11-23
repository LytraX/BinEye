import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  ReactNode,
  useMemo,
  useEffect,
} from 'react';

interface NodeDimensions {
  width: number;
  height: number;
  headerHeight?: number;
}

interface ConnectionPointPosition {
  x: number;
  y: number;
}

interface NodeDimensionsContextType {
  dimensions: Map<string, NodeDimensions>;
  connectionPoints: Map<string, ConnectionPointPosition>;
  measurementsReady: boolean;
  setNodeDimensions: (nodeId: string, dimensions: NodeDimensions) => void;
  getNodeDimensions: (nodeId: string) => NodeDimensions | undefined;
  setHeaderHeight: (nodeId: string, height: number) => void;
  setConnectionPointPosition: (
    nodeId: string,
    pointId: string,
    position: ConnectionPointPosition | null
  ) => void;
  getConnectionPointPosition: (
    nodeId: string,
    pointId: string
  ) => ConnectionPointPosition | undefined;
  resetMeasurements?: () => void;
}

const NodeDimensionsContext = createContext<NodeDimensionsContextType | null>(null);

const noop = (..._args: unknown[]) => {
  // noop
};

const createDisabledContextValue = (): NodeDimensionsContextType => {
  const sharedDimensions = new Map<string, NodeDimensions>();
  const sharedConnectionPoints = new Map<string, ConnectionPointPosition>();
  return {
    dimensions: sharedDimensions,
    connectionPoints: sharedConnectionPoints,
    measurementsReady: true,
    setNodeDimensions: noop,
    getNodeDimensions: () => undefined,
    setHeaderHeight: noop,
    setConnectionPointPosition: noop,
    getConnectionPointPosition: () => undefined,
    resetMeasurements: noop,
  };
};

export const NodeDimensionsProvider: React.FC<{ children: ReactNode; disabled?: boolean }> = ({
  children,
  disabled = false,
}) => {
  const disabledValue = useMemo(() => createDisabledContextValue(), []);

  const [dimensions, setDimensions] = useState<Map<string, NodeDimensions>>(new Map());
  const [connectionPoints, setConnectionPoints] = useState<Map<string, ConnectionPointPosition>>(
    new Map()
  );
  const [measurementsReady, setMeasurementsReady] = useState(false);

  const setNodeDimensions = useCallback((nodeId: string, nodeDimensions: NodeDimensions) => {
    setDimensions(prev => {
      const next = new Map(prev);
      const existing = prev.get(nodeId);
      next.set(nodeId, existing ? { ...existing, ...nodeDimensions } : nodeDimensions);
      return next;
    });
  }, []);

  const getNodeDimensions = useCallback(
    (nodeId: string) => {
      return dimensions.get(nodeId);
    },
    [dimensions]
  );

  const setHeaderHeight = useCallback((nodeId: string, height: number) => {
    setDimensions(prev => {
      const next = new Map(prev);
      const existing = prev.get(nodeId);
      if (existing) {
        next.set(nodeId, { ...existing, headerHeight: height });
      } else {
        next.set(nodeId, { width: 0, height: 0, headerHeight: height });
      }
      return next;
    });
  }, []);

  // Batch connection point updates to prevent render cascades, but use microtask queue
  // instead of RAF to minimize delay (executes before next paint, not next frame)
  const pendingUpdatesRef = React.useRef<Map<string, ConnectionPointPosition | null>>(new Map());
  const batchTimeoutRef = React.useRef<Promise<void> | null>(null);

  const flushPendingUpdates = useCallback(() => {
    if (pendingUpdatesRef.current.size === 0) return;

    const updates = new Map(pendingUpdatesRef.current);
    pendingUpdatesRef.current.clear();

    setConnectionPoints(prev => {
      let next: Map<string, ConnectionPointPosition> | null = null;

      for (const [key, position] of updates.entries()) {
        if (position) {
          const existing = prev.get(key);
          if (existing) {
            const deltaX = Math.abs(existing.x - position.x);
            const deltaY = Math.abs(existing.y - position.y);
            if (deltaX < 0.1 && deltaY < 0.1) {
              continue; // Skip unchanged
            }
          }
          if (!next) next = new Map(prev);
          next.set(key, position);
        } else {
          if (!prev.has(key)) {
            continue; // Skip non-existent
          }
          if (!next) next = new Map(prev);
          next.delete(key);
        }
      }

      return next || prev;
    });
  }, []);

  const setConnectionPointPosition = useCallback(
    (nodeId: string, pointId: string, position: ConnectionPointPosition | null) => {
      const key = `${nodeId}::${pointId}`;
      pendingUpdatesRef.current.set(key, position);

      // Batch updates using microtask (Promise) instead of RAF
      // This executes BEFORE next paint (same frame), not next frame
      // Prevents render cascades while avoiding one-frame delay
      if (batchTimeoutRef.current === null) {
        batchTimeoutRef.current = Promise.resolve().then(() => {
          batchTimeoutRef.current = null;
          flushPendingUpdates();
        });
      }
    },
    [flushPendingUpdates]
  );

  const getConnectionPointPosition = useCallback(
    (nodeId: string, pointId: string) => {
      return connectionPoints.get(`${nodeId}::${pointId}`);
    },
    [connectionPoints]
  );

  const resetMeasurements = useCallback(() => {
    setConnectionPoints(new Map());
    setDimensions(new Map());
    setMeasurementsReady(false);
  }, []);

  // Set measurementsReady to true after initial measurements are captured
  // useLayoutEffect in connection-dot ensures positions are set before paint,
  // but we still need a small delay for anchor-positioned dots (double RAF)
  useEffect(() => {
    if (connectionPoints.size > 0 && !measurementsReady) {
      // Minimal delay only for anchor positions (double RAF ~32ms + margin)
      const timer = setTimeout(() => {
        setMeasurementsReady(true);
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [connectionPoints, measurementsReady]);

  const contextValue = useMemo<NodeDimensionsContextType>(
    () => ({
      dimensions,
      connectionPoints,
      measurementsReady,
      setNodeDimensions,
      getNodeDimensions,
      setHeaderHeight,
      setConnectionPointPosition,
      getConnectionPointPosition,
      resetMeasurements,
    }),
    [
      dimensions,
      connectionPoints,
      measurementsReady,
      setNodeDimensions,
      getNodeDimensions,
      setHeaderHeight,
      setConnectionPointPosition,
      getConnectionPointPosition,
      resetMeasurements,
    ]
  );

  if (disabled) {
    return (
      <NodeDimensionsContext.Provider value={disabledValue}>
        {children}
      </NodeDimensionsContext.Provider>
    );
  }

  return (
    <NodeDimensionsContext.Provider value={contextValue}>{children}</NodeDimensionsContext.Provider>
  );
};

export const useNodeDimensions = () => {
  const context = useContext(NodeDimensionsContext);
  if (!context) {
    throw new Error('useNodeDimensions must be used within NodeDimensionsProvider');
  }
  return context;
};
