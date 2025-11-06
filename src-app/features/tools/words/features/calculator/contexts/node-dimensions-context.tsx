import React, { createContext, useContext, useState, useCallback, ReactNode, useMemo } from 'react';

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
    setNodeDimensions: noop,
    getNodeDimensions: () => undefined,
    setHeaderHeight: noop,
    setConnectionPointPosition: noop,
    getConnectionPointPosition: () => undefined,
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

  const setConnectionPointPosition = useCallback(
    (nodeId: string, pointId: string, position: ConnectionPointPosition | null) => {
      setConnectionPoints(prev => {
        const key = `${nodeId}::${pointId}`;
        if (position) {
          const existing = prev.get(key);
          if (existing) {
            const deltaX = Math.abs(existing.x - position.x);
            const deltaY = Math.abs(existing.y - position.y);
            if (deltaX < 0.1 && deltaY < 0.1) {
              return prev;
            }
          }
          const next = new Map(prev);
          next.set(key, position);
          return next;
        } else {
          if (!prev.has(key)) {
            return prev;
          }
          const next = new Map(prev);
          next.delete(key);
          return next;
        }
      });
    },
    []
  );

  const getConnectionPointPosition = useCallback(
    (nodeId: string, pointId: string) => {
      return connectionPoints.get(`${nodeId}::${pointId}`);
    },
    [connectionPoints]
  );

  const contextValue = useMemo<NodeDimensionsContextType>(
    () => ({
      dimensions,
      connectionPoints,
      setNodeDimensions,
      getNodeDimensions,
      setHeaderHeight,
      setConnectionPointPosition,
      getConnectionPointPosition,
    }),
    [
      dimensions,
      connectionPoints,
      setNodeDimensions,
      getNodeDimensions,
      setHeaderHeight,
      setConnectionPointPosition,
      getConnectionPointPosition,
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
