import React, { useRef, useMemo, useImperativeHandle, useCallback, useLayoutEffect } from 'react';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { Point } from '@shared/domain/geometry';
import { themeCssColor } from '@shared/theme/theme';
import {
  DOT_RADIUS,
  NodeCanvas,
  NodeCanvasHandlers,
} from '@features/node-canvas/canvas/node-canvas';
import {
  getCalculatorNodes,
  selectionSettled,
  useCalculatorStore,
} from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { Edge, edgesByReceiver, portKey } from '@shared/domain/edges';
import {
  NodeCanvasEngineProvider,
  useNodeCanvasEngine,
} from '@features/node-canvas/engine/engine-context';
import { ConnectionState } from '@features/node-canvas/canvas/connection-state';
import {
  onlySelected,
  pressesSeveral,
  selectOnPress,
  takeFocus,
  type CanvasSelection,
} from '@features/node-canvas/canvas/selection';
import type { NodeMove } from '@features/node-canvas/canvas/use-node-drag';
import { useSelectionKeys, type SheetSelection } from '@features/node-canvas/canvas/selection-keys';
import { CANVAS_NODE, HEADER } from '@features/node-canvas/canvas/node-surface';
import { nodeMenuControl } from '@features/node-canvas/nodes/copy-id-item';
import { frameSelection } from '@features/node-canvas/frames/canvas-frames';
import { useShownCanvas } from '@features/node-canvas/export/shown-canvas';
import { useKeptCentre } from '@features/node-canvas/canvas/keep-centre';
import { useSidebarKeys } from '@features/node-canvas/monitor-sidebar/sidebar-keys';
import { useSheetFit } from '@features/node-canvas/canvas/sheet-fit';
import { MonitorNodeMoreMenu } from '@/words/features/calculator/nodes/monitor/monitor-node-more-menu';
import {
  CalculatorMonitorSidebar,
  MONITOR_PANEL,
} from '@/words/features/calculator/monitor-sidebar/monitor-sidebar';
import { SidebarWindowHost } from '@/words/features/calculator/monitor-sidebar/sidebar-window-view';
import { selectionActions } from '@/words/features/calculator/nodes/base/selection-actions';
import { SelectionBar } from '@features/node-canvas/ui/selection-bar';
import { SELECTED } from '@/words/features/calculator/nodes/base/node-frame';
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
import { useWordsSettingsStore } from '@/words/stores/words-settings';
import { sheetFrames, shownCanvas } from '@/words/features/calculator/export/shown-sheet';
import { onHistoryRestore } from '@/words/stores/history';
import { renameNode } from '@/words/stores/node-name';
import { sheetFit } from '@/words/stores/sheet-fit';
import { onBeforeSessionFlush } from '@/words/stores/persistence';
import { SheetProps } from '../types';
import { CalculatorSheetToolbar } from './calculator-sheet-toolbar';
import { CalculatorSidebar } from './calculator-sidebar';
import { CalculatorMinimap } from './calculator-minimap';
import { handleConnectionDrop, hoveredPortOf, withHoveredPort } from './connection-drop';
import { useDropAdd } from './use-drop-add';
import styles from './calculator-sheet.module.scss';

/** The menu of a kind without one of its own, and of a kind this version doesn't know */
const PLAIN_MENU = MonitorNodeMoreMenu;

/** The more menus of the kinds, each mounted once */
const MORE_MENUS = [
  ...new Set([
    PLAIN_MENU,
    ...nodeDefinitions().flatMap(definition => definition.view.moreMenu ?? []),
  ]),
];

/**
 * The kinds' more menus; the one of the node whose menu is open is active, and gets the node's
 * "Copy all values" text (from the live node and the value it shows)
 */
function NodeMoreMenus({ values }: { values: SheetValues }) {
  const menuNode = useCalculatorStore(state => state.moreMenu.node);
  const definition = menuNode && definitionOf(menuNode);
  const activeMenu: React.ComponentType<MoreMenuProps> | null =
    menuNode && (definition?.view.moreMenu ?? PLAIN_MENU);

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

function handleNodesToFront(ids: readonly string[]) {
  useCalculatorStore.getState().bringAllToFront(ids);
}

function handleNodesMove(moves: readonly NodeMove[]) {
  useCalculatorStore.getState().moveNodes(moves);
}

const CANVAS_SELECTION: CanvasSelection = {
  color: SELECTED,
  selected: () => useCalculatorStore.getState().selected,
  set: ids => useCalculatorStore.getState().setSelected(ids),
  settled: selectionSettled,
};

/** The sheet's selection, for the keys that every node canvas has */
function selection(): SheetSelection {
  const frame = frameSelection(sheetFrames);
  if (frame) return frame;
  const { selected, clearSelection, removeNodes, turnReroutes } = useCalculatorStore.getState();
  const nodes = getCalculatorNodes();
  return {
    selected,
    clear: clearSelection,
    remove: removeNodes,
    rename() {
      const node = onlySelected(selected, nodes);
      return node !== undefined && renameNode(node.id);
    },
    turn() {
      const dots = selected.filter(id => nodes.find(node => node.id === id)?.type === 'reroute');
      if (dots.length > 0) turnReroutes(dots);
      return dots.length > 0;
    },
  };
}

/** A double-click or an Alt-click on a line makes a Reroute in it, where the pointer was */
function handleEdgeMake(edge: Edge, world: Point) {
  useCalculatorStore.getState().splitEdge(edge.to, world);
}

/** A right-click on a node's header opens the menu of its More button, where the pointer is */
function openHeaderMenu(e: React.MouseEvent<HTMLElement>) {
  const { target, currentTarget } = e;
  // In a popover of the header, a portal, the browser's own menu copies the text selected there
  if (!(target instanceof Element) || !currentTarget.contains(target)) return;
  const id = target.closest(HEADER)?.closest(CANVAS_NODE)?.getAttribute('data-node-canvas-node');
  const node = getCalculatorNodes().find(n => n.id === id);
  const button = node && nodeMenuControl(node.id);
  if (!node || !button) return;
  e.preventDefault();
  useCalculatorStore.getState().showMoreMenu(button, node, { x: e.clientX, y: e.clientY });
}

/** On its own, as the sheet isn't drawn again by a selection; a change of the sheet draws both */
function CalculatorSelectionBar() {
  const selected = useCalculatorStore(state => state.selected);
  return (
    <SelectionBar
      count={selected.length}
      actions={() => selectionActions(selected)}
      onClear={() => useCalculatorStore.getState().clearSelection()}
    />
  );
}

function CalculatorSheetInner({ ref }: SheetProps) {
  const engine = useNodeCanvasEngine();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const dragLock = useWordsSettingsStore(state => state.sheets.calculator.dragLock);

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
  const showMoreMenu = useCalculatorStore(state => state.showMoreMenu);

  // Values and invalid ports, memoized on the sheet; a node's own value and invalid ports keep
  // their identity while equal, so only the nodes whose display changes re-render
  const values = useSheetValues(sheetId);
  const { nodeValues, invalidPorts } = values;

  // The hovered port while dragging a connection, when it already has one (it would be replaced)
  const activePortKey =
    hoveredPointId !== null && edgesByReceiver(edges).has(hoveredPointId) ? hoveredPointId : null;

  // The port a dragged wire is over is drawn refused when the drop would be
  const hoveredPort = useMemo(
    () => hoveredPortOf(nodes, edges, connectionState, hoveredPointId),
    [nodes, edges, connectionState, hoveredPointId]
  );
  const hoveredNodePorts = useMemo(
    () => hoveredPort && withHoveredPort(nodeInvalidPorts(values, hoveredPort.nodeId), hoveredPort),
    [values, hoveredPort]
  );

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

  useSheetFit(engine, sheetFit);
  useShownCanvas(shownCanvas, engine);
  useKeptCentre(engine, containerRef);
  const inMonitors = useSidebarKeys(MONITOR_PANEL);
  useSelectionKeys(
    useMemo(
      () => ({
        canvas: containerRef,
        selection,
        selectAll: () => sheetFrames.selectNodes(getCalculatorNodes().map(node => node.id)),
        elsewhere: inMonitors,
      }),
      [inMonitors]
    )
  );

  // An undone or redone step that shows nothing on the screen pans to its nodes, once they're drawn
  useLayoutEffect(
    () =>
      onHistoryRestore(ids => {
        if (ids.length) requestAnimationFrame(() => engine.revealNodes(ids));
      }),
    [engine]
  );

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

  const handleNodeClick = useCallback((e: React.MouseEvent, nodeId: string) => {
    const { selected, bringNodeToFront } = useCalculatorStore.getState();
    if (!pressesSeveral(e, nodeId, selected)) bringNodeToFront(nodeId);
  }, []);

  const { onDropOnEmpty, onContextMenu, popover } = useDropAdd();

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
      invalidPorts:
        hoveredNodePorts && hoveredPort?.nodeId === node.id
          ? hoveredNodePorts
          : nodeInvalidPorts(values, node.id),
    };

    const definition = definitionOf(node);
    if (definition) {
      const { component: NodeComponent, titleKey } = definition.view;
      return (
        <NodeComponent
          key={node.id}
          {...commonProps}
          node={node}
          titleKey={titleKey}
          colorToken={nodeColorToken(node)}
          onMoreMenu={handleNodeMoreMenu}
        />
      );
    }

    // A kind this version doesn't know (type or subtype), kept from the document (D7)
    return (
      <UnknownNode key={node.id} {...commonProps} node={node} onMoreMenu={handleNodeMoreMenu} />
    );
  };

  const normalLineColor = themeCssColor('tools.words.sheets.calculator.lines.normal');
  const invalidLineColor = themeCssColor('tools.words.sheets.calculator.lines.invalid');
  // A line is red when its receiver is invalid
  const edgeColor = (edge: Edge) =>
    invalidPorts.has(portKey(edge.to)) ? invalidLineColor : normalLineColor;

  return (
    <div className={styles.root}>
      <CalculatorSidebar />
      <div
        className={styles.column}
        onContextMenu={e => {
          openHeaderMenu(e);
          onContextMenu(e);
        }}
        onPointerDownCapture={e => {
          takeFocus(e.target);
          selectOnPress(e, useCalculatorStore.getState());
        }}
      >
        <CalculatorSheetToolbar />
        <NodeMoreMenus values={values} />

        <NodeCanvas
          nodes={nodes}
          edges={edges}
          renderNode={renderNode}
          frames={sheetFrames}
          edgeColor={edgeColor}
          background={themeCssColor('tools.words.sheets.calculator.background')}
          renderScale={settledZoom}
          spacePressed={spacePressed}
          dragLock={dragLock}
          connectionState={connectionState}
          containerRef={containerRef}
          onSpacePressedChange={handleSpacePressedChange}
          onConnectionStateChange={handleConnectionStateChange}
          onHoveredPortChange={handleHoveredPortChange}
          sheetKey={sheetId}
          selection={CANVAS_SELECTION}
          onNodesToFront={handleNodesToFront}
          onNodesMove={handleNodesMove}
          onConnectionDrop={handleConnectionDrop}
          onDropOnEmpty={onDropOnEmpty}
          onEdgeMake={handleEdgeMake}
        >
          <CalculatorMinimap containerRef={containerRef} />
          <CalculatorSelectionBar />
        </NodeCanvas>
        {popover}
      </div>
      <CalculatorMonitorSidebar />
      <SidebarWindowHost />
    </div>
  );
}

export function CalculatorSheet(props: SheetProps) {
  return (
    <NodeCanvasEngineProvider>
      <CalculatorSheetInner {...props} />
    </NodeCanvasEngineProvider>
  );
}
