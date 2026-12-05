/**
 * The node canvas: the layers (container, world, lines, nodes), and its interactions as pointer
 * sessions: dragging a node, panning, wheel zoom, dragging a connection. The engine
 * (`useNodeCanvasEngine`, from the `NodeCanvasEngineProvider` the tool mounts) writes every
 * position straight to the DOM, so none of these re-renders React.
 *
 * The tool keeps its graph and the interaction state in its own store, renders its nodes
 * (`renderNode`) and decides what a gesture changes (the callbacks). See
 * docs/en/architecture/node-canvas/README.md.
 */
import React, { useRef, useEffect, useMemo, useState, useCallback, useLayoutEffect } from 'react';
import { CanvasRenderScaleContext } from '@ui/canvas/canvas-scale';
import { useNodeCanvasEngine } from '../engine/engine-context';
import { Edge, EdgeSockets, edgeTo, portKey, PortRef, SocketEdge } from '../graph/edges';
import { getDistance, PortType, socketOfPortId, twinPortId } from '../geometry/ports';
import { ConnectionEdge, EdgeLabel } from '../ui/connection-edge';
import type { CanvasNode } from '../nodes/types';
import type { ConnectionState } from './connection-state';
import styles from './node-canvas.module.scss';
import { scrollerFor, wheelAction, type WheelGesture } from './wheel-rule';
import { dropToAddRelease } from './drop-to-add';

/** A connection dot's radius, in CSS px */
export const DOT_RADIUS = 6;
// How near a dragged connection's end must come to a receiver's dot to hover it
export const DOT_HOVER_RADIUS = 15;
// A connection drag released clear of its starting port (and of every node) is a drop: on a port
// it connects, on empty canvas it may become a new node (drop-to-add)
const DROP_MOVE_RADIUS = 10;
// The pointer's release lands on a node when it is over its element: the header's hit area is
// its bar and the ports' reach around it, so a dot by the edge counts as the node too
const NODE_RELEASE_REACH = 14;
// A dragged connection shows the twin sockets of the node it is this near (world px)
const TWINS_NEAR_REACH = 48;
// The attribute on that node's root: the side whose twins the drag could land on
const TWINS_NEAR_ATTRIBUTE = 'data-node-canvas-twins-near';
// Wheel zoom: ~10% per mouse wheel notch (deltaY ≈ 100), proportional for trackpads
const WHEEL_ZOOM_SPEED = Math.log(1.1) / 100;
const WHEEL_ZOOM_MAX_STEP = 1.25;

/** The canvas's handlers a node passes on: to its header (drag) and to `BaseNode` (its dots) */
export interface NodeCanvasHandlers {
  /** Starts dragging the node (its header's mouse down) */
  onDragStart: (e: React.MouseEvent, nodeId: string) => void;
  /** Starts dragging a connection from a port's dot */
  onConnectionMouseDown: (
    e: React.MouseEvent,
    nodeId: string,
    pointId: string,
    type: PortType,
    label?: string
  ) => void;
}

/** A dragged connection, released */
export interface ConnectionDrop {
  /** The transmitter it is drawn from */
  from: PortRef;
  /** The receiver it was released on; `null` when released on empty canvas */
  to: PortRef | null;
  /** The receiver it was picked up from, when it was dragged off one; `null` for a new one */
  pickedUp: PortRef | null;
  /** The sockets the wire uses: the one it was drawn from and the one it was released on */
  sockets: EdgeSockets;
  /** The sockets the picked-up wire had (to put it back as it was) */
  pickedUpSockets?: EdgeSockets;
  /** Element under a moved transmitter's release, for tools with targets inside a node. */
  releaseTarget?: EventTarget | null;
  releaseAt?: { x: number; y: number };
}

/** A new wire released over empty canvas. The tool can offer a node at the release point. */
export interface DropOnEmpty {
  /**
   * The port the drag started from, which side of it the drag was drawn, and whether from its
   * twin socket
   */
  port: PortRef & { type: PortType; twin?: boolean };
  /** The release point, in world and in client (screen) coordinates */
  world: { x: number; y: number };
  client: { x: number; y: number };
}

export interface NodeCanvasProps<N extends CanvasNode> {
  /** The shown sheet's nodes, in drawing order */
  nodes: readonly N[];
  /** The shown sheet's edges (with the twin sockets they use, when the tool has twins) */
  edges: readonly SocketEdge[];
  /**
   * A node's component; `handlers` are stable, so a memoized node only re-renders when its own
   * props change
   */
  renderNode: (node: N, handlers: NodeCanvasHandlers) => React.ReactNode;
  /** A line's colour */
  edgeColor: (edge: Edge) => string;
  /**
   * Something shown at a line's middle (a chip that says what the wire does), or `null`; it is
   * above the lines and below the nodes, and centres itself on the point the engine gives it
   */
  edgeLabel?: (edge: Edge) => React.ReactNode;
  /** The canvas's background (a CSS colour) */
  background: string;
  /**
   * The scale the nodes' canvases render at: the settled (persisted) zoom, so they redraw once
   * per zoom gesture, not per frame
   */
  renderScale: number;
  /** Space is held: dragging anywhere pans */
  spacePressed: boolean;
  /** Dragging the empty canvas pans */
  dragLock: boolean;
  /** The connection being dragged (its line, if it had one, is hidden meanwhile) */
  connectionState: ConnectionState | null;
  /** The container element, for the tool's own use (drop targets, the minimap) */
  containerRef?: React.RefObject<HTMLDivElement | null>;
  /** Called with the container element as it mounts and unmounts (a drop zone's ref) */
  onContainerElement?: (element: HTMLDivElement | null) => void;
  /** Space went down (on every key repeat) or up, outside text fields */
  onSpacePressedChange: (pressed: boolean) => void;
  /** A connection drag started (`state`) or ended (`null`) */
  onConnectionStateChange: (state: ConnectionState | null) => void;
  /**
   * The receiver a dragged connection hovers changed (its `portKey`, or `null`); `twin` when the
   * pointer is on its twin socket
   */
  onHoveredPortChange: (portKey: string | null, twin?: boolean) => void;
  /** A node drag started (bring it to the front) */
  onNodeDragStart: (nodeId: string) => void;
  /** A dragged node was dropped at a new top-left corner */
  onNodeMove: (nodeId: string, x: number, y: number) => void;
  /**
   * A dragged connection was released anywhere but back on the receiver it was picked up from
   * (that keeps it as it is): connect it if `to` accepts it, otherwise drop a picked-up one
   */
  onConnectionDrop: (drop: ConnectionDrop) => void;
  /**
   * A *new* connection drag — drawn from an output, or pulled from an input that has nothing on
   * it — was released on empty canvas, clear of every port and node (drop-to-add).
   * A picked-up wire released on empty canvas never comes here: it disconnects through
   * `onConnectionDrop` instead. The tool opens its popover
   * there, and owns the release itself: `onConnectionDrop` is *not* called for it. Absent:
   * releasing on empty canvas does only what it always did.
   */
  onDropOnEmpty?: (drop: DropOnEmpty) => void;
  /**
   * A wire's line was double-clicked, or Alt-clicked (make a junction in a wire). The
   * point is in world and in client coordinates; `onNodeDrop`'s equivalent is what the tool does
   * with the edge.
   */
  onEdgeMake?: (
    edge: Edge,
    world: { x: number; y: number },
    client: { x: number; y: number }
  ) => void;
  /** Overlays inside the container, outside the world layer (the minimap) */
  children?: React.ReactNode;
}

/**
 * Track the pointer on window until the primary button is released; returns a function that
 * cancels tracking. Also ends when the release can't be seen directly (a native drag took over, or
 * the window lost focus), so a session can never stay stuck.
 */
function trackPointer(onMove: (e: MouseEvent) => void, onEnd: (event: Event) => void) {
  const end = (event: Event) => {
    cancel();
    onEnd(event);
  };
  const handleMove = (e: MouseEvent) => {
    if ((e.buttons & 1) === 0) {
      end(e);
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

/** A port a dragged connection hovers, and whether on its twin socket */
type HoveredSocket = PortRef & { twin: boolean };

/** The engine's id of a port's socket: the port's own, or its twin's */
function engineId(port: string, twin: boolean): string {
  return twin ? twinPortId(port) : port;
}

/** The sockets of a wire, from whether each end uses its twin */
function dropSockets(fromTwin: boolean, toTwin: boolean): EdgeSockets {
  return { ...(fromTwin ? { fromTwin: true } : {}), ...(toTwin ? { toTwin: true } : {}) };
}

function isInsideNode(target: EventTarget | null) {
  return target instanceof Element && target.closest('[data-node-canvas-node]') !== null;
}

export function NodeCanvas<N extends CanvasNode>(props: NodeCanvasProps<N>) {
  const {
    nodes,
    edges,
    renderNode,
    edgeColor,
    edgeLabel,
    background,
    renderScale,
    spacePressed,
    dragLock,
    connectionState,
    onContainerElement,
    children,
  } = props;
  const engine = useNodeCanvasEngine();
  const ownContainerRef = useRef<HTMLDivElement | null>(null);
  const containerRef = props.containerRef ?? ownContainerRef;
  const worldRef = useRef<HTMLDivElement>(null);
  const previewPathRef = useRef<SVGPathElement>(null);
  const cancelPointerRef = useRef<(() => void) | null>(null);
  // The mouse-up that ended the last pointer session, so its release point (and what was under
  // it) can be judged where the session ends (drop-to-add)
  const lastMouseUpRef = useRef<MouseEvent | null>(null);
  useEffect(() => {
    const remember = (e: MouseEvent) => {
      lastMouseUpRef.current = e;
    };
    window.addEventListener('mouseup', remember, { capture: true });
    return () => window.removeEventListener('mouseup', remember, { capture: true });
  }, []);
  const [isPanning, setIsPanning] = useState(false);
  const [isOverNode, setIsOverNode] = useState(false);

  // The latest props, for the stable handlers (they read them when the event happens)
  const propsRef = useRef(props);
  useLayoutEffect(() => {
    propsRef.current = props;
  });

  // --- Engine wiring ---

  useLayoutEffect(() => {
    engine.attachContainer(containerRef.current);
    engine.attachWorld(worldRef.current);
    return () => {
      engine.attachContainer(null);
      engine.attachWorld(null);
    };
  }, [engine, containerRef]);

  // Wheel zoom (native listener: React's wheel listener is passive and can't preventDefault)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // The wheel rule (wheel-rule.ts): what's under the pointer scrolls when it can, else zoom
    const gesture: WheelGesture = { last: -Infinity, scrolled: false };
    const handleWheel = (e: WheelEvent) => {
      const scroller = e.ctrlKey
        ? null
        : scrollerFor(
            e.target instanceof Element ? e.target : null,
            container,
            e.deltaX,
            e.deltaY,
            el => getComputedStyle(el as Element)
          );
      const action = wheelAction(gesture, e.timeStamp, e.ctrlKey, scroller !== null);
      if (action === 'scroll') return;
      e.preventDefault();
      if (action === 'hold') return;
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 33 : e.deltaY;
      const factor = Math.min(
        WHEEL_ZOOM_MAX_STEP,
        Math.max(1 / WHEEL_ZOOM_MAX_STEP, Math.exp(-delta * WHEEL_ZOOM_SPEED))
      );
      engine.zoomAt(factor, e.clientX, e.clientY);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [engine, containerRef]);

  // Cancel any pointer session on unmount
  useEffect(() => () => cancelPointerRef.current?.(), []);

  const startPointerSession = useCallback(
    (onMove: (e: MouseEvent) => void, onEnd: (event: Event) => void) => {
      cancelPointerRef.current?.();
      cancelPointerRef.current = trackPointer(onMove, event => {
        cancelPointerRef.current = null;
        onEnd(event);
      });
    },
    []
  );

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

    // Space on a control outside the canvas (a toolbar's button, a panel's tab) is the control's:
    // it presses it, as a browser does
    const controlOutside = (target: EventTarget | null) =>
      target instanceof Element &&
      !containerRef.current?.contains(target) &&
      !!target.closest(
        'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], ' +
          '[role="menuitemcheckbox"], [role="checkbox"], [role="switch"], [role="radio"]'
      );

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e.target) || controlOutside(e.target)) return;
      e.preventDefault();
      propsRef.current.onSpacePressedChange(true);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e.target) || controlOutside(e.target)) return;
      e.preventDefault();
      propsRef.current.onSpacePressedChange(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [containerRef]);

  // --- Node handlers (stable) ---

  // Drag a node by its header. The engine moves it; the tool is told once, on drop.
  const handleNodeDragStart = useCallback(
    (e: React.MouseEvent, nodeId: string) => {
      if (e.button !== 0 || propsRef.current.spacePressed) return;
      e.stopPropagation();
      preventSelectionStart(e);

      const start = engine.getNodePosition(nodeId);
      if (!start) return;

      propsRef.current.onNodeDragStart(nodeId);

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
            propsRef.current.onNodeMove(nodeId, position.x, position.y);
          }
        }
      );
    },
    [engine, startPointerSession]
  );

  // Drag a new connection from a transmitter, or an existing one off a receiver. An input with
  // nothing on it drags too: its wire is drawn backwards, and its drop can pick what
  // feeds it.
  const handleConnectionMouseDown = useCallback(
    (e: React.MouseEvent, nodeId: string, pointId: string, type: PortType) => {
      if (propsRef.current.spacePressed) return;
      e.stopPropagation();
      e.preventDefault();

      // The port pressed, and whether on its twin socket
      const pressed = socketOfPortId(pointId);
      const pressedRef = { node: nodeId, port: pressed.port };
      // A connected receiver picks up its source, from either socket. An empty receiver seeks a
      // transmitter.
      const existingEdge: SocketEdge | undefined =
        type === 'receiver' ? edgeTo(propsRef.current.edges, pressedRef) : undefined;
      const existing = existingEdge?.from;
      const source = existing ?? pressedRef;
      const sourceTwin = existingEdge ? !!existingEdge.fromTwin : pressed.twin;
      const originalTwin = !!existingEdge?.toTwin;

      const state: ConnectionState = {
        nodeId: source.node,
        pointId: source.port,
        type: existing ? 'transmitter' : type,
        ...(sourceTwin ? { twin: true as const } : {}),
        ...(existing
          ? {
              originalReceiverNodeId: nodeId,
              originalReceiverPointId: pressed.port,
              ...(originalTwin ? { originalReceiverTwin: true as const } : {}),
            }
          : {}),
      };

      propsRef.current.onConnectionStateChange(state);

      const from = { nodeId: state.nodeId, portId: engineId(state.pointId, sourceTwin) };
      // The socket the picked-up wire was on: a release there keeps it as it is
      const originalSocket = existing ? engineId(pressed.port, originalTwin) : null;
      const startClient = { x: e.clientX, y: e.clientY };
      let pointer = engine.screenToWorld(e.clientX, e.clientY);
      let lastClient = startClient;
      const targetType = state.type === 'receiver' ? 'transmitter' : 'receiver';
      let hovered: HoveredSocket | null = null;
      let hoveredKey: string | null = null;
      let near: string | null = null;

      const updatePreview = () => {
        previewPathRef.current?.setAttribute('d', engine.getPathToPoint(from, pointer) ?? '');
      };
      updatePreview();

      // The twins of the node the drag is near show, on the side the drag could land on
      const showTwinsNear = (next: string | null) => {
        if (next === near) return;
        if (near) engine.setNodeAttribute(near, TWINS_NEAR_ATTRIBUTE, null);
        near = next;
        if (near) engine.setNodeAttribute(near, TWINS_NEAR_ATTRIBUTE, targetType);
      };

      startPointerSession(
        ev => {
          pointer = engine.screenToWorld(ev.clientX, ev.clientY);
          lastClient = { x: ev.clientX, y: ev.clientY };
          updatePreview();
          showTwinsNear(engine.nodeNear(pointer, TWINS_NEAR_REACH, state.nodeId));

          let found: HoveredSocket | null = null;
          let foundKey: string | null = null;
          let distance = DOT_HOVER_RADIUS;
          for (const port of engine.getWorldPorts()) {
            if (port.type !== targetType || port.nodeId === state.nodeId) continue;
            if (port.nodeId === nodeId && port.portId === originalSocket) continue;
            const reach = getDistance(pointer, port);
            if (reach <= distance) {
              distance = reach;
              found = { node: port.nodeId, ...socketOfPortId(port.portId) };
              foundKey = portKey({ node: port.nodeId, port: port.portId });
            }
          }

          if (foundKey !== hoveredKey) {
            hovered = found;
            hoveredKey = foundKey;
            if (found) {
              propsRef.current.onHoveredPortChange(
                portKey({ node: found.node, port: found.port }),
                found.twin
              );
            } else {
              propsRef.current.onHoveredPortChange(null);
            }
          }
        },
        event => {
          previewPathRef.current?.setAttribute('d', '');
          showTwinsNear(null);

          const { originalReceiverNodeId, originalReceiverPointId } = state;
          const pickedUp =
            originalReceiverNodeId && originalReceiverPointId
              ? { node: originalReceiverNodeId, port: originalReceiverPointId }
              : null;

          const movedClear =
            Math.hypot(lastClient.x - startClient.x, lastClient.y - startClient.y) >
            DROP_MOVE_RADIUS;
          // Released back on the socket it was dragged from, or never moved clear of the press
          // (a click on either socket of a wired input): keep the connection as is
          const original = originalSocket && engine.getPortWorld(nodeId, originalSocket);
          const hoveredPort =
            hovered && engine.getPortWorld(hovered.node, engineId(hovered.port, hovered.twin));
          const originalDistance = original ? getDistance(pointer, original) : Infinity;
          const releasedOnOriginal =
            (originalDistance <= DOT_HOVER_RADIUS &&
              (!hoveredPort || originalDistance <= getDistance(pointer, hoveredPort))) ||
            (!!pickedUp && !movedClear);
          if (!releasedOnOriginal) {
            // A new wire can open the picker. A picked-up wire disconnects on an empty drop.
            const { onDropOnEmpty } = propsRef.current;
            const overNode = (e: Event | null) => {
              const target = e?.target ?? null;
              if (isInsideNode(target)) return true;
              if (!(target instanceof Element)) return false;
              const rect = target.closest('[data-node-canvas-header-hit]')?.getBoundingClientRect();
              if (!rect) return false;
              const grown = {
                left: rect.left - NODE_RELEASE_REACH,
                top: rect.top - NODE_RELEASE_REACH,
                right: rect.right + NODE_RELEASE_REACH,
                bottom: rect.bottom + NODE_RELEASE_REACH,
              };
              return (
                lastClient.x >= grown.left &&
                lastClient.x <= grown.right &&
                lastClient.y >= grown.top &&
                lastClient.y <= grown.bottom
              );
            };
            const wantsDropToAdd = dropToAddRelease({
              enabled: !!onDropOnEmpty,
              pickedUp: !!pickedUp,
              hovered: !!hovered,
              movedClear,
              overNode: overNode(lastMouseUpRef.current),
            });
            const at = hovered;
            if (wantsDropToAdd && onDropOnEmpty) {
              onDropOnEmpty({
                port: { ...pressedRef, type, ...(pressed.twin ? { twin: true } : {}) },
                world: pointer,
                client: lastClient,
              });
            } else if (state.type === 'transmitter') {
              propsRef.current.onConnectionDrop({
                from: source,
                to: at && { node: at.node, port: at.port },
                pickedUp,
                sockets: dropSockets(sourceTwin, !!at?.twin),
                ...(movedClear && event.type === 'mouseup'
                  ? { releaseTarget: event.target, releaseAt: lastClient }
                  : {}),
                ...(pickedUp ? { pickedUpSockets: dropSockets(sourceTwin, originalTwin) } : {}),
              });
            } else if (at) {
              propsRef.current.onConnectionDrop({
                from: { node: at.node, port: at.port },
                to: source,
                pickedUp: null,
                sockets: dropSockets(at.twin, sourceTwin),
              });
            }
          }

          propsRef.current.onConnectionStateChange(null);
          propsRef.current.onHoveredPortChange(null);
        }
      );
    },
    [engine, startPointerSession]
  );

  const handlers = useMemo<NodeCanvasHandlers>(
    () => ({
      onDragStart: handleNodeDragStart,
      onConnectionMouseDown: handleConnectionMouseDown,
    }),
    [handleNodeDragStart, handleConnectionMouseDown]
  );

  // --- Canvas handlers ---

  const handleContainerMouseDown = (e: React.MouseEvent) => {
    // React bubbles events from portals (a node's select list or menu) up the component tree to
    // here; they aren't on the canvas
    if (!e.currentTarget.contains(e.target as Node)) return;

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

  return (
    <div
      ref={node => {
        containerRef.current = node;
        onContainerElement?.(node);
      }}
      data-node-canvas-container="true"
      className={styles.container}
      style={
        {
          '--node-canvas-background': background,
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
      <div ref={worldRef} className={styles.world} data-node-canvas-world="">
        <svg className={styles.edges} data-node-canvas-edges="true">
          {edges.map(edge => {
            const { from, to } = edge;
            // Hide the connection being dragged off its receiver
            if (
              connectionState?.originalReceiverNodeId === to.node &&
              connectionState?.originalReceiverPointId === to.port
            ) {
              return null;
            }

            // A receiver has one edge, so its key identifies the edge
            const edgeKey = portKey(to);
            const { onEdgeMake } = props;

            return (
              <ConnectionEdge
                key={edgeKey}
                edgeKey={edgeKey}
                fromNodeId={from.node}
                fromPointId={engineId(from.port, !!edge.fromTwin)}
                toNodeId={to.node}
                toPointId={engineId(to.port, !!edge.toTwin)}
                color={edgeColor(edge)}
                {...(onEdgeMake
                  ? {
                      onEdgeGesture: (e: React.MouseEvent) => {
                        if (spacePressed || e.button !== 0) return;
                        e.stopPropagation();
                        onEdgeMake(edge, engine.screenToWorld(e.clientX, e.clientY), {
                          x: e.clientX,
                          y: e.clientY,
                        });
                      },
                    }
                  : {})}
              />
            );
          })}

          {/* Connection preview while dragging; `d` is written by the pointer handlers */}
          <path
            ref={previewPathRef}
            data-export="skip"
            stroke="#3b82f6"
            strokeWidth="3"
            fill="none"
            strokeLinecap="round"
            strokeDasharray="5,5"
            opacity="0.6"
          />
        </svg>

        {edgeLabel && (
          <div className={styles.edgeLabels} data-export="skip">
            {edges.map(edge => {
              const { to } = edge;
              if (
                connectionState?.originalReceiverNodeId === to.node &&
                connectionState?.originalReceiverPointId === to.port
              ) {
                return null;
              }
              const label = edgeLabel(edge);
              if (label === null || label === undefined || label === false) return null;
              const edgeKey = portKey(to);
              return (
                <EdgeLabel key={edgeKey} edgeKey={edgeKey} className={styles.edgeLabel}>
                  {label}
                </EdgeLabel>
              );
            })}
          </div>
        )}

        {/* Canvases render at the settled zoom so they stay sharp when scaled up */}
        <CanvasRenderScaleContext.Provider value={renderScale}>
          {nodes.map(node => renderNode(node, handlers))}
        </CanvasRenderScaleContext.Provider>
      </div>

      {children}
    </div>
  );
}
