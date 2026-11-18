/**
 * BitsMixer's sheet: the node canvas library's `NodeCanvas` (docs/en/architecture/node-canvas/
 * README.md) over the sheet store, with BitsMixer's three kinds. The canvas's core rule holds:
 * dragging, panning and zooming never re-render React (the engine writes positions to the DOM, and
 * the store hears of a gesture only once it ends).
 */
import React, { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { themeColor } from '@shared/theme/theme';
import {
  ConnectionDrop,
  DOT_RADIUS,
  NodeCanvas,
  NodeCanvasHandlers,
} from '@features/node-canvas/canvas/node-canvas';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { edgesByReceiver } from '@features/node-canvas/graph/edges';
import type { ConnectionState } from '@features/node-canvas/canvas/connection-state';
import { NodeCanvasMinimap } from '@features/node-canvas/minimap/node-canvas-minimap';
import type { MinimapNodes } from '@features/node-canvas/minimap/use-node-canvas-minimap';
import { useSheetStore } from '../store/sheet-store';
import type { BmUiNode } from '../store/types';
import { OpNode } from '../nodes/op-node';
import { FileNode } from '../nodes/file-node';
import { HexMonitorNode } from '../nodes/hex-monitor-node';
import { nodeAccent } from '../nodes/node-look';
import { estimatedSize } from './placement';
import { EngineNotice } from './engine-notice';
import styles from './bitsmixer-sheet.module.scss';

const NO_INVALID: ReadonlySet<string> = new Set();
const LINE = themeColor('tools.bitsmixer.nodes.line');
const BACKGROUND = themeColor('tools.bitsmixer.sheet.background');

// --- Canvas callbacks: what a gesture changes in the sheet ---

function handleSpacePressedChange(pressed: boolean) {
  useSheetStore.getState().setSpacePressed(pressed);
}

function handleConnectionStateChange(state: ConnectionState | null) {
  useSheetStore.getState().setConnectionState(state);
}

function handleHoveredPortChange(key: string | null) {
  useSheetStore.getState().setHoveredPortKey(key);
}

function handleNodeDragStart(nodeId: string) {
  useSheetStore.getState().bringToFront(nodeId);
}

function handleNodeMove(nodeId: string, x: number, y: number) {
  useSheetStore.getState().moveNode(nodeId, x, y);
}

/** Connect where the sheet allows it; a wire dragged off an input and dropped elsewhere goes */
function handleConnectionDrop({ from, to, pickedUp }: ConnectionDrop) {
  const store = useSheetStore.getState();
  let connected = false;
  if (to) {
    if (pickedUp) store.disconnect(pickedUp);
    connected = store.connect(from, to);
    if (!connected && pickedUp) store.connect(from, pickedUp);
  } else if (pickedUp) {
    store.disconnect(pickedUp);
  }
  void connected;
}

const MINIMAP_NODES: MinimapNodes<BmUiNode> = {
  getNodes: () => useSheetStore.getState().nodes,
  subscribeNodes(listener) {
    let nodes = useSheetStore.getState().nodes;
    return useSheetStore.subscribe(state => {
      if (state.nodes !== nodes) {
        nodes = state.nodes;
        listener();
      }
    });
  },
  nodeSize: estimatedSize,
  nodeColor: nodeAccent,
};

export function BitsMixerSheet() {
  const engine = useNodeCanvasEngine();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const nodes = useSheetStore(s => s.nodes);
  const edges = useSheetStore(s => s.edges);
  const zStack = useSheetStore(s => s.zStack);
  const connectionState = useSheetStore(s => s.connectionState);
  const hoveredPortKey = useSheetStore(s => s.hoveredPortKey);
  const spacePressed = useSheetStore(s => s.spacePressed);
  const settledZoom = useSheetStore(s => s.viewport.zoom);

  const zIndexes = useMemo(() => new Map(zStack.map((id, i) => [id, i])), [zStack]);
  const activePortKey =
    hoveredPortKey !== null && edgesByReceiver(edges).has(hoveredPortKey) ? hoveredPortKey : null;

  // The store holds the viewport across visits; the engine holds the live one
  useLayoutEffect(() => {
    const { viewport } = useSheetStore.getState();
    engine.setViewport(viewport, { commit: false });
    engine.onViewportCommit = v => useSheetStore.getState().setViewport(v);
    return () => {
      engine.flushViewportCommit();
      engine.onViewportCommit = null;
    };
  }, [engine]);

  const handleDelete = useCallback((e: React.MouseEvent, nodeId: string) => {
    e.stopPropagation();
    useSheetStore.getState().removeNode(nodeId);
  }, []);
  const handleClick = useCallback((_e: React.MouseEvent, nodeId: string) => {
    useSheetStore.getState().bringToFront(nodeId);
  }, []);

  const renderNode = (node: BmUiNode, handlers: NodeCanvasHandlers) => {
    const common = {
      spacePressed,
      hoveredPointId: hoveredPortKey,
      activePortKey,
      dotRadius: DOT_RADIUS,
      zIndex: zIndexes.get(node.id) ?? 0,
      onDragStart: handlers.onDragStart,
      onConnectionMouseDown: handlers.onConnectionMouseDown,
      onDelete: handleDelete,
      onClick: handleClick,
      invalidPorts: NO_INVALID,
      nodeId: node.id,
    };
    switch (node.kind) {
      case 'op':
        return <OpNode key={node.id} {...common} node={node} />;
      case 'file':
        return <FileNode key={node.id} {...common} node={node} />;
      case 'monitor.hex':
        return <HexMonitorNode key={node.id} {...common} node={node} />;
    }
  };

  return (
    <div className={styles.root} data-bitsmixer-sheet>
      <NodeCanvas
        nodes={nodes}
        edges={edges}
        renderNode={renderNode}
        edgeColor={() => LINE}
        background={BACKGROUND}
        renderScale={settledZoom}
        spacePressed={spacePressed}
        dragLock
        connectionState={connectionState}
        containerRef={containerRef}
        onSpacePressedChange={handleSpacePressedChange}
        onConnectionStateChange={handleConnectionStateChange}
        onHoveredPortChange={handleHoveredPortChange}
        onNodeDragStart={handleNodeDragStart}
        onNodeMove={handleNodeMove}
        onConnectionDrop={handleConnectionDrop}
      >
        <NodeCanvasMinimap containerRef={containerRef} nodes={MINIMAP_NODES} />
        <EngineNotice />
      </NodeCanvas>
    </div>
  );
}
