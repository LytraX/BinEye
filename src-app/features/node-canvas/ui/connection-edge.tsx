import React, { useLayoutEffect, useRef } from 'react';
import { useNodeCanvasEngine } from '../engine/engine-context';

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
  const engine = useNodeCanvasEngine();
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

interface EdgeLabelProps {
  edgeKey: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Something on a connection line, at its middle (a wire's chip): the engine places it whenever the
 * line moves, as it writes the line's `d`. Its content centres itself on that point.
 */
function EdgeLabelComponent({ edgeKey, className, children }: EdgeLabelProps) {
  const engine = useNodeCanvasEngine();
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    return engine.attachEdgeLabel(edgeKey, el);
  }, [engine, edgeKey]);

  return (
    <div ref={ref} className={className} data-node-canvas-edge-label={edgeKey}>
      {children}
    </div>
  );
}

export const EdgeLabel = React.memo(EdgeLabelComponent);
