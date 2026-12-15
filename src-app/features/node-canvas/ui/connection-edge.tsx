import React, { useLayoutEffect, useRef } from 'react';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { useNodeCanvasEngine } from '../engine/engine-context';

interface ConnectionEdgeProps {
  edgeKey: string;
  fromNodeId: string;
  fromPointId: string;
  toNodeId: string;
  toPointId: string;
  color: string;
  /**
   * A gesture on the line itself (making a junction by a double-click or an Alt-click
   * on a wire); the canvas passes it only a tool that acts on one
   */
  onEdgeGesture?: (e: React.MouseEvent) => void;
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
  onEdgeGesture,
}: ConnectionEdgeProps) {
  const engine = useNodeCanvasEngine();
  const pathRef = useRef<SVGPathElement>(null);
  const hitRef = useRef<SVGPathElement>(null);

  useLayoutEffect(() => {
    const path = pathRef.current;
    if (!path) return;
    return engine.attachEdge(
      edgeKey,
      { nodeId: fromNodeId, portId: fromPointId },
      { nodeId: toNodeId, portId: toPointId },
      path,
      hitRef.current ?? undefined
    );
  }, [engine, edgeKey, fromNodeId, fromPointId, toNodeId, toPointId]);

  return (
    <>
      {onEdgeGesture && (
        /* The line is thin; this invisible wide one under it is what a gesture is caught on. The
           drawn one takes no pointer, or a press right on it would miss this one */
        <path
          ref={hitRef}
          data-export="skip"
          stroke="transparent"
          strokeWidth="14"
          fill="none"
          strokeLinecap="round"
          style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
          onDoubleClick={e => {
            e.stopPropagation();
            onEdgeGesture(e);
          }}
          onClick={e => {
            if (!isShortcut(e, 'wire.reroute')) return;
            e.stopPropagation();
            onEdgeGesture(e);
          }}
        />
      )}
      <path
        ref={pathRef}
        stroke={color}
        strokeWidth="1"
        fill="none"
        strokeLinecap="round"
        pointerEvents="none"
      />
    </>
  );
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
