/**
 * BitsMixer's sheet: the node canvas library's `NodeCanvas` (docs/en/architecture/node-canvas/
 * README.md) over the sheet store, with BitsMixer's three kinds. The canvas's core rule holds:
 * dragging, panning and zooming never re-render React (the engine writes positions to the DOM, and
 * the store hears of a gesture only once it ends).
 */
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hasDesktopHost } from '@shared/bitsmixer/client/desktop';
import { isVSCode } from '@utils/system';
import { themeColor } from '@shared/theme/theme';
import {
  ConnectionDrop,
  DOT_RADIUS,
  NodeCanvas,
  NodeCanvasHandlers,
} from '@features/node-canvas/canvas/node-canvas';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { Edge, edgesByReceiver } from '@features/node-canvas/graph/edges';
import type { ConnectionState } from '@features/node-canvas/canvas/connection-state';
import { NodeCanvasMinimap } from '@features/node-canvas/minimap/node-canvas-minimap';
import { ViewControls, ZoomChip } from '@features/node-canvas/ui/view-controls';
import type { MinimapNodes } from '@features/node-canvas/minimap/use-node-canvas-minimap';
import { onBeforeLoad, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import type { BmUiNode } from '@/bitsmixer/stores/types';
import { OpNode } from '@/bitsmixer/features/nodes/op-node';
import { FileNode } from '@/bitsmixer/features/nodes/file-node';
import { InputNode } from '@/bitsmixer/features/nodes/input-node';
import { OpaqueFrame } from '@/bitsmixer/features/nodes/opaque-node';
import { HexMonitorNode } from '@/bitsmixer/features/nodes/hex-monitor-node';
import { TextMonitorNode } from '@/bitsmixer/features/nodes/text-monitor-node';
import { TreeMonitorNode } from '@/bitsmixer/features/nodes/tree-monitor-node';
import { nodeAccent } from '@/bitsmixer/features/nodes/node-look';
import { dropRefusal, inputByKey, isUtf8Wire } from '@/bitsmixer/stores/ports';
import { insertParseJson } from './insert-parse';
import { DropHint } from './drop-hint';
import { estimatedSize } from './placement';
import { Utf8WireChip } from './wire-chip';
import { EngineNotice } from './engine-notice';
import { SourceNotice } from './source-notice';
import { ReopenNotice } from './reopen-notice';
import { HostNotice } from './host-notice';
import { EmptyHint } from './empty-hint';
import { openFileInto } from '@/bitsmixer/engine/files';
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

/**
 * Connect where the sheet allows it; a wire dragged off an input and dropped elsewhere goes. A
 * bytes or text wire dropped on a Tree view gets Parse JSON put between them (task 120 fix 1).
 */
function dropConnection(engine: NodeCanvasEngine, { from, to, pickedUp }: ConnectionDrop) {
  const store = useSheetStore.getState();
  if (to) {
    if (pickedUp) store.disconnect(pickedUp);
    if (store.connect(from, to)) return;
    const refusal = dropRefusal(useSheetStore.getState(), from, to);
    if (refusal?.kind === 'parseJson' && insertParseJson(engine, from, to.node)) return;
    if (pickedUp) store.connect(from, pickedUp);
  } else if (pickedUp) {
    store.disconnect(pickedUp);
  }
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

/** Whether a drag carries files */
function draggingFiles(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes('Files');
}

/**
 * The web takes a dropped file (the worker reads the `File`). The desktop's webview gives the page
 * no path for a dropped file, and its engine only opens what the host opened, so there the open
 * dialog is the way in (UI.md).
 */
// The desktop gives no path for a drop, and VS Code's webview takes files from its own dialog
const DROP_FILES = !hasDesktopHost(globalThis) && !isVSCode;

export function BitsMixerSheet() {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const [dropping, setDropping] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const nodes = useSheetStore(s => s.nodes);
  const edges = useSheetStore(s => s.edges);
  const zStack = useSheetStore(s => s.zStack);
  const connectionState = useSheetStore(s => s.connectionState);
  const hoveredPortKey = useSheetStore(s => s.hoveredPortKey);
  const spacePressed = useSheetStore(s => s.spacePressed);
  const settledZoom = useSheetStore(s => s.viewport.zoom);
  /** Another sheet shown (a tab, an Open): its nodes are drawn afresh, as node ids repeat */
  const loads = useSheetStore(s => s.loads);
  const dragLock = useBmSettings(s => s.sheet.dragLock);

  const zIndexes = useMemo(() => new Map(zStack.map((id, i) => [id, i])), [zStack]);
  const handleConnectionDrop = useCallback(
    (drop: ConnectionDrop) => dropConnection(engine, drop),
    [engine]
  );
  // The port a dragged wire hovers and can't go into is drawn as refused (its hint: DropHint);
  // one Parse JSON would be put before isn't refused
  const refusedPorts = useMemo(() => {
    if (!connectionState || hoveredPortKey === null) return NO_INVALID;
    const sheet = { nodes, edges };
    const to = inputByKey(sheet, hoveredPortKey);
    const from = { node: connectionState.nodeId, port: connectionState.pointId };
    const refusal = to && dropRefusal(sheet, from, to);
    return refusal && refusal.kind !== 'parseJson' ? new Set([hoveredPortKey]) : NO_INVALID;
  }, [connectionState, hoveredPortKey, nodes, edges]);
  const activePortKey =
    hoveredPortKey !== null && edgesByReceiver(edges).has(hoveredPortKey) ? hoveredPortKey : null;

  // The store holds the viewport across visits; the engine holds the live one. A sheet leaving
  // (another tab, an Open) takes its viewport first, so a commit due later never lands on the next
  useLayoutEffect(() => {
    engine.onViewportCommit = v => useSheetStore.getState().setViewport(v);
    const off = onBeforeLoad(() => engine.flushViewportCommit());
    return () => {
      off();
      engine.flushViewportCommit();
      engine.onViewportCommit = null;
    };
  }, [engine]);
  // Each sheet shown at its own viewport
  useLayoutEffect(() => {
    engine.setViewport(useSheetStore.getState().viewport, { commit: false });
  }, [engine, loads]);

  const handleDelete = useCallback((e: React.MouseEvent, nodeId: string) => {
    e.stopPropagation();
    useSheetStore.getState().removeNode(nodeId);
  }, []);
  const handleClick = useCallback((_e: React.MouseEvent, nodeId: string) => {
    useSheetStore.getState().bringToFront(nodeId);
  }, []);

  // A text wire into a bytes port shows that its text goes in as UTF-8
  const edgeLabel = useCallback(
    (edge: Edge) => (isUtf8Wire({ nodes }, edge.from, edge.to) ? <Utf8WireChip /> : null),
    [nodes]
  );

  const renderNode = (node: BmUiNode, handlers: NodeCanvasHandlers) => {
    const key = `${loads}:${node.id}`;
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
      invalidPorts: refusedPorts,
      nodeId: node.id,
    };
    switch (node.kind) {
      case 'op':
        return <OpNode key={key} {...common} node={node} />;
      case 'file':
        return <FileNode key={key} {...common} node={node} />;
      case 'input':
        return <InputNode key={key} {...common} node={node} />;
      case 'opaque':
        return <OpaqueFrame key={key} {...common} node={node} />;
      case 'monitor.hex':
        return <HexMonitorNode key={key} {...common} node={node} />;
      case 'monitor.text':
        return <TextMonitorNode key={key} {...common} node={node} />;
      case 'monitor.tree':
        return <TreeMonitorNode key={key} {...common} node={node} />;
    }
  };

  const onDragOver = (e: React.DragEvent) => {
    if (!DROP_FILES || !draggingFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dropping) setDropping(true);
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDropping(false);
  };
  // A dropped file makes a File node where it was dropped
  const onDrop = (e: React.DragEvent) => {
    setDropping(false);
    if (!DROP_FILES || !draggingFiles(e)) return;
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    const at = engine.screenToWorld(e.clientX, e.clientY);
    files.forEach((file, i) => {
      const id = useSheetStore
        .getState()
        .addNode(
          { kind: 'file' },
          { x: Math.round(at.x - 40), y: Math.round(at.y - 12 + i * 150) }
        );
      void openFileInto(id, { source: file, name: file.name });
    });
  };

  return (
    <div
      className={styles.root}
      data-bitsmixer-sheet
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* The view controls, as Words' calculator toolbar has them (no Export: no sheet export yet) */}
      <div className={styles.viewBar} data-bm-view-bar>
        <ViewControls
          dragLock={dragLock}
          onDragLockChange={on => useBmSettings.getState().setSheetSetting('dragLock', on)}
        />
        <ZoomChip zoom={settledZoom} />
      </div>
      <NodeCanvas
        nodes={nodes}
        edges={edges}
        renderNode={renderNode}
        edgeColor={() => LINE}
        edgeLabel={edgeLabel}
        background={BACKGROUND}
        renderScale={settledZoom}
        spacePressed={spacePressed}
        dragLock={dragLock}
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
        <SourceNotice />
        <ReopenNotice />
        <HostNotice />
        <EmptyHint dropFiles={DROP_FILES} />
        <DropHint />
        {dropping && <div className={styles.dropping}>{t('tools.bitsmixer.sheet.dropHere')}</div>}
      </NodeCanvas>
    </div>
  );
}
