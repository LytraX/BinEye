import { useCallback, useRef, useState } from 'react';
import { Point } from '@shared/tools/words/domain/sheet';
import type {
  CalculatorConnectionPointType,
  CalculatorNode,
} from '@shared/tools/words/domain/blocks';
import { getCurvedPath, getConnectionEdges } from '../helpers/connection-helpers';
import { DragState } from '../types/dnd';

interface SheetConnectionPoint {
  nodeId: string;
  id: string;
  type: CalculatorConnectionPointType;
  dataType?: string;
  label?: string;
  x: number;
  y: number;
  absoluteX: number;
  absoluteY: number;
}

interface UseDragAnimationParams {
  dragState: DragState | null;
  staticConnectionPointMapRef: React.RefObject<Map<string, SheetConnectionPoint>>;
  nodesRef: React.RefObject<CalculatorNode[]>;
  spacePressedRef: React.RefObject<boolean>;
  bringNodeToFrontRef: React.RefObject<(nodeId: string) => void>;
  setDragStateRef: React.RefObject<(state: DragState) => void>;
  getSVGPoint: (e: React.MouseEvent) => Point;
}

export function useDragAnimation({
  dragState,
  staticConnectionPointMapRef,
  nodesRef,
  spacePressedRef,
  bringNodeToFrontRef,
  setDragStateRef,
  getSVGPoint,
}: UseDragAnimationParams) {
  // --- START: Performance-critical drag refs ---
  const draggedElementRef = useRef<HTMLElement | null>(null);
  const draggedEdgesRef = useRef<
    {
      element: SVGPathElement;
      type: 'from' | 'to';
      fromPointId: string;
      toPointId: string;
    }[]
  >([]);
  const latestDragPositionRef = useRef({ x: 0, y: 0 });
  const dragAnimationRef = useRef<number | null>(null);
  const [dragPathsReady, setDragPathsReady] = useState(false);
  // --- END: Performance-critical drag refs ---

  // Update drag visuals - extracted logic to call both sync and async
  const updateDragVisuals = useCallback(() => {
    if (!draggedElementRef.current || !dragState) return;

    const { x: newX, y: newY } = latestDragPositionRef.current;
    const node = nodesRef.current.find(n => n.id === dragState.nodeId);
    if (!node) return;

    const offsetX = newX - node.x;
    const offsetY = newY - node.y;

    // Update node transform
    draggedElementRef.current.style.transform = `translate(${offsetX}px, ${offsetY}px)`;

    // Update connected edges
    const currentPoints = staticConnectionPointMapRef.current;

    draggedEdgesRef.current.forEach(edge => {
      const fromPointBase = currentPoints.get(edge.fromPointId);
      const toPointBase = currentPoints.get(edge.toPointId);

      // Safety check: skip if connection points are missing
      if (!fromPointBase || !toPointBase) return;

      const fromPoint =
        edge.type === 'from'
          ? {
              ...fromPointBase,
              absoluteX: fromPointBase.absoluteX + offsetX,
              absoluteY: fromPointBase.absoluteY + offsetY,
            }
          : fromPointBase;

      const toPoint =
        edge.type === 'to'
          ? {
              ...toPointBase,
              absoluteX: toPointBase.absoluteX + offsetX,
              absoluteY: toPointBase.absoluteY + offsetY,
            }
          : toPointBase;

      edge.element.setAttribute(
        'd',
        getCurvedPath(
          { x: fromPoint.absoluteX, y: fromPoint.absoluteY, relativeX: fromPoint.x },
          { x: toPoint.absoluteX, y: toPoint.absoluteY, relativeX: toPoint.x }
        )
      );
    });
  }, [dragState, staticConnectionPointMapRef, nodesRef]);

  // Animate drag via direct DOM manipulation
  const animateDrag = useCallback(() => {
    if (!dragState || !draggedElementRef.current) {
      dragAnimationRef.current = null;
      return;
    }

    updateDragVisuals();
    dragAnimationRef.current = requestAnimationFrame(animateDrag);
  }, [dragState, updateDragVisuals]);

  // Handle node drag start
  const handleNodeDragStart = useCallback(
    (e: React.MouseEvent, nodeId: string) => {
      if (spacePressedRef.current) return;
      e.stopPropagation();
      bringNodeToFrontRef.current(nodeId);

      const node = nodesRef.current.find(n => n.id === nodeId);
      const element = document.getElementById(`calc-node-${nodeId}`);
      if (!node || !element) return;

      draggedElementRef.current = element;

      // Find connected edges
      const edges = getConnectionEdges(nodesRef.current);
      draggedEdgesRef.current = [];

      edges.forEach(edge => {
        let edgeType: 'from' | 'to' | null = null;
        if (edge.fromNodeId === nodeId) edgeType = 'from';
        if (edge.toNodeId === nodeId) edgeType = 'to';

        if (edgeType) {
          const edgeId = `edge-${edge.fromNodeId}-${edge.fromPointId}-${edge.toNodeId}-${edge.toPointId}`;
          const edgeElement = document.getElementById(edgeId) as SVGPathElement | null;
          if (edgeElement) {
            draggedEdgesRef.current.push({
              element: edgeElement,
              type: edgeType,
              fromPointId: `${edge.fromNodeId}::${edge.fromPointId}`,
              toPointId: `${edge.toNodeId}::${edge.toPointId}`,
            });
          }
        }
      });

      const svgPoint = getSVGPoint(e);

      latestDragPositionRef.current = { x: node.x, y: node.y };

      // Set drag state - useLayoutEffect will initialize paths before paint
      setDragStateRef.current({
        nodeId,
        offsetX: svgPoint.x - node.x,
        offsetY: svgPoint.y - node.y,
        initialConnectionPointOffsets: new Map(),
      });

      // Start RAF animation
      if (dragAnimationRef.current === null) {
        dragAnimationRef.current = requestAnimationFrame(animateDrag);
      }
    },
    [getSVGPoint, animateDrag, spacePressedRef, bringNodeToFrontRef, setDragStateRef, nodesRef]
  );

  return {
    draggedElementRef,
    draggedEdgesRef,
    latestDragPositionRef,
    dragAnimationRef,
    dragPathsReady,
    setDragPathsReady,
    handleNodeDragStart,
    animateDrag,
  };
}
