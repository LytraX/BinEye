import React, { useLayoutEffect, useRef } from 'react';
import { useCalculatorEngine } from '../engine/engine-context';

interface ConnectionEdgeProps {
  edgeKey: string;
  fromNodeId: string;
  fromPointId: string;
  toNodeId: string;
  toPointId: string;
  color: string;
}

/**
 * A connection line. React only decides that it exists and its colour; the engine writes its `d`
 * whenever either end moves or re-measures.
 */
function ConnectionEdgeComponent({
  edgeKey,
  fromNodeId,
  fromPointId,
  toNodeId,
  toPointId,
  color,
}: ConnectionEdgeProps) {
  const engine = useCalculatorEngine();
  const pathRef = useRef<SVGPathElement>(null);

  useLayoutEffect(() => {
    const path = pathRef.current;
    if (!path) return;
    return engine.attachEdge(
      edgeKey,
      { nodeId: fromNodeId, portId: fromPointId },
      { nodeId: toNodeId, portId: toPointId },
      path
    );
  }, [engine, edgeKey, fromNodeId, fromPointId, toNodeId, toPointId]);

  return <path ref={pathRef} stroke={color} strokeWidth="1" fill="none" strokeLinecap="round" />;
}

export const ConnectionEdge = React.memo(ConnectionEdgeComponent);
