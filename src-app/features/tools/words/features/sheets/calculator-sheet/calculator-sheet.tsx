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
import {
  CalculatorNodeTypes,
  CalculatorConnectionPointType,
  CalculatorNode,
} from '@shared/tools/words/domain/nodes';
import { themeColor } from '@shared/theme/theme';
import { CanvasRenderScaleContext } from '@ui/canvas/canvas-scale';
import {
  useCalculatorBitsSheetReferences,
  useCalculatorStore,
} from '@/words/stores/calculator-store';
import {
  ConnectionPoint,
  getDistance,
  isConnectionValid,
  getNodeConnectionDefinitions,
  getInvalidPorts,
} from '@/words/features/calculator/helpers/connection-helpers';
import {
  edgesByReceiver,
  portKey,
  PortRef,
  sourceOf,
} from '@/words/features/calculator/graph/edges';
import {
  CalculatorEngineProvider,
  useCalculatorEngine,
} from '@/words/features/calculator/engine/engine-context';
import { ConnectionState } from '@/words/features/calculator/types/connections';
import { ConnectionEdge } from '@/words/features/calculator/ui/connection-edge';
import { MonitorNodeMoreMenu } from '@/words/features/calculator/nodes/monitor/monitor-node-more-menu';
import { NumberNodeMoreMenu } from '@/words/features/calculator/nodes/number/number-node-more-menu';
import { OperatorNode } from '@/words/features/calculator/nodes/operator/operator-node';
import { NumberNode } from '@/words/features/calculator/nodes/number/number-node';
import { MapperNode } from '@/words/features/calculator/nodes/mapper/mapper-node';
import { SelectorNode } from '@/words/features/calculator/nodes/selector/selector-node';
import { MonitorNode } from '@/words/features/calculator/nodes/monitor/monitor-node';
import { UnknownNode } from '@/words/features/calculator/nodes/unknown/unknown-node';
import { getNodeValue, useNodeValues } from '@/words/features/calculator/hooks/use-node-values';
import { useToolbarDragDrop } from '@/words/features/calculator/hooks/use-toolbar-drag-drop';
import { useWordsSettings } from '@/words/stores/words-settings';
import { SheetProps } from '../types';
import { CalculatorSheetToolbar } from './calculator-sheet-toolbar';
import { NumberLinkMenu } from './number-link-menu';
import { SelectorMenu } from './selector-menu';
import { MapperMenu } from './mapper-menu';
import { MonitorMenu } from './monitor-menu';
import { CalculatorMinimap } from './calculator-minimap';
import styles from './calculator-sheet.module.scss';

const DOT_RADIUS = 6;
const DOT_HOVER_RADIUS = 15;
// Wheel zoom: ~10% per mouse wheel notch (deltaY ≈ 100), proportional for trackpads
const WHEEL_ZOOM_SPEED = Math.log(1.1) / 100;
const WHEEL_ZOOM_MAX_STEP = 1.25;

/**
 * Track the pointer on window until the primary button is released; returns a function that
 * cancels tracking. Also ends when the release can't be seen directly (a native drag took over, or
 * the window lost focus), so a session can never stay stuck.
 */
function trackPointer(onMove: (e: MouseEvent) => void, onEnd: () => void) {
  const end = () => {
    cancel();
    onEnd();
  };
  const handleMove = (e: MouseEvent) => {
    if ((e.buttons & 1) === 0) {
      end();
      return;
    }
    onMove(e);
  };
  const cancel = () => {
    window.removeEventListener('mousemove', handleMove);
    window.removeEventListener('mouseup', end);
    window.removeEventListener('dragstart', end);
    window.removeEventListener('blur', end);
  };
  window.addEventListener('mousemove', handleMove);
  window.addEventListener('mouseup', end);
  window.addEventListener('dragstart', end);
  window.addEventListener('blur', end);
  return cancel;
}

function getConnectionPoint(
  nodes: CalculatorNode[],
  nodeId: string,
  pointId: string
): ConnectionPoint | null {
  const node = nodes.find(n => n.id === nodeId);
  const def = node && getNodeConnectionDefinitions(node).find(d => d.id === pointId);
  return def ? { ...def, nodeId, absoluteX: 0, absoluteY: 0 } : null;
}

/**
 * Prevent text selection / native drag on a mouse down that starts a pan or drag (a native drag
 * swallows the mouse up). Preventing it also stops focus moving, so blur explicitly instead.
 */
function preventSelectionStart(e: React.MouseEvent) {
  e.preventDefault();
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
}

function isInsideNode(target: EventTarget | null) {
  return target instanceof Element && target.closest('[data-calculator-node]') !== null;
}

function CalculatorSheetInner({ ref }: SheetProps) {
  const engine = useCalculatorEngine();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const previewPathRef = useRef<SVGPathElement>(null);
  const cancelPointerRef = useRef<(() => void) | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [isOverNode, setIsOverNode] = useState(false);

  const sheets = useCalculatorBitsSheetReferences();
  const dragLock = useWordsSettings().sheets.calculator.dragLock;

  const nodes = useCalculatorStore(state => state.nodes);
  const edges = useCalculatorStore(state => state.edges);
  const connectionState = useCalculatorStore(state => state.connectionState);
  const hoveredPointId = useCalculatorStore(state => state.hoveredPointId);
  const spacePressed = useCalculatorStore(state => state.spacePressed);
  const nodeZIndexStack = useCalculatorStore(state => state.nodeZIndexStack);
  // Persisted zoom: the engine commits it once a pan/zoom gesture settles
  const settledZoom = useCalculatorStore(state => state.zoom);
  const addNode = useCalculatorStore(state => state.addNode);
  const showMoreMenu = useCalculatorStore(state => state.showMoreMenu);
  const showNumberLinkMenu = useCalculatorStore(state => state.showNumberLinkMenu);
  const showMapperMenu = useCalculatorStore(state => state.showMapperMenu);
  const showSelectorMenu = useCalculatorStore(state => state.showSelectorMenu);
  const showMonitorMenu = useCalculatorStore(state => state.showMonitorMenu);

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

  const screenToWorld = useCallback(
    (clientX: number, clientY: number): Point => engine.screenToWorld(clientX, clientY),
    [engine]
  );

  const { handleDragStart, handleDragEnd, getOverlayContent } = useToolbarDragDrop({
    containerRef,
    screenToWorld,
    addNode,
    showNumberLinkMenu,
    showMapperMenu,
    showSelectorMenu,
    showMonitorMenu,
  });

  const { ports: portValues, bitResolutionMap: nodeBitResolutions } = useNodeValues(
    nodes,
    edges,
    sheets
  );

  // The value each node shows, recomputed only with the values (nodes are memoized on it)
  const nodeValues = useMemo(
    () => new Map(nodes.map(node => [node.id, getNodeValue(node, portValues.get(node.id))])),
    [nodes, portValues]
  );

  // Keys of ports whose connection is invalid, computed once for all nodes
  const invalidPorts = useMemo(
    () => getInvalidPorts(nodes, edges, { portValues, nodeBitResolutions, references: sheets }),
    [nodes, edges, portValues, nodeBitResolutions, sheets]
  );

  // The hovered port while dragging a connection, when it already has one (it would be replaced)
  const activePortKey =
    hoveredPointId !== null && edgesByReceiver(edges).has(hoveredPointId) ? hoveredPointId : null;

  const zIndexes = useMemo(
    () => new Map(nodeZIndexStack.map((id, index) => [id, index])),
    [nodeZIndexStack]
  );

  // --- Engine wiring ---

  useLayoutEffect(() => {
    engine.attachContainer(containerRef.current);
    engine.attachWorld(worldRef.current);
    return () => {
      engine.attachContainer(null);
      engine.attachWorld(null);
    };
  }, [engine]);

  // The store holds the persisted viewport; the engine holds the live one. Adopt store changes
  // (sheet switch, restore) and commit settled engine changes back.
  useLayoutEffect(() => {
    const store = useCalculatorStore;
    const adopt = ({ zoom, pan }: { zoom: number; pan: Point }) =>
      engine.setViewport({ x: pan.x, y: pan.y, zoom }, { commit: false });

    engine.onViewportCommit = viewport =>
      store.getState().setViewport(viewport.zoom, { x: viewport.x, y: viewport.y });
    adopt(store.getState());

    const unsubscribe = store.subscribe((state, prev) => {
      if (state.sheetId !== prev.sheetId) {
        // Persist a gesture that hadn't settled yet to the sheet it belongs to
        const pending = engine.takePendingViewportCommit();
        if (pending && prev.sheetId) {
          state.setViewport(pending.zoom, { x: pending.x, y: pending.y }, prev.sheetId);
        }
      }
      if (state.zoom !== prev.zoom || state.pan !== prev.pan) {
        adopt(state);
      }
    });

    return () => {
      unsubscribe();
      engine.flushViewportCommit();
      engine.onViewportCommit = null;
    };
  }, [engine]);

  // Wheel zoom (native listener: React's wheel listener is passive and can't preventDefault)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 33 : e.deltaY;
      const factor = Math.min(
        WHEEL_ZOOM_MAX_STEP,
        Math.max(1 / WHEEL_ZOOM_MAX_STEP, Math.exp(-delta * WHEEL_ZOOM_SPEED))
      );
      engine.zoomAt(factor, e.clientX, e.clientY);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [engine]);

  // Cancel any pointer session on unmount
  useEffect(() => () => cancelPointerRef.current?.(), []);

  const startPointerSession = useCallback((onMove: (e: MouseEvent) => void, onEnd: () => void) => {
    cancelPointerRef.current?.();
    cancelPointerRef.current = trackPointer(onMove, () => {
      cancelPointerRef.current = null;
      onEnd();
    });
  }, []);

  // --- Keyboard ---

  useEffect(() => {
    const isTyping = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tagName = target.tagName.toLowerCase();
      return (
        tagName === 'input' ||
        tagName === 'textarea' ||
        tagName === 'select' ||
        target.contentEditable === 'true'
      );
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e.target)) return;
      e.preventDefault();
      if (!useCalculatorStore.getState().spacePressed) {
        useCalculatorStore.getState().setSpacePressed(true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e.target)) return;
      e.preventDefault();
      useCalculatorStore.getState().setSpacePressed(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);

  // --- Node handlers (stable) ---

  const handleNodeMoreMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>, nodeId: string) => {
      const node = useCalculatorStore.getState().nodes.find(n => n.id === nodeId);
      if (node) {
        showMoreMenu(e.currentTarget, node);
      }
    },
    [showMoreMenu]
  );

  const handleNodeDelete = useCallback((e: React.MouseEvent, nodeId: string) => {
    e.stopPropagation();
    useCalculatorStore.getState().removeNode(nodeId);
  }, []);

  const handleNodeClick = useCallback((_e: React.MouseEvent, nodeId: string) => {
    useCalculatorStore.getState().bringNodeToFront(nodeId);
  }, []);

  // Drag a node by its header. The engine moves it; the store is updated once on drop.
  const handleNodeDragStart = useCallback(
    (e: React.MouseEvent, nodeId: string) => {
      if (e.button !== 0 || useCalculatorStore.getState().spacePressed) return;
      e.stopPropagation();
      preventSelectionStart(e);

      const start = engine.getNodePosition(nodeId);
      if (!start) return;

      useCalculatorStore.getState().bringNodeToFront(nodeId);

      const pointer = engine.screenToWorld(e.clientX, e.clientY);
      const offsetX = pointer.x - start.x;
      const offsetY = pointer.y - start.y;
      let position = start;
      let moved = false;

      startPointerSession(
        ev => {
          const world = engine.screenToWorld(ev.clientX, ev.clientY);
          position = { x: world.x - offsetX, y: world.y - offsetY };
          moved = true;
          engine.setNodePosition(nodeId, position.x, position.y);
        },
        () => {
          if (moved) {
            useCalculatorStore.getState().updateNodePosition(nodeId, position.x, position.y);
          }
        }
      );
    },
    [engine, startPointerSession]
  );

  const completeConnection = useCallback(
    (state: ConnectionState, pointer: Point, hovered: PortRef | null) => {
      const { nodes, edges, connectNodes, disconnectTransmitterConnection } =
        useCalculatorStore.getState();
      const { originalReceiverNodeId, originalReceiverPointId } = state;
      const isDraggingFromReceiver = Boolean(originalReceiverNodeId && originalReceiverPointId);

      // Released back on the receiver it was dragged from: keep the connection as is
      let releasedOnOriginal = false;
      if (originalReceiverNodeId && originalReceiverPointId) {
        const original = engine.getPortWorld(originalReceiverNodeId, originalReceiverPointId);
        releasedOnOriginal = !!original && getDistance(pointer, original) <= DOT_HOVER_RADIUS;
      }

      let connectionMade = false;
      if (hovered && !releasedOnOriginal) {
        const { node: toNodeId, port: toPointId } = hovered;
        const fromPoint = getConnectionPoint(nodes, state.nodeId, state.pointId);
        const toPoint = getConnectionPoint(nodes, toNodeId, toPointId);

        if (fromPoint && toPoint && isConnectionValid(fromPoint, toPoint, nodes, edges)) {
          if (originalReceiverNodeId && originalReceiverPointId) {
            disconnectTransmitterConnection(
              state.nodeId,
              state.pointId,
              originalReceiverNodeId,
              originalReceiverPointId
            );
          }
          connectNodes(fromPoint.nodeId, fromPoint.id, toNodeId, toPointId);
          connectionMade = true;
        }
      }

      // Dragged off a receiver and dropped elsewhere: disconnect
      if (
        isDraggingFromReceiver &&
        !connectionMade &&
        !releasedOnOriginal &&
        originalReceiverNodeId &&
        originalReceiverPointId
      ) {
        disconnectTransmitterConnection(
          state.nodeId,
          state.pointId,
          originalReceiverNodeId,
          originalReceiverPointId
        );
      }
    },
    [engine]
  );

  // Drag a new connection from a transmitter, or an existing one off a receiver
  const handleConnectionMouseDown = useCallback(
    (e: React.MouseEvent, nodeId: string, pointId: string, type: CalculatorConnectionPointType) => {
      const store = useCalculatorStore.getState();
      if (store.spacePressed) return;
      e.stopPropagation();
      e.preventDefault();

      let state: ConnectionState;
      if (type === 'transmitter') {
        state = { nodeId, pointId, type };
      } else {
        // Receiver: pick up its existing connection from the transmitter end
        const source = sourceOf(store.edges, { node: nodeId, port: pointId });
        if (!source) return;

        state = {
          nodeId: source.node,
          pointId: source.port,
          type: 'transmitter',
          originalReceiverNodeId: nodeId,
          originalReceiverPointId: pointId,
        };
      }

      store.setConnectionState(state);

      const from = { nodeId: state.nodeId, portId: state.pointId };
      let pointer = engine.screenToWorld(e.clientX, e.clientY);
      let hovered: PortRef | null = null;

      const updatePreview = () => {
        previewPathRef.current?.setAttribute('d', engine.getPathToPoint(from, pointer) ?? '');
      };
      updatePreview();

      startPointerSession(
        ev => {
          pointer = engine.screenToWorld(ev.clientX, ev.clientY);
          updatePreview();

          let found: PortRef | null = null;
          for (const port of engine.getWorldPorts()) {
            if (port.type !== 'receiver' || port.nodeId === state.nodeId) continue;
            if (
              port.nodeId === state.originalReceiverNodeId &&
              port.portId === state.originalReceiverPointId
            ) {
              continue;
            }
            if (getDistance(pointer, port) <= DOT_HOVER_RADIUS) {
              found = { node: port.nodeId, port: port.portId };
              break;
            }
          }

          const foundKey = found && portKey(found);
          if (foundKey !== (hovered && portKey(hovered))) {
            hovered = found;
            useCalculatorStore.getState().setHoveredPointId(foundKey);
          }
        },
        () => {
          previewPathRef.current?.setAttribute('d', '');
          completeConnection(state, pointer, hovered);
          useCalculatorStore.getState().setConnectionState(null);
          useCalculatorStore.getState().setHoveredPointId(null);
        }
      );
    },
    [engine, startPointerSession, completeConnection]
  );

  // --- Canvas handlers ---

  const handleContainerMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;

    // Pan with space held, or by dragging the empty canvas when drag lock is enabled
    if (!spacePressed && !(dragLock && !isInsideNode(e.target))) return;

    preventSelectionStart(e);

    const start = engine.getViewport();
    const startX = e.clientX;
    const startY = e.clientY;
    setIsPanning(true);

    startPointerSession(
      ev =>
        engine.setViewport({
          x: start.x + ev.clientX - startX,
          y: start.y + ev.clientY - startY,
          zoom: start.zoom,
        }),
      () => setIsPanning(false)
    );
  };

  // Track whether the pointer is over a node (cursor styling when drag lock is enabled)
  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragLock || isPanning) return;
    const overNode = isInsideNode(e.target);
    if (overNode !== isOverNode) {
      setIsOverNode(overNode);
    }
  };

  useImperativeHandle(ref, () => ({
    reset: () => engine.resetViewport(),
  }));

  const renderNode = (node: CalculatorNode) => {
    const commonProps = {
      nodeId: node.id,
      value: nodeValues.get(node.id) ?? null,
      spacePressed,
      hoveredPointId,
      activePortKey,
      dotRadius: DOT_RADIUS,
      zIndex: zIndexes.get(node.id) ?? 0,
      onDragStart: handleNodeDragStart,
      onConnectionMouseDown: handleConnectionMouseDown,
      onDelete: handleNodeDelete,
      onClick: handleNodeClick,
      nodeBitResolutions,
      invalidPorts,
    };

    switch (node.type) {
      case CalculatorNodeTypes.Number:
        return (
          <NumberNode key={node.id} {...commonProps} node={node} onMoreMenu={handleNodeMoreMenu} />
        );
      case CalculatorNodeTypes.Operation:
        return <OperatorNode key={node.id} {...commonProps} node={node} />;
      case CalculatorNodeTypes.Mapper:
        return <MapperNode key={node.id} {...commonProps} node={node} />;
      case CalculatorNodeTypes.Selector:
        return <SelectorNode key={node.id} {...commonProps} node={node} />;
      case CalculatorNodeTypes.Monitor:
        return (
          <MonitorNode key={node.id} {...commonProps} node={node} onMoreMenu={handleNodeMoreMenu} />
        );
      default: {
        // A type this version doesn't know, kept from the document (D7)
        const unknown = node as CalculatorNode;
        return <UnknownNode key={unknown.id} {...commonProps} node={unknown} />;
      }
    }
  };

  const normalLineColor = themeColor('tools.words.sheets.calculator.lines.normal');
  const invalidLineColor = themeColor('tools.words.sheets.calculator.lines.invalid');

  return (
    <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <DragOverlay dropAnimation={null}>{getOverlayContent()}</DragOverlay>
      <div className={styles.root}>
        <CalculatorSheetToolbar />
        <NumberNodeMoreMenu />
        <MonitorNodeMoreMenu />
        <NumberLinkMenu />
        <MapperMenu />
        <SelectorMenu />
        <MonitorMenu />

        <div
          ref={node => {
            containerRef.current = node;
            setDroppableRef(node);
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
                : spacePressed || (dragLock && !isOverNode)
                  ? 'grab'
                  : 'default',
            } as React.CSSProperties
          }
          onMouseDown={handleContainerMouseDown}
          onMouseMove={handleMouseMove}
          onContextMenu={e => e.preventDefault()}
        >
          {/* World layer: the engine writes its pan/zoom transform */}
          <div ref={worldRef} className={styles.world}>
            <svg className={styles.edges}>
              {edges.map(({ from, to }) => {
                // Hide the connection being dragged off its receiver
                if (
                  connectionState?.originalReceiverNodeId === to.node &&
                  connectionState?.originalReceiverPointId === to.port
                ) {
                  return null;
                }

                // A receiver has one edge, so its key identifies the edge
                const edgeKey = portKey(to);
                const isInvalid = invalidPorts.has(edgeKey);

                return (
                  <ConnectionEdge
                    key={edgeKey}
                    edgeKey={edgeKey}
                    fromNodeId={from.node}
                    fromPointId={from.port}
                    toNodeId={to.node}
                    toPointId={to.port}
                    color={isInvalid ? invalidLineColor : normalLineColor}
                  />
                );
              })}

              {/* Connection preview while dragging; `d` is written by the pointer handlers */}
              <path
                ref={previewPathRef}
                stroke="#3b82f6"
                strokeWidth="3"
                fill="none"
                strokeLinecap="round"
                strokeDasharray="5,5"
                opacity="0.6"
              />
            </svg>

            {/* Canvases render at the settled zoom so they stay sharp when scaled up */}
            <CanvasRenderScaleContext.Provider value={settledZoom}>
              {nodes.map(renderNode)}
            </CanvasRenderScaleContext.Provider>
          </div>

          <CalculatorMinimap containerRef={containerRef} />
        </div>
      </div>
    </DndContext>
  );
}

export function CalculatorSheet(props: SheetProps) {
  return (
    <CalculatorEngineProvider>
      <CalculatorSheetInner {...props} />
    </CalculatorEngineProvider>
  );
}
