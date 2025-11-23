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
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  DragOverlay,
} from '@dnd-kit/core';
import { Point } from '@shared/tools/words/domain/sheet';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import {
  CalculatorNodeTypes,
  CalculatorConnectionPointType,
  CalculatorNode,
} from '@shared/tools/words/domain/nodes';
import { themeColor } from '@shared/theme/theme';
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
  isConnectionInvalid,
} from '@/words/features/calculator/helpers/connection-helpers';
import {
  NodeDimensionsProvider,
  useNodeDimensions,
} from '@/words/features/calculator/contexts/node-dimensions-context';
import { NumberNodeMoreMenu } from '@/words/features/calculator/nodes/number/number-node-more-menu';
import { OperatorNode } from '@/words/features/calculator/nodes/operator/operator-node';
import { NumberNode } from '@/words/features/calculator/nodes/number/number-node';
import { MapperNode } from '@/words/features/calculator/nodes/mapper/mapper-node';
import { SelectorNode } from '@/words/features/calculator/nodes/selector/selector-node';
import { useNodeValues } from '@/words/features/calculator/hooks/use-node-values';
import { useDragAnimation } from '@/words/features/calculator/hooks/use-drag-animation';
import { useToolbarDragDrop } from '@/words/features/calculator/hooks/use-toolbar-drag-drop';
import { useWordsSettings } from '@/words/stores/words-settings';
import { SheetProps } from '../types';
import { CalculatorSheetToolbar } from './calculator-sheet-toolbar';
import { NumberLinkMenu } from './number-link-menu';
import styles from './calculator-sheet.module.scss';
import { SelectorMenu } from './selector-menu';
import { MapperMenu } from './mapper-menu';

const DOT_RADIUS = 6;
const DOT_HOVER_RADIUS = 15;
const DISABLE_NODE_DIMENSIONS = false; // Disable dimension measurements, use only stored connection points
const DEBUG_LOGGING = false; // Enable debug logging (slows down rendering)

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
  const [connectionMousePos, setConnectionMousePos] = useState<Point | null>(null);
  const lastConnectionMousePosRef = useRef<Point | null>(null);
  const pendingPositionUpdateRef = useRef<{ nodeId: string; x: number; y: number } | null>(null);

  // RAF for panning
  const pendingPanRef = useRef<Point | null>(null);
  const panRafIdRef = useRef<number | null>(null);

  // RAF for zooming
  const pendingZoomRef = useRef<{
    delta: number;
    mouseX: number;
    mouseY: number;
    containerRect: DOMRect;
  } | null>(null);
  const zoomRafIdRef = useRef<number | null>(null);

  // Track if mouse is over a node (for cursor styling when dragLock is enabled)
  const [isOverNode, setIsOverNode] = useState(false);

  const { dimensions, measurementsReady, getConnectionPointPosition, resetMeasurements } =
    useNodeDimensions();

  const sheets = useCalculatorBitsSheetReferences();

  // Get dragLock setting
  const settings = useWordsSettings();
  const dragLock = settings.sheets.calculator.dragLock;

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
    sheetId,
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
    showMapperMenu,
    showSelectorMenu,
    addNode,
    storedConnectionPoints,
    updateConnectionPoints,
  } = useCalculatorStore();

  // Reset measurements SYNCHRONOUSLY when sheet changes (before browser paint)
  const previousSheetIdRef = useRef<string>(sheetId);
  useLayoutEffect(() => {
    if (sheetId !== previousSheetIdRef.current) {
      resetMeasurements?.();
      previousSheetIdRef.current = sheetId;
    }
  }, [sheetId, resetMeasurements]);

  // Connection points are synchronized via setSheet() (called synchronously in setActiveSheet)
  // Calculator-store is the single source of truth for all calculator sheet state
  const storedPoints = storedConnectionPoints ?? {};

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
        } else if (
          node.type === CalculatorNodeTypes.Selector &&
          prevNode.type === CalculatorNodeTypes.Selector
        ) {
          typeSpecificMatch = prevNode.selectorType === node.selectorType;
        } else if (
          node.type === CalculatorNodeTypes.Mapper &&
          prevNode.type === CalculatorNodeTypes.Mapper
        ) {
          typeSpecificMatch = prevNode.mapType === node.mapType;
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

  // Get SVG point from mouse event (needed by hooks)
  const getSVGPoint = useCallback((e: React.MouseEvent) => {
    if (!containerRef.current) return { x: 0, y: 0 };
    const rect = containerRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left - panRef.current.x) / zoomRef.current;
    const y = (e.clientY - rect.top - panRef.current.y) / zoomRef.current;
    return { x, y };
  }, []);

  // Use custom hooks
  const {
    draggedElementRef,
    draggedEdgesRef,
    latestDragPositionRef,
    dragAnimationRef,
    dragPathsReady,
    setDragPathsReady,
    handleNodeDragStart,
    animateDrag,
  } = useDragAnimation({
    dragState,
    staticConnectionPointMapRef,
    nodesRef,
    spacePressedRef,
    bringNodeToFrontRef,
    setDragStateRef,
    getSVGPoint,
  });

  const { handleDragStart, handleDragEnd, getOverlayContent } = useToolbarDragDrop({
    containerRef,
    pan,
    zoom,
    addNode,
    showNumberLinkMenu,
    showMapperMenu,
    showSelectorMenu,
  });

  const { valueCache: nodeValues, bitResolutionMap: nodeBitResolutionsRaw } = useNodeValues(
    nodes,
    connectionVersion,
    sheets
  );

  // Memoize nodeBitResolutions to prevent unnecessary re-renders of ALL nodes
  // Only create a new Map if the content actually changed
  const prevBitResolutionsRef = useRef<Map<string, BitIntResolution>>(new Map());
  const nodeBitResolutions = useMemo(() => {
    // Check if content changed
    if (nodeBitResolutionsRaw.size !== prevBitResolutionsRef.current.size) {
      prevBitResolutionsRef.current = nodeBitResolutionsRaw;
      return nodeBitResolutionsRaw;
    }

    // Deep equality check
    let hasChanged = false;
    for (const [key, value] of nodeBitResolutionsRaw.entries()) {
      if (prevBitResolutionsRef.current.get(key) !== value) {
        hasChanged = true;
        break;
      }
    }

    if (hasChanged) {
      prevBitResolutionsRef.current = nodeBitResolutionsRaw;
      return nodeBitResolutionsRaw;
    }

    // Content hasn't changed, return previous reference to preserve React.memo
    return prevBitResolutionsRef.current;
  }, [nodeBitResolutionsRaw]);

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
        if (zoomRafIdRef.current !== null) {
          cancelAnimationFrame(zoomRafIdRef.current);
          zoomRafIdRef.current = null;
        }
      }
      setConnectionMousePos(null);
      lastConnectionMousePosRef.current = null;
      pendingPanRef.current = null;
      pendingZoomRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
            { x: fromPointBase.absoluteX, y: fromPointBase.absoluteY, relativeX: fromPointBase.x },
            { x: toPointBase.absoluteX, y: toPointBase.absoluteY, relativeX: toPointBase.x }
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

  // Reset isOverNode when dragLock is disabled
  useEffect(() => {
    if (!dragLock && isOverNode) {
      setIsOverNode(false);
    }
  }, [dragLock, isOverNode]);

  const staticConnectionPointMap = useMemo(() => {
    const map = new Map<string, SheetConnectionPoint>();

    let storedCount = 0;
    let calculatedCount = 0;
    const sampleMissingKeys: string[] = [];
    const effectiveKeys = Object.keys(storedPoints);

    nodes.forEach(node => {
      const definitions = getNodeConnectionDefinitions(node);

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
        const pointKey = `${node.id}::${def.id}`;

        let absoluteX: number;
        let absoluteY: number;

        // Priority logic:
        // - ALWAYS use cache if it exists (prevents flicker on tab switch even if stale measurements exist)
        // - Only use measured positions when no cache (first load) AND measurements are ready
        // - Fall back to calculated if neither cache nor measurements exist
        const stored = storedPoints[pointKey];
        const measured =
          !stored && measurementsReady ? getConnectionPointPosition(node.id, def.id) : undefined;

        if (stored) {
          // Use cached position - always prefer cache to prevent tab switch flicker
          absoluteX = stored.x;
          absoluteY = stored.y;
          storedCount++;
        } else if (measured) {
          // Use fresh measured position when no cache exists
          absoluteX = measured.x;
          absoluteY = measured.y;
          storedCount++;
        } else {
          // Calculate from node dimensions (first render before any measurements/cache)
          const defaultDimensions = getNodeDimensions(node);
          const measuredDimensions = dimensions.get(node.id);
          const dims = {
            width: measuredDimensions?.width ?? defaultDimensions.width,
            height: measuredDimensions?.height ?? defaultDimensions.height,
            headerHeight: measuredDimensions?.headerHeight ?? defaultDimensions.headerHeight,
          };
          const calculated = calculateAbsolutePosition(nodeX, nodeY, dims, def.x, def.y);
          absoluteX = calculated.x;
          absoluteY = calculated.y;
          calculatedCount++;

          // Track missing for debugging
          if (sampleMissingKeys.length < 3) {
            sampleMissingKeys.push(pointKey);
          }
        }

        map.set(pointKey, {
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

    if (DEBUG_LOGGING) {
      // eslint-disable-next-line no-console
      console.log(
        `[ConnectionPoints] stored=${storedCount}, calculated=${calculatedCount}, measurementsReady=${measurementsReady}, nodeCount=${nodes.length}, effectiveKeysCount=${effectiveKeys.length}, sampleMissingKeys=${sampleMissingKeys.join(', ') || 'none'}, sampleEffectiveKeys=${effectiveKeys.slice(0, 3).join(', ')}`
      );
    }

    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, storedPoints, dimensions, dragState, getConnectionPointPosition]);

  // Cache measured connection points for fast tab switching
  // Update cache whenever measurements are ready (after drag, resize, or initial load)
  // But only if the cache is actually different (prevent unnecessary re-renders)
  // IMPORTANT: We DON'T depend on storedConnectionPoints to avoid circular re-renders!
  // PERFORMANCE: Use requestIdleCallback to defer updates and avoid blocking UI
  const storedConnectionPointsRef = useRef(storedConnectionPoints);
  storedConnectionPointsRef.current = storedConnectionPoints;
  const cacheUpdateTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    if (!measurementsReady) {
      return;
    }

    // Build cache from measured positions
    const cache: Record<string, { x: number; y: number }> = {};
    let hasAny = false;

    nodes.forEach(node => {
      const definitions = getNodeConnectionDefinitions(node);
      definitions.forEach(def => {
        const measured = getConnectionPointPosition(node.id, def.id);
        if (measured) {
          const pointKey = `${node.id}::${def.id}`;
          cache[pointKey] = { x: measured.x, y: measured.y };
          hasAny = true;
        }
      });
    });

    // Only save if cache has changed (deep comparison)
    if (hasAny) {
      const currentCache = storedConnectionPointsRef.current || {};
      const cacheKeys = Object.keys(cache);
      const currentKeys = Object.keys(currentCache);

      // Check if cache is different
      let isDifferent = cacheKeys.length !== currentKeys.length;
      if (!isDifferent) {
        for (const key of cacheKeys) {
          const cached = cache[key];
          const current = currentCache[key];
          if (
            !current ||
            Math.abs(cached.x - current.x) > 0.01 ||
            Math.abs(cached.y - current.y) > 0.01
          ) {
            isDifferent = true;
            break;
          }
        }
      }

      // Only update if actually different, and defer to idle time to avoid blocking
      if (isDifferent) {
        // Cancel any pending update
        if (cacheUpdateTimeoutRef.current !== null) {
          cancelIdleCallback(cacheUpdateTimeoutRef.current);
        }

        // Defer the update to when browser is idle (won't block rendering)
        cacheUpdateTimeoutRef.current = requestIdleCallback(() => {
          updateConnectionPoints(cache);
          cacheUpdateTimeoutRef.current = null;
        }) as unknown as number;
      }
    }

    return () => {
      // Cleanup pending update on unmount
      if (cacheUpdateTimeoutRef.current !== null) {
        cancelIdleCallback(cacheUpdateTimeoutRef.current);
        cacheUpdateTimeoutRef.current = null;
      }
    };
  }, [measurementsReady, nodes, getConnectionPointPosition, updateConnectionPoints]);

  // Handle keyboard events
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't handle space if user is typing in an input/textarea/contenteditable
      if (e.target instanceof HTMLElement) {
        const tagName = e.target.tagName.toLowerCase();
        const isContentEditable = e.target.contentEditable === 'true';
        if (
          tagName === 'input' ||
          tagName === 'textarea' ||
          tagName === 'select' ||
          isContentEditable
        ) {
          return;
        }
      }

      if (e.code === 'Space' && !spacePressed) {
        e.preventDefault();
        setSpacePressed(true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      // Don't handle space if user is typing in an input/textarea/contenteditable
      if (e.target instanceof HTMLElement) {
        const tagName = e.target.tagName.toLowerCase();
        const isContentEditable = e.target.contentEditable === 'true';
        if (
          tagName === 'input' ||
          tagName === 'textarea' ||
          tagName === 'select' ||
          isContentEditable
        ) {
          return;
        }
      }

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

  // Node more menu handler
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

  // Check if click is on canvas background (not on a node)
  const isClickOnCanvas = useCallback((e: React.MouseEvent) => {
    let target = e.target as HTMLElement;

    while (target) {
      // Check if we're inside a calculator node
      if (target.id?.startsWith('calc-node-')) {
        return false;
      }

      // Reached the container without finding a node
      if (target.getAttribute('data-calculator-container') === 'true') {
        return true;
      }

      target = target.parentElement as HTMLElement;
    }

    return true;
  }, []);

  // Handle container mouse down (for panning)
  const handleContainerMouseDown = (e: React.MouseEvent) => {
    // Allow panning if space is pressed OR if dragLock is enabled and clicking on canvas
    const canPan = spacePressed || (dragLock && isClickOnCanvas(e));
    if (canPan) {
      setIsPanning(true);
      setPanStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
    }
  };

  // Handle mouse move
  const handleMouseMove = (e: React.MouseEvent) => {
    // Track if mouse is over a node (for dragLock cursor) - only when dragLock is enabled
    if (dragLock && !isPanning && !dragState) {
      let target = e.target as HTMLElement;
      let overNode = false;

      while (target) {
        if (target.id?.startsWith('calc-node-')) {
          overNode = true;
          break;
        }

        if (target.getAttribute('data-calculator-container') === 'true') {
          break;
        }

        target = target.parentElement as HTMLElement;
      }

      // Only update state if it changed (avoid unnecessary re-renders)
      if (overNode !== isOverNode) {
        setIsOverNode(overNode);
      }
    }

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

    // Store the pending zoom
    pendingZoomRef.current = { delta, mouseX: e.clientX, mouseY: e.clientY, containerRect: rect };

    // Schedule update if not already scheduled
    if (zoomRafIdRef.current === null) {
      zoomRafIdRef.current = requestAnimationFrame(() => {
        zoomRafIdRef.current = null;
        if (pendingZoomRef.current !== null) {
          const { delta, mouseX, mouseY, containerRect } = pendingZoomRef.current;
          useCalculatorStore.getState().updateZoom(delta, mouseX, mouseY, containerRect);
        }
      });
    }
  };

  // Get connection edges for rendering - memo based on connection structure only
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const connectionEdges = useMemo(() => getConnectionEdges(nodes), [nodes, connectionVersion]);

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

  // Implement SheetRef interface
  useImperativeHandle(ref, () => ({
    reset: () => {
      resetZoom();
    },
  }));

  // Optimize: Skip updating connection edge positions during drag to reduce overhead
  // The edges will update when drag ends
  const shouldUpdateConnectionsDuringDrag = false; // Set to true for smoother connections, false for better performance

  // Render connections immediately using available data (cached, measured, or calculated)
  // Cached data ensures instant rendering on tab switch
  // Calculated fallback ensures no flicker on first load (positions get refined by measurements)
  const canRenderConnections = true;

  return (
    <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <DragOverlay dropAnimation={null}>{getOverlayContent()}</DragOverlay>
      <div className={styles.root}>
        {/* Toolbar */}
        <CalculatorSheetToolbar />
        <NumberNodeMoreMenu />
        <NumberLinkMenu />
        <MapperMenu />
        <SelectorMenu />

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
              cursor: isPanning
                ? 'grabbing'
                : spacePressed
                  ? 'grab'
                  : dragLock && !isOverNode
                    ? 'grab'
                    : 'default',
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
              {canRenderConnections &&
                (() => {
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

                    // Check if connection is invalid (generic validation)
                    const toNode = nodes.find(n => n.id === edge.toNodeId);
                    const isInvalid = toNode
                      ? isConnectionInvalid(toNode, edge.toPointId, nodes, nodeBitResolutions)
                      : false;
                    const lineColor = isInvalid
                      ? themeColor('tools.words.sheets.calculator.lines.invalid')
                      : themeColor('tools.words.sheets.calculator.lines.normal');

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
                                {
                                  x: fromPoint.absoluteX,
                                  y: fromPoint.absoluteY,
                                  relativeX: fromPoint.x,
                                },
                                {
                                  x: toPoint.absoluteX,
                                  y: toPoint.absoluteY,
                                  relativeX: toPoint.x,
                                }
                              )
                        }
                        stroke={lineColor}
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
                        { x: fromPoint.absoluteX, y: fromPoint.absoluteY, relativeX: fromPoint.x },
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
                    nodeBitResolutions={nodeBitResolutions}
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
                    nodeBitResolutions={nodeBitResolutions}
                  />
                );
              } else if (nodeWithPosition.type === CalculatorNodeTypes.Mapper) {
                return (
                  <MapperNode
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
                    nodeBitResolutions={nodeBitResolutions}
                  />
                );
              } else if (nodeWithPosition.type === CalculatorNodeTypes.Selector) {
                return (
                  <SelectorNode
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
                    nodeBitResolutions={nodeBitResolutions}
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
