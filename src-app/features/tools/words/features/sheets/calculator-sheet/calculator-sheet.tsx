import React, { useRef, useMemo, useImperativeHandle, useCallback, useLayoutEffect } from 'react';
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  DragOverlay,
} from '@dnd-kit/core';
import { Point } from '@shared/tools/words/domain/sheet';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { themeColor } from '@shared/theme/theme';
import {
  ConnectionDrop,
  DOT_RADIUS,
  NodeCanvas,
  NodeCanvasHandlers,
} from '@features/node-canvas/canvas/node-canvas';
import { getCalculatorNodes, useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import {
  isConnectionValid,
  getNodeConnectionDefinitions,
} from '@/words/features/calculator/helpers/connection-helpers';
import { ConnectionPoint } from '@features/node-canvas/geometry/ports';
import { Edge, edgesByReceiver, portKey } from '@features/node-canvas/graph/edges';
import {
  NodeCanvasEngineProvider,
  useNodeCanvasEngine,
} from '@features/node-canvas/engine/engine-context';
import { ConnectionState } from '@features/node-canvas/canvas/connection-state';
import { UnknownNode } from '@/words/features/calculator/nodes/unknown/unknown-node';
import {
  nodeInvalidPorts,
  sheetEdges,
  sheetNodes,
  SheetValues,
  useCalculatorSheet,
  useSheetValues,
} from '@/words/features/calculator/hooks/sheet-values';
import {
  definitionOf,
  nodeColorToken,
  nodeDefinitions,
} from '@/words/features/calculator/node-types/registry';
import type { MoreMenuProps } from '@features/node-canvas/kinds/types';
import { useToolbarDragDrop } from '@/words/features/calculator/hooks/use-toolbar-drag-drop';
import { useWordsSettings } from '@/words/stores/words-settings';
import { onBeforeSessionFlush } from '@/words/stores/persistence';
import { SheetProps } from '../types';
import { CalculatorSheetToolbar } from './calculator-sheet-toolbar';
import { PaletteMenus } from './palette-menu';
import { CalculatorMinimap } from './calculator-minimap';
import styles from './calculator-sheet.module.scss';

/** The more menus of the kinds, each mounted once */
const MORE_MENUS = [
  ...new Set(nodeDefinitions().flatMap(definition => definition.view.moreMenu ?? [])),
];

/**
 * The kinds' more menus; the one of the node whose menu is open is active, and gets the node's
 * "Copy all values" text (from the live node and the value it shows)
 */
function NodeMoreMenus({ values }: { values: SheetValues }) {
  const menuNode = useCalculatorStore(state => state.moreMenu.node);
  const definition = menuNode && definitionOf(menuNode);
  const activeMenu: React.ComponentType<MoreMenuProps> | null = definition?.view.moreMenu ?? null;

  let copyText: string | null | undefined;
  if (definition?.copyText && menuNode) {
    const node = values.nodes.find(n => n.id === menuNode.id) ?? menuNode;
    copyText = definition.copyText(
      node,
      values.nodeValues.get(node.id) ?? null,
      values.ports.get(node.id)
    );
  }

  return MORE_MENUS.map((MoreMenu, index) => {
    const active = activeMenu === MoreMenu;
    return <MoreMenu key={index} active={active} copyText={active ? copyText : undefined} />;
  });
}

/** The shown sheet's edges, now (for handlers) */
function currentEdges() {
  const { sheetId } = useCalculatorStore.getState();
  return sheetEdges(selectCalculatorSheet(useDocumentStore.getState(), sheetId));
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

// --- Canvas callbacks: what the node canvas's gestures change in the shown sheet ---

function handleSpacePressedChange(pressed: boolean) {
  const store = useCalculatorStore.getState();
  if (!pressed) {
    store.setSpacePressed(false);
  } else if (!store.spacePressed) {
    store.setSpacePressed(true);
  }
}

function handleConnectionStateChange(state: ConnectionState | null) {
  useCalculatorStore.getState().setConnectionState(state);
}

function handleHoveredPortChange(key: string | null) {
  useCalculatorStore.getState().setHoveredPointId(key);
}

function handleNodeDragStart(nodeId: string) {
  useCalculatorStore.getState().bringNodeToFront(nodeId);
}

function handleNodeMove(nodeId: string, x: number, y: number) {
  useCalculatorStore.getState().updateNodePosition(nodeId, x, y);
}

/**
 * Connect when the receiver accepts the line; a line dragged off a receiver and not connected
 * elsewhere is disconnected
 */
function handleConnectionDrop({ from, to, pickedUp }: ConnectionDrop) {
  const { connectNodes, disconnectTransmitterConnection } = useCalculatorStore.getState();
  const nodes = getCalculatorNodes();
  const edges = currentEdges();

  let connectionMade = false;
  if (to) {
    const fromPoint = getConnectionPoint(nodes, from.node, from.port);
    const toPoint = getConnectionPoint(nodes, to.node, to.port);

    if (fromPoint && toPoint && isConnectionValid(fromPoint, toPoint, nodes, edges)) {
      if (pickedUp) {
        disconnectTransmitterConnection(from.node, from.port, pickedUp.node, pickedUp.port);
      }
      connectNodes(fromPoint.nodeId, fromPoint.id, to.node, to.port);
      connectionMade = true;
    }
  }

  // Dragged off a receiver and dropped elsewhere: disconnect
  if (pickedUp && !connectionMade) {
    disconnectTransmitterConnection(from.node, from.port, pickedUp.node, pickedUp.port);
  }
}

function CalculatorSheetInner({ ref }: SheetProps) {
  const engine = useNodeCanvasEngine();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const dragLock = useWordsSettings().sheets.calculator.dragLock;

  // The shown sheet, from the document store
  const sheetId = useCalculatorStore(state => state.sheetId);
  const sheet = useCalculatorSheet(sheetId);
  const nodes = sheetNodes(sheet);
  const edges = sheetEdges(sheet);
  const connectionState = useCalculatorStore(state => state.connectionState);
  const hoveredPointId = useCalculatorStore(state => state.hoveredPointId);
  const spacePressed = useCalculatorStore(state => state.spacePressed);
  const nodeZIndexStack = useCalculatorStore(state => state.nodeZIndexStack);
  // Persisted zoom: the engine commits it once a pan/zoom gesture settles
  const settledZoom = sheet?.zoom ?? 1;
  const addNode = useCalculatorStore(state => state.addNode);
  const showMoreMenu = useCalculatorStore(state => state.showMoreMenu);
  const showPaletteMenu = useCalculatorStore(state => state.showPaletteMenu);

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
    showPaletteMenu,
  });

  // Values and invalid ports, memoized on the sheet; a node's own value and invalid ports keep
  // their identity while equal, so only the nodes whose display changes re-render
  const values = useSheetValues(sheetId);
  const { nodeValues, invalidPorts } = values;

  // The hovered port while dragging a connection, when it already has one (it would be replaced)
  const activePortKey =
    hoveredPointId !== null && edgesByReceiver(edges).has(hoveredPointId) ? hoveredPointId : null;

  const zIndexes = useMemo(
    () => new Map(nodeZIndexStack.map((id, index) => [id, index])),
    [nodeZIndexStack]
  );

  // The document store holds the persisted viewport; the engine holds the live one. Adopt
  // stored changes (sheet switch, restore, load) and commit settled engine changes back.
  useLayoutEffect(() => {
    const viewportOf = (sheetId: string) => {
      const shown = selectCalculatorSheet(useDocumentStore.getState(), sheetId);
      return shown ? { zoom: shown.zoom, pan: shown.pan } : { zoom: 1, pan: { x: 0, y: 0 } };
    };
    let adopted = viewportOf(useCalculatorStore.getState().sheetId);
    const adopt = () => {
      const next = viewportOf(useCalculatorStore.getState().sheetId);
      if (next.zoom !== adopted.zoom || next.pan !== adopted.pan) {
        adopted = next;
        engine.setViewport({ x: next.pan.x, y: next.pan.y, zoom: next.zoom }, { commit: false });
      }
    };

    engine.onViewportCommit = viewport =>
      useCalculatorStore.getState().setViewport(viewport.zoom, { x: viewport.x, y: viewport.y });
    engine.setViewport(
      { x: adopted.pan.x, y: adopted.pan.y, zoom: adopted.zoom },
      { commit: false }
    );

    const unsubscribeSheet = useCalculatorStore.subscribe((state, prev) => {
      if (state.sheetId !== prev.sheetId) {
        // Persist a gesture that hadn't settled yet to the sheet it belongs to
        const pending = engine.takePendingViewportCommit();
        if (pending && prev.sheetId) {
          state.setViewport(pending.zoom, { x: pending.x, y: pending.y }, prev.sheetId);
        }
        adopt();
      }
    });
    const unsubscribeDocument = useDocumentStore.subscribe(adopt);
    const unregisterFlush = onBeforeSessionFlush(() => engine.flushViewportCommit());

    return () => {
      unsubscribeSheet();
      unsubscribeDocument();
      unregisterFlush();
      engine.flushViewportCommit();
      engine.onViewportCommit = null;
    };
  }, [engine]);

  // --- Node handlers (stable) ---

  const handleNodeMoreMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>, nodeId: string) => {
      const node = getCalculatorNodes().find(n => n.id === nodeId);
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

  useImperativeHandle(ref, () => ({
    reset: () => engine.resetViewport(),
  }));

  const renderNode = (node: CalculatorNode, handlers: NodeCanvasHandlers) => {
    const commonProps = {
      nodeId: node.id,
      value: nodeValues.get(node.id) ?? null,
      detail: values.nodeDetails.get(node.id) ?? null,
      spacePressed,
      hoveredPointId,
      activePortKey,
      dotRadius: DOT_RADIUS,
      zIndex: zIndexes.get(node.id) ?? 0,
      onDragStart: handlers.onDragStart,
      onConnectionMouseDown: handlers.onConnectionMouseDown,
      onDelete: handleNodeDelete,
      onClick: handleNodeClick,
      invalidPorts: nodeInvalidPorts(values, node.id),
    };

    const definition = definitionOf(node);
    if (definition) {
      const { component: NodeComponent, titleKey, moreMenu } = definition.view;
      return (
        <NodeComponent
          key={node.id}
          {...commonProps}
          node={node}
          titleKey={titleKey}
          colorToken={nodeColorToken(node)}
          onMoreMenu={moreMenu ? handleNodeMoreMenu : undefined}
        />
      );
    }

    // A kind this version doesn't know (type or subtype), kept from the document (D7)
    return <UnknownNode key={node.id} {...commonProps} node={node} />;
  };

  const normalLineColor = themeColor('tools.words.sheets.calculator.lines.normal');
  const invalidLineColor = themeColor('tools.words.sheets.calculator.lines.invalid');
  // A line is red when its receiver is invalid
  const edgeColor = (edge: Edge) =>
    invalidPorts.has(portKey(edge.to)) ? invalidLineColor : normalLineColor;

  return (
    <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <DragOverlay dropAnimation={null}>{getOverlayContent()}</DragOverlay>
      <div className={styles.root}>
        <CalculatorSheetToolbar />
        <NodeMoreMenus values={values} />
        <PaletteMenus />

        <NodeCanvas
          nodes={nodes}
          edges={edges}
          renderNode={renderNode}
          edgeColor={edgeColor}
          background={themeColor('tools.words.sheets.calculator.background')}
          renderScale={settledZoom}
          spacePressed={spacePressed}
          dragLock={dragLock}
          connectionState={connectionState}
          containerRef={containerRef}
          onContainerElement={setDroppableRef}
          onSpacePressedChange={handleSpacePressedChange}
          onConnectionStateChange={handleConnectionStateChange}
          onHoveredPortChange={handleHoveredPortChange}
          onNodeDragStart={handleNodeDragStart}
          onNodeMove={handleNodeMove}
          onConnectionDrop={handleConnectionDrop}
        >
          <CalculatorMinimap containerRef={containerRef} />
        </NodeCanvas>
      </div>
    </DndContext>
  );
}

export function CalculatorSheet(props: SheetProps) {
  return (
    <NodeCanvasEngineProvider>
      <CalculatorSheetInner {...props} />
    </NodeCanvasEngineProvider>
  );
}
