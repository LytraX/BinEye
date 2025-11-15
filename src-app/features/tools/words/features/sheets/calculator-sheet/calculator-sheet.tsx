import React, {
  useRef,
  useEffect,
  useMemo,
  useImperativeHandle,
  useState,
  useCallback,
  useLayoutEffect,
} from 'react';
import {
  DndContext,
  DragEndEvent,
  DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  DragOverlay,
} from '@dnd-kit/core';
import {
  CalculatorNodeTypes,
  CalculatorConnectionPointType,
  BitOperations,
  CalculatorNode,
  BitIntResolution,
  BitOperation,
} from '@shared/tools/words/domain/blocks';
import { themeColor } from '@shared/theme/theme';
import { BitInt } from '@shared/data-access/bitint';
import { SignMap } from '@shared/data-access/signmap';
import { isBitIntNumberNode, isReferencedNumberNode } from '@domain/utils';
import {
  useCalculatorBitsSheetReferences,
  useCalculatorStore,
} from '@/words/stores/calculator-store';
import {
  getDistance,
  getCurvedPath,
  getConnectionEdges,
  parseConnectionRef,
  isConnectionValid,
  getNodeConnectionDefinitions,
  getNodeDimensions,
  calculateAbsolutePosition,
} from '@/words/features/calculator/helpers/connection-helpers';
import {
  NodeDimensionsProvider,
  useNodeDimensions,
} from '@/words/features/calculator/contexts/node-dimensions-context';
import { NumberNodeMoreMenu } from '@/words/features/calculator/nodes/number/number-node-more-menu';
import { OperatorNode } from '@/words/features/calculator/nodes/operator/operator-node';
import { NumberNode } from '@/words/features/calculator/nodes/number/number-node';
import { SheetProps } from '../types';
import { CalculatorSheetToolbar } from './calculator-sheet-toolbar';
import { NumberLinkMenu } from './number-link-menu';
import styles from './calculator-sheet.module.scss';

const DOT_RADIUS = 6;
const DOT_HOVER_RADIUS = 15;
const DISABLE_NODE_DIMENSIONS = false;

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

function CalculatorSheetInner({ ref }: SheetProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [connectionMousePos, setConnectionMousePos] = useState<{ x: number; y: number } | null>(
    null
  );
  const lastConnectionMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [activeDragData, setActiveDragData] = useState<{
    nodeType: string;
    operation?: string;
  } | null>(null);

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
  const pendingPositionUpdateRef = useRef<{ nodeId: string; x: number; y: number } | null>(null);
  const [dragPathsReady, setDragPathsReady] = useState(false);
  // --- END: Performance-critical drag refs ---

  // RAF for panning
  const pendingPanRef = useRef<{ x: number; y: number } | null>(null);
  const panRafIdRef = useRef<number | null>(null);

  const { dimensions, connectionPoints: measuredConnectionPoints } = useNodeDimensions();

  const sheets = useCalculatorBitsSheetReferences();

  // Setup dnd-kit sensors for both mouse and touch
  const pointerSensor = useSensor(PointerSensor, {
    activationConstraint: {
      distance: 8, // Require 8px movement before drag starts (prevents conflicts with clicks)
    },
  });
  const sensors = useSensors(pointerSensor);

  // Setup droppable zone for the calculator canvas
  const { setNodeRef: setDroppableRef } = useDroppable({
    id: 'calculator-drop-zone',
  });

  // Get all state from store
  const {
    nodes: storeNodes,
    zoom,
    pan,
    connectionVersion,
    dragState,
    connectionState,
    hoveredPointId,
    isPanning,
    panStart,
    spacePressed,
    setDragState,
    setConnectionState,
    setHoveredPointId,
    setIsPanning,
    setPanStart,
    setSpacePressed,
    finalizeNodePosition,
    connectNodes,
    disconnectTransmitterConnection,
    setPan,
    resetZoom,
    removeNode,
    bringNodeToFront,
    getNodeZIndex,
    showMoreMenu,
    showNumberLinkMenu,
    addNode,
  } = useCalculatorStore();

  // Memoize nodes to maintain stable references when data hasn't changed
  const previousNodesRef = useRef<Map<string, CalculatorNode>>(new Map());
  const nodes = useMemo(() => {
    const newNodes = storeNodes.map(node => {
      const prevNode = previousNodesRef.current.get(node.id);
      // Deep equality check for node data
      if (
        prevNode &&
        prevNode.x === node.x &&
        prevNode.y === node.y &&
        prevNode.type === node.type &&
        JSON.stringify(prevNode.connections) === JSON.stringify(node.connections)
      ) {
        // Type-specific comparisons
        let typeSpecificMatch = false;
        if (
          node.type === CalculatorNodeTypes.Number &&
          prevNode.type === CalculatorNodeTypes.Number
        ) {
          typeSpecificMatch =
            prevNode.refId === node.refId &&
            JSON.stringify(prevNode.data) === JSON.stringify(node.data);
        } else if (
          node.type === CalculatorNodeTypes.Operation &&
          prevNode.type === CalculatorNodeTypes.Operation
        ) {
          typeSpecificMatch =
            prevNode.operation === node.operation && prevNode.inputCount === node.inputCount;
        }

        if (typeSpecificMatch) {
          // Data hasn't changed, return previous reference
          return prevNode;
        }
      }
      // Data changed, update cache and return new node
      previousNodesRef.current.set(node.id, node);
      return node;
    });

    // Clean up removed nodes from cache
    const currentIds = new Set(storeNodes.map(n => n.id));
    for (const id of previousNodesRef.current.keys()) {
      if (!currentIds.has(id)) {
        previousNodesRef.current.delete(id);
      }
    }

    return newNodes;
  }, [storeNodes]);

  // Create refs for stable callback dependencies - initialize with dummy values
  const panRef = useRef(pan);
  const zoomRef = useRef(zoom);
  const nodesRef = useRef(nodes);
  const staticConnectionPointMapRef = useRef<Map<string, SheetConnectionPoint>>(new Map());
  const connectionPointMapRef = useRef<Map<string, SheetConnectionPoint>>(new Map());
  const connectionPointsRef = useRef<SheetConnectionPoint[]>([]);
  const spacePressedRef = useRef(spacePressed);
  const bringNodeToFrontRef = useRef(bringNodeToFront);
  const setDragStateRef = useRef(setDragState);
  const removeNodeRef = useRef(removeNode);
  const setConnectionStateRef = useRef(setConnectionState);

  useEffect(() => {
    return () => {
      // Cancel any pending RAF on unmount
      if (dragAnimationRef.current !== null) {
        cancelAnimationFrame(dragAnimationRef.current);
        dragAnimationRef.current = null;
      }
      if (panRafIdRef.current !== null) {
        cancelAnimationFrame(panRafIdRef.current);
        panRafIdRef.current = null;
      }
      setConnectionMousePos(null);
      lastConnectionMousePosRef.current = null;
      pendingPanRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!connectionState || connectionState.type !== 'transmitter') {
      setConnectionMousePos(null);
      lastConnectionMousePosRef.current = null;
    }
  }, [connectionState]);

  // Cancel RAF when drag ends
  useEffect(() => {
    if (!dragState) {
      if (dragAnimationRef.current !== null) {
        cancelAnimationFrame(dragAnimationRef.current);
        dragAnimationRef.current = null;
      }
    }
  }, [dragState]);

  // Handle drag lifecycle
  useLayoutEffect(() => {
    if (dragState && draggedEdgesRef.current.length > 0) {
      // Set paths via setAttribute - this runs on EVERY render during drag
      // to ensure paths are visible even when React sets d=""
      const currentPoints = staticConnectionPointMapRef.current;
      draggedEdgesRef.current.forEach(edge => {
        const fromPointBase = currentPoints.get(edge.fromPointId);
        const toPointBase = currentPoints.get(edge.toPointId);
        if (!fromPointBase || !toPointBase) return;

        edge.element.setAttribute(
          'd',
          getCurvedPath(
            { x: fromPointBase.absoluteX, y: fromPointBase.absoluteY },
            { x: toPointBase.absoluteX, y: toPointBase.absoluteY }
          )
        );
      });

      // Switch to d="" mode after first render
      if (!dragPathsReady) {
        setDragPathsReady(true);
      }
    } else if (!dragState && pendingPositionUpdateRef.current) {
      const { nodeId, x, y } = pendingPositionUpdateRef.current;
      const { updateNodePosition } = useCalculatorStore.getState();
      updateNodePosition(nodeId, x, y);
      finalizeNodePosition(nodeId);

      pendingPositionUpdateRef.current = null;
      draggedElementRef.current = null;
      draggedEdgesRef.current = [];
      setDragPathsReady(false);
    } else if (!dragState) {
      draggedElementRef.current = null;
      draggedEdgesRef.current = [];
      setDragPathsReady(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragState, dragPathsReady]);

  // Cancel pan RAF when panning ends
  useEffect(() => {
    if (!isPanning) {
      if (panRafIdRef.current !== null) {
        cancelAnimationFrame(panRafIdRef.current);
        panRafIdRef.current = null;
      }
      pendingPanRef.current = null;
    }
  }, [isPanning]);

  const staticConnectionPointMap = useMemo(() => {
    const map = new Map<string, SheetConnectionPoint>();
    nodes.forEach(node => {
      const definitions = getNodeConnectionDefinitions(node);
      const defaultDimensions = getNodeDimensions(node);
      const measuredDimensions = dimensions.get(node.id);

      // Use pending position ONLY if drag has ended (not during drag)
      const nodeX =
        !dragState && pendingPositionUpdateRef.current?.nodeId === node.id
          ? pendingPositionUpdateRef.current.x
          : node.x;
      const nodeY =
        !dragState && pendingPositionUpdateRef.current?.nodeId === node.id
          ? pendingPositionUpdateRef.current.y
          : node.y;

      definitions.forEach(def => {
        const dims = {
          width: measuredDimensions?.width ?? defaultDimensions.width,
          height: measuredDimensions?.height ?? defaultDimensions.height,
          headerHeight: measuredDimensions?.headerHeight ?? defaultDimensions.headerHeight,
        };

        const calculated = calculateAbsolutePosition(nodeX, nodeY, dims, def.x, def.y);
        const measured = measuredConnectionPoints.get(`${node.id}::${def.id}`);
        const absoluteX = measured?.x ?? calculated.x;
        const absoluteY = measured?.y ?? calculated.y;

        map.set(`${node.id}::${def.id}`, {
          nodeId: node.id,
          id: def.id,
          type: def.type,
          dataType: def.dataType,
          label: def.label,
          x: def.x,
          y: def.y,
          absoluteX,
          absoluteY,
        });
      });
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, dimensions, measuredConnectionPoints]);

  // This map is now primarily for initial render and connection-dragging.
  // During node-dragging, it's bypassed by direct DOM updates.
  const connectionPointMap = useMemo(() => {
    return staticConnectionPointMap;
  }, [staticConnectionPointMap]);

  // Optimize: Avoid creating array when not needed for hover detection
  const connectionPoints = useMemo<SheetConnectionPoint[]>(() => {
    // This array is only needed for connection hover detection, which is not active during a node drag.
    if (dragState) {
      return [];
    }
    return Array.from(connectionPointMap.values());
  }, [connectionPointMap, dragState]);

  // Update refs with current values after all memoized values are computed
  panRef.current = pan;
  zoomRef.current = zoom;
  nodesRef.current = nodes;
  staticConnectionPointMapRef.current = staticConnectionPointMap;
  connectionPointMapRef.current = connectionPointMap;
  connectionPointsRef.current = connectionPoints;
  spacePressedRef.current = spacePressed;
  bringNodeToFrontRef.current = bringNodeToFront;
  setDragStateRef.current = setDragState;
  removeNodeRef.current = removeNode;
  setConnectionStateRef.current = setConnectionState;

  const nodeValues = useMemo(() => {
    const nodeMap = new Map<string, CalculatorNode>();
    nodes.forEach(node => {
      nodeMap.set(node.id, node);
    });

    type ComputedValue = { value: bigint; bits: BitIntResolution } | null;
    const valueCache = new Map<string, ComputedValue>();

    const calculate = (nodeId: string, visited: Set<string>): ComputedValue => {
      if (valueCache.has(nodeId)) {
        return valueCache.get(nodeId) ?? null;
      }

      if (visited.has(nodeId)) {
        valueCache.set(nodeId, null);
        return null;
      }

      visited.add(nodeId);

      const node = nodeMap.get(nodeId);
      if (!node) {
        visited.delete(nodeId);
        valueCache.set(nodeId, null);
        return null;
      }

      let computed: ComputedValue = null;

      if (node.type === CalculatorNodeTypes.Number) {
        if (isReferencedNumberNode(node)) {
          const referencedSheet = sheets.get(node.refId);
          if (referencedSheet) {
            computed = {
              value: referencedSheet.int.getValue(),
              bits: referencedSheet.int.getResolution(),
            };
          }
        } else if (isBitIntNumberNode(node)) {
          computed = {
            value: node.data.int.getValue(),
            bits: node.data.int.getResolution(),
          };
        }
      } else if (node.type === CalculatorNodeTypes.Operation) {
        if (node.operation === BitOperations.BitwiseNot) {
          const inputAConnection = node.connections['input-a'];
          if (inputAConnection && typeof inputAConnection === 'string') {
            const parsed = parseConnectionRef(inputAConnection);
            if (parsed) {
              const inputA = calculate(parsed.nodeId, visited);
              if (inputA !== null) {
                // Mask to input's bit width to preserve resolution
                const mask = (1n << BigInt(inputA.bits)) - 1n;
                const result = ~inputA.value & mask;
                computed = { value: result, bits: inputA.bits };
              }
            }
          }
        } else if (
          node.operation === BitOperations.BitwiseAnd ||
          node.operation === BitOperations.BitwiseOr ||
          node.operation === BitOperations.BitwiseXor
        ) {
          const inputCount = node.inputCount ?? 2;
          const labels = ['a', 'b', 'c', 'd', 'e', 'f'];
          const inputs: NonNullable<ComputedValue>[] = [];

          for (let i = 0; i < inputCount; i++) {
            const inputConnection = node.connections[`input-${labels[i]}`];
            if (inputConnection && typeof inputConnection === 'string') {
              const parsed = parseConnectionRef(inputConnection);
              if (parsed) {
                const value = calculate(parsed.nodeId, visited);
                if (value !== null) {
                  inputs.push(value);
                }
              }
            }
          }

          if (inputs.length >= 2) {
            // Use the largest bit width among inputs
            const maxBits = Math.max(...inputs.map(inp => inp.bits)) as BitIntResolution;

            // Safety check
            if (!maxBits || isNaN(maxBits)) {
              computed = null;
            } else {
              let result = inputs[0].value;

              for (let i = 1; i < inputs.length; i++) {
                switch (node.operation) {
                  case BitOperations.BitwiseAnd:
                    result = result & inputs[i].value;
                    break;
                  case BitOperations.BitwiseOr:
                    result = result | inputs[i].value;
                    break;
                  case BitOperations.BitwiseXor:
                    result = result ^ inputs[i].value;
                    break;
                }
              }

              // Mask to max bit width
              const mask = (1n << BigInt(maxBits)) - 1n;
              computed = { value: result & mask, bits: maxBits };
            }
          }
        } else {
          const inputAConnection = node.connections['input-a'];
          const inputBConnection = node.connections['input-b'];

          let inputA: ComputedValue = null;
          let inputB: ComputedValue = null;

          if (inputAConnection && typeof inputAConnection === 'string') {
            const parsed = parseConnectionRef(inputAConnection);
            if (parsed) {
              inputA = calculate(parsed.nodeId, visited);
            }
          }

          if (inputBConnection && typeof inputBConnection === 'string') {
            const parsed = parseConnectionRef(inputBConnection);
            if (parsed) {
              inputB = calculate(parsed.nodeId, visited);
            }
          }

          if (inputA !== null && inputB !== null) {
            // Type narrowing: inputA and inputB are guaranteed non-null here
            const validInputA: NonNullable<ComputedValue> = inputA;
            const validInputB: NonNullable<ComputedValue> = inputB;

            // Use the bit width of the value being shifted (inputA)
            const resultBits = validInputA.bits;
            const mask = (1n << BigInt(resultBits)) - 1n;
            // Convert shift amount to Number (BigInt shift requires Number)
            const shiftAmount = validInputB.value;

            switch (node.operation) {
              case BitOperations.ShiftLeft:
                computed = { value: (validInputA.value << shiftAmount) & mask, bits: resultBits };
                break;
              case BitOperations.ShiftRight:
                // For signed right shift, preserve sign bit within the bit width
                computed = { value: validInputA.value >> shiftAmount, bits: resultBits };
                break;
              case BitOperations.ShiftRightUnsigned: {
                // Unsigned right shift: mask to bit width first, then shift
                const unsigned = validInputA.value & mask;
                computed = { value: unsigned >> shiftAmount, bits: resultBits };
                break;
              }
            }
          }
        }
      }

      visited.delete(nodeId);
      valueCache.set(nodeId, computed);
      return computed;
    };

    const visited = new Set<string>();
    nodes.forEach(node => {
      if (!valueCache.has(node.id)) {
        calculate(node.id, visited);
      }
    });

    return valueCache;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, connectionVersion, sheets]);

  // Implement SheetRef interface
  useImperativeHandle(ref, () => ({
    reset: () => {
      resetZoom();
    },
  }));

  // Handle keyboard events
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !spacePressed) {
        e.preventDefault();
        setSpacePressed(true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(false);
        setIsPanning(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [spacePressed, setSpacePressed, setIsPanning]);

  // Global mouse up handler for connections (in case mouse leaves container)
  useEffect(() => {
    if (!connectionState) return;

    const handleGlobalMouseUp = (_e: MouseEvent) => {
      handleMouseUp();
    };

    window.addEventListener('mouseup', handleGlobalMouseUp);
    return () => {
      window.removeEventListener('mouseup', handleGlobalMouseUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionState]);

  // Get SVG point from mouse event
  // Use refs to avoid recreating this callback when pan/zoom change
  const getSVGPoint = useCallback((e: React.MouseEvent) => {
    if (!containerRef.current) return { x: 0, y: 0 };
    const rect = containerRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left - panRef.current.x) / zoomRef.current;
    const y = (e.clientY - rect.top - panRef.current.y) / zoomRef.current;
    return { x, y };
  }, []);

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
          { x: fromPoint.absoluteX, y: fromPoint.absoluteY },
          { x: toPoint.absoluteX, y: toPoint.absoluteY }
        )
      );
    });
  }, [dragState]);

  // Animate drag via direct DOM manipulation
  const animateDrag = useCallback(() => {
    if (!dragState || !draggedElementRef.current) {
      dragAnimationRef.current = null;
      return;
    }

    updateDragVisuals();
    dragAnimationRef.current = requestAnimationFrame(animateDrag);
  }, [dragState, updateDragVisuals]);

  // --- START: New Direct DOM Drag Logic ---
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
    [getSVGPoint, animateDrag]
  );

  const handleNodeMoreMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>, nodeId: string) => {
      const node = nodesRef.current.find(n => n.id === nodeId);
      if (node) {
        showMoreMenu(e.currentTarget, node);
      }
    },
    [showMoreMenu]
  );

  // Handle node delete - stable with no dependencies
  const handleNodeDelete = useCallback((e: React.MouseEvent, nodeId: string) => {
    e.stopPropagation();
    removeNodeRef.current(nodeId);
  }, []);

  // Handle node click to bring to front - stable with no dependencies
  const handleNodeClick = useCallback((e: React.MouseEvent, nodeId: string) => {
    bringNodeToFrontRef.current(nodeId);
  }, []);
  // --- END: New Direct DOM Drag Logic ---

  // Handle connection dot mouse down - stable with minimal dependencies
  const handleConnectionMouseDown = useCallback(
    (
      e: React.MouseEvent,
      nodeId: string,
      pointId: string,
      type: CalculatorConnectionPointType,
      _label?: string
    ) => {
      if (spacePressedRef.current) return;
      e.stopPropagation();
      e.preventDefault();

      const svgPoint = getSVGPoint(e);
      setConnectionMousePos(svgPoint);
      lastConnectionMousePosRef.current = svgPoint;

      if (type === 'transmitter') {
        setConnectionStateRef.current({ pointId, nodeId, type });
      } else {
        // Receiver - read the connection stored on this receiver
        const currentNodes = useCalculatorStore.getState().nodes;
        const receiverNode = currentNodes.find(n => n.id === nodeId);

        if (!receiverNode || !receiverNode.connections) {
          return;
        }

        const connectionRef = receiverNode.connections[pointId];

        if (!connectionRef || typeof connectionRef !== 'string') {
          return;
        }

        const parsed = parseConnectionRef(connectionRef);
        if (!parsed) {
          return;
        }

        // Set connection state to drag from the transmitter end
        setConnectionStateRef.current({
          pointId: parsed.pointId,
          nodeId: parsed.nodeId,
          type: 'transmitter',
          originalReceiverNodeId: nodeId,
          originalReceiverPointId: pointId,
        });
      }
    },
    [getSVGPoint, setConnectionMousePos]
  );

  // Handle container mouse down (for panning)
  const handleContainerMouseDown = (e: React.MouseEvent) => {
    if (spacePressed) {
      setIsPanning(true);
      setPanStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
    }
  };

  // Handle mouse move
  const handleMouseMove = (e: React.MouseEvent) => {
    // Handle panning with RAF batching
    if (isPanning && panStart) {
      const newPan = {
        x: e.clientX - panStart.x,
        y: e.clientY - panStart.y,
      };

      // Store the pending pan
      pendingPanRef.current = newPan;

      // Schedule update if not already scheduled
      if (panRafIdRef.current === null) {
        panRafIdRef.current = requestAnimationFrame(() => {
          panRafIdRef.current = null;
          if (pendingPanRef.current !== null) {
            setPan(pendingPanRef.current);
          }
        });
      }
      return;
    }

    const svgPoint = getSVGPoint(e);

    // Handle node dragging with direct DOM manipulation
    if (dragState) {
      latestDragPositionRef.current = {
        x: svgPoint.x - dragState.offsetX,
        y: svgPoint.y - dragState.offsetY,
      };

      if (dragAnimationRef.current === null) {
        dragAnimationRef.current = requestAnimationFrame(animateDrag);
      }
      return;
    }

    if (connectionState?.type === 'transmitter') {
      const last = lastConnectionMousePosRef.current;
      if (!last || Math.abs(last.x - svgPoint.x) > 0.1 || Math.abs(last.y - svgPoint.y) > 0.1) {
        lastConnectionMousePosRef.current = svgPoint;
        setConnectionMousePos(svgPoint);
      }
    }
    // Handle connection preview hover detection
    if (connectionState && connectionState.type === 'transmitter') {
      let foundHover: string | null = null;

      for (const point of connectionPointsRef.current) {
        if (point.type !== 'receiver') continue;
        if (point.nodeId === connectionState.nodeId) continue;

        // Skip the original receiver when dragging from it
        if (
          connectionState.originalReceiverNodeId &&
          connectionState.originalReceiverPointId &&
          point.nodeId === connectionState.originalReceiverNodeId &&
          point.id === connectionState.originalReceiverPointId
        ) {
          continue;
        }

        const distance = getDistance(svgPoint, { x: point.absoluteX, y: point.absoluteY });
        if (distance <= DOT_HOVER_RADIUS) {
          foundHover = `${point.nodeId}::${point.id}`;
          break;
        }
      }

      if (foundHover !== hoveredPointId) {
        setHoveredPointId(foundHover);
      }
    }
  };

  // Handle mouse up
  const handleMouseUp = () => {
    if (isPanning) {
      setIsPanning(false);
      return;
    }

    // Cancel any pending RAF
    if (dragAnimationRef.current !== null) {
      cancelAnimationFrame(dragAnimationRef.current);
      dragAnimationRef.current = null;
    }

    // Finalize drag - persist final position
    if (dragState) {
      const { x: finalX, y: finalY } = latestDragPositionRef.current;

      // Store the pending update to be applied in useLayoutEffect
      // This ensures the position update happens synchronously with dragState clearing
      pendingPositionUpdateRef.current = {
        nodeId: dragState.nodeId,
        x: finalX,
        y: finalY,
      };

      // Clean up DOM transform immediately so React's render uses correct position
      if (draggedElementRef.current) {
        draggedElementRef.current.style.transform = '';
      }

      // Clear drag state, which will trigger useLayoutEffect to apply the position
      setDragState(null);
    }

    // Handle connection completion
    if (connectionState && connectionState.type === 'transmitter') {
      const fromPoint = connectionPointMapRef.current.get(
        `${connectionState.nodeId}::${connectionState.pointId}`
      );

      // Check if we're dragging from a receiver (reconnecting)
      const isDraggingFromReceiver =
        connectionState.originalReceiverNodeId && connectionState.originalReceiverPointId;

      let connectionMade = false;
      let releasedOnOriginal = false;

      // Check if released on the original receiver (when dragging from receiver)
      if (isDraggingFromReceiver && connectionMousePos) {
        const originalPoint = connectionPointMapRef.current.get(
          `${connectionState.originalReceiverNodeId}::${connectionState.originalReceiverPointId}`
        );
        if (originalPoint) {
          const distance = getDistance(connectionMousePos, {
            x: originalPoint.absoluteX,
            y: originalPoint.absoluteY,
          });
          if (distance <= DOT_HOVER_RADIUS) {
            releasedOnOriginal = true;
          }
        }
      }

      if (hoveredPointId && !releasedOnOriginal && connectionState?.type === 'transmitter') {
        // Mouse up on a receiver dot (and not the original one)
        const parts = hoveredPointId.split('::');
        if (parts.length === 2) {
          const toNodeId = parts[0];
          const toPointId = parts[1];
          const toPoint = connectionPointMapRef.current.get(`${toNodeId}::${toPointId}`);

          if (fromPoint && toPoint && isConnectionValid(fromPoint, toPoint, nodesRef.current)) {
            // If dragging from receiver, remove the old connection first
            if (
              isDraggingFromReceiver &&
              connectionState.originalReceiverNodeId &&
              connectionState.originalReceiverPointId
            ) {
              disconnectTransmitterConnection(
                connectionState.nodeId,
                connectionState.pointId,
                connectionState.originalReceiverNodeId,
                connectionState.originalReceiverPointId
              );
            }
            // Connect to new receiver
            connectNodes(fromPoint.nodeId, fromPoint.id, toPoint.nodeId, toPoint.id);
            connectionMade = true;
          }
        }
      }

      // If dragging from receiver and didn't make a new connection and didn't release on original, disconnect
      if (
        isDraggingFromReceiver &&
        !connectionMade &&
        !releasedOnOriginal &&
        connectionState.originalReceiverNodeId &&
        connectionState.originalReceiverPointId
      ) {
        disconnectTransmitterConnection(
          connectionState.nodeId,
          connectionState.pointId,
          connectionState.originalReceiverNodeId,
          connectionState.originalReceiverPointId
        );
      }
    }

    setDragState(null);
    setConnectionState(null);
    setHoveredPointId(null);
    setConnectionMousePos(null);
    lastConnectionMousePosRef.current = null;
  };

  // Handle wheel for zoom
  const handleWheel = (e: React.WheelEvent) => {
    // e.preventDefault(); // Unable to preventDefault inside passive event listener invocation.
    if (!containerRef.current) return;

    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    const rect = containerRef.current.getBoundingClientRect();

    useCalculatorStore.getState().updateZoom(delta, e.clientX, e.clientY, rect);
  };

  // Get connection edges for rendering - memo based on connection structure only
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const connectionEdges = useMemo(() => getConnectionEdges(nodes), [nodes, connectionVersion]);

  // Optimize: Skip updating connection edge positions during drag to reduce overhead
  // The edges will update when drag ends
  const shouldUpdateConnectionsDuringDrag = false; // Set to true for smoother connections, false for better performance

  // Handle drag start from toolbar buttons
  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragId(event.active.id as string);
    const dragData = event.active.data.current as { nodeType: string; operation?: string };
    setActiveDragData(dragData);
  }, []);

  // Handle drag end from toolbar buttons
  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, delta } = event;

      // Get the node type and operation from the dragged item
      const { nodeType, operation } = active.data.current as {
        nodeType: string;
        operation?: string;
      };

      // Calculate drop position in canvas coordinates
      if (!containerRef.current) {
        setActiveDragId(null);
        setActiveDragData(null);
        return;
      }

      const rect = containerRef.current.getBoundingClientRect();

      // Get initial position from activator event with proper type guards
      let clientX: number;
      let clientY: number;

      if (event.activatorEvent instanceof MouseEvent) {
        clientX = event.activatorEvent.clientX;
        clientY = event.activatorEvent.clientY;
      } else if (
        event.activatorEvent instanceof TouchEvent &&
        event.activatorEvent.touches.length > 0
      ) {
        clientX = event.activatorEvent.touches[0].clientX;
        clientY = event.activatorEvent.touches[0].clientY;
      } else {
        setActiveDragId(null);
        setActiveDragData(null);
        return;
      }

      // Add delta to get final position
      const finalX = clientX + delta.x;
      const finalY = clientY + delta.y;

      // Check if drop is within canvas bounds
      if (finalX < rect.left || finalX > rect.right || finalY < rect.top || finalY > rect.bottom) {
        setActiveDragId(null);
        setActiveDragData(null);
        return;
      }

      // Convert to canvas coordinates accounting for pan and zoom
      const x = (finalX - rect.left - pan.x) / zoom;
      const y = (finalY - rect.top - pan.y) / zoom;

      // Handle number-link drop - show menu to select which number sheet
      if (nodeType === 'number-link') {
        // Create a temporary anchor element at the drop position for the menu
        const tempAnchor = document.createElement('div');
        tempAnchor.style.position = 'fixed';
        tempAnchor.style.left = `${finalX}px`;
        tempAnchor.style.top = `${finalY}px`;
        tempAnchor.style.width = '1px';
        tempAnchor.style.height = '1px';
        document.body.appendChild(tempAnchor);

        // Show the menu with drop position
        showNumberLinkMenu(tempAnchor, { x, y });

        // Clean up temp anchor when menu closes
        setTimeout(() => {
          if (document.body.contains(tempAnchor)) {
            document.body.removeChild(tempAnchor);
          }
        }, 100);

        setActiveDragId(null);
        setActiveDragData(null);
        return;
      }

      // Create the node at drop position
      if (nodeType === CalculatorNodeTypes.Number) {
        const newNode: CalculatorNode = {
          id: `node-${Date.now()}`,
          type: CalculatorNodeTypes.Number,
          x,
          y,
          refId: null,
          data: {
            int: new BitInt(0n, 32),
            signMap: new SignMap(),
          },
          connections: {
            output: null,
          },
        };
        addNode(newNode);
      } else if (nodeType === CalculatorNodeTypes.Operation && operation) {
        // Check if this operation supports dynamic inputs
        const supportsDynamicInputs =
          operation === BitOperations.BitwiseAnd ||
          operation === BitOperations.BitwiseOr ||
          operation === BitOperations.BitwiseXor;

        const newNode: CalculatorNode = {
          id: `node-${Date.now()}`,
          type: CalculatorNodeTypes.Operation,
          x,
          y,
          operation: operation as BitOperation,
          ...(supportsDynamicInputs && { inputCount: 2 }),
          connections:
            operation === BitOperations.BitwiseNot
              ? {
                  'input-a': null,
                  output: null,
                }
              : {
                  'input-a': null,
                  'input-b': null,
                  output: null,
                },
        };
        addNode(newNode);
      }

      // Clear active drag
      setActiveDragId(null);
      setActiveDragData(null);
    },
    [addNode, pan.x, pan.y, showNumberLinkMenu, zoom]
  );

  // Get overlay content based on active drag
  const getOverlayContent = () => {
    if (!activeDragId || !activeDragData) return null;

    const { nodeType, operation } = activeDragData;

    let label = '';
    let backgroundColor = '';

    if (nodeType === 'number-link') {
      label = 'Number Link';
      backgroundColor = themeColor('tools.words.sheets.calculator.nodes.numberReference.accent');
    } else if (nodeType === CalculatorNodeTypes.Number) {
      label = 'Number';
      backgroundColor = themeColor('tools.words.sheets.calculator.nodes.numberAtomic.accent');
    } else if (nodeType === CalculatorNodeTypes.Operation) {
      backgroundColor = themeColor('tools.words.sheets.calculator.nodes.operationBitwise.accent');
      if (operation === BitOperations.BitwiseAnd) label = 'AND';
      else if (operation === BitOperations.BitwiseOr) label = 'OR';
      else if (operation === BitOperations.BitwiseXor) label = 'XOR';
      else if (operation === BitOperations.BitwiseNot) label = 'NOT';
    }

    if (!label) return null;

    const textColor = themeColor('tools.words.sheets.calculator.nodes.text');

    return (
      <button
        style={{
          padding: '0.375rem 0.75rem',
          fontSize: '0.875rem',
          fontWeight: 500,
          borderRadius: '0.375rem',
          border: 'none',
          backgroundColor,
          color: textColor,
          cursor: 'grabbing',
          boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.3)',
        }}
      >
        {label}
      </button>
    );
  };

  return (
    <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <DragOverlay dropAnimation={null}>{getOverlayContent()}</DragOverlay>
      <div className={styles.root}>
        {/* Toolbar */}
        <CalculatorSheetToolbar />
        <NumberNodeMoreMenu />
        <NumberLinkMenu />

        {/* Main canvas */}
        <div
          ref={node => {
            if (node) {
              containerRef.current = node;
              setDroppableRef(node);
            }
          }}
          data-calculator-container="true"
          className={styles.container}
          style={
            {
              '--calculator-sheet-background': themeColor(
                'tools.words.sheets.calculator.background'
              ),
              cursor: isPanning ? 'grabbing' : spacePressed ? 'grab' : 'default',
            } as React.CSSProperties
          }
          onWheel={handleWheel}
          onMouseDown={handleContainerMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
        >
          {/* SVG for connections */}
          <svg className={styles.svgConnections}>
            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {(() => {
                // Optimize: Use static map for connections during drag if shouldUpdateConnectionsDuringDrag is false
                const mapForConnections =
                  !shouldUpdateConnectionsDuringDrag && dragState
                    ? staticConnectionPointMap
                    : connectionPointMap;

                return connectionEdges.map((edge, idx) => {
                  // Skip rendering connection being dragged from receiver
                  if (
                    connectionState?.originalReceiverNodeId === edge.toNodeId &&
                    connectionState?.originalReceiverPointId === edge.toPointId
                  ) {
                    return null;
                  }

                  const fromPoint = mapForConnections.get(
                    `${edge.fromNodeId}::${edge.fromPointId}`
                  );
                  const toPoint = mapForConnections.get(`${edge.toNodeId}::${edge.toPointId}`);

                  if (!fromPoint || !toPoint) return null;

                  const edgeId = `edge-${edge.fromNodeId}-${edge.fromPointId}-${edge.toNodeId}-${edge.toPointId}`;

                  const isConnectedToDraggedNode =
                    dragState &&
                    (edge.fromNodeId === dragState.nodeId || edge.toNodeId === dragState.nodeId);

                  // Only use d="" after paths are ready (prevents flicker)
                  const useEmptyPath = isConnectedToDraggedNode && dragPathsReady;

                  return (
                    <path
                      id={edgeId}
                      key={`${edge.fromNodeId}-${edge.fromPointId}-${edge.toNodeId}-${edge.toPointId}-${idx}`}
                      d={
                        useEmptyPath
                          ? ''
                          : getCurvedPath(
                              { x: fromPoint.absoluteX, y: fromPoint.absoluteY },
                              { x: toPoint.absoluteX, y: toPoint.absoluteY }
                            )
                      }
                      stroke="#3b82f6"
                      strokeWidth="1"
                      fill="none"
                      strokeLinecap="round"
                    />
                  );
                });
              })()}

              {/* Render connection preview */}
              {connectionState?.type === 'transmitter' &&
                connectionMousePos &&
                (() => {
                  const fromPoint = connectionPointMap.get(
                    `${connectionState.nodeId}::${connectionState.pointId}`
                  );
                  if (!fromPoint) return null;

                  return (
                    <path
                      d={getCurvedPath(
                        { x: fromPoint.absoluteX, y: fromPoint.absoluteY },
                        connectionMousePos
                      )}
                      stroke="#3b82f6"
                      strokeWidth="3"
                      fill="none"
                      strokeLinecap="round"
                      strokeDasharray="5,5"
                      opacity="0.6"
                    />
                  );
                })()}
            </g>
          </svg>

          {/* Render nodes */}
          <div
            className={styles.nodesContainer}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            }}
          >
            {nodes.map(node => {
              const value = nodeValues.get(node.id) ?? null;

              // Use pending position if available (during drag finalization)
              const nodeWithPosition =
                pendingPositionUpdateRef.current?.nodeId === node.id
                  ? {
                      ...node,
                      x: pendingPositionUpdateRef.current.x,
                      y: pendingPositionUpdateRef.current.y,
                    }
                  : node;

              // When using direct DOM manipulation, we no longer pass dragOffset.
              // The transform is applied directly to the element.
              if (nodeWithPosition.type === CalculatorNodeTypes.Number) {
                return (
                  <NumberNode
                    key={nodeWithPosition.id}
                    nodeId={nodeWithPosition.id}
                    node={nodeWithPosition}
                    value={value}
                    spacePressed={spacePressed}
                    hoveredPointId={hoveredPointId}
                    dotRadius={DOT_RADIUS}
                    zIndex={getNodeZIndex(nodeWithPosition.id)}
                    onDragStart={handleNodeDragStart}
                    onConnectionMouseDown={handleConnectionMouseDown}
                    onMoreMenu={handleNodeMoreMenu}
                    onDelete={handleNodeDelete}
                    onClick={handleNodeClick}
                  />
                );
              } else if (nodeWithPosition.type === CalculatorNodeTypes.Operation) {
                return (
                  <OperatorNode
                    key={nodeWithPosition.id}
                    nodeId={nodeWithPosition.id}
                    node={nodeWithPosition}
                    value={value}
                    spacePressed={spacePressed}
                    hoveredPointId={hoveredPointId}
                    dotRadius={DOT_RADIUS}
                    zIndex={getNodeZIndex(nodeWithPosition.id)}
                    onDragStart={handleNodeDragStart}
                    onConnectionMouseDown={handleConnectionMouseDown}
                    onDelete={handleNodeDelete}
                    onClick={handleNodeClick}
                  />
                );
              }

              return null;
            })}
          </div>
        </div>
      </div>
    </DndContext>
  );
}

export function CalculatorSheet(props: SheetProps) {
  return (
    <NodeDimensionsProvider disabled={DISABLE_NODE_DIMENSIONS}>
      <CalculatorSheetInner {...props} />
    </NodeDimensionsProvider>
  );
}
