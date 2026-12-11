/**
 * BitsMixer's sheet: the node canvas library's `NodeCanvas` (docs/en/architecture/node-canvas/
 * README.md) over the sheet store, with BitsMixer's three kinds. The canvas's core rule holds:
 * dragging, panning and zooming never re-render React (the engine writes positions to the DOM, and
 * the store hears of a gesture only once it ends).
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { showSnack } from '@shared/ui/snack';
import { hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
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
import { Edge, edgesByReceiver, portKey, samePort } from '@features/node-canvas/graph/edges';
import type { ConnectionState } from '@features/node-canvas/canvas/connection-state';
import type { DropOnEmpty } from '@features/node-canvas/canvas/node-canvas';
import { JUNCTION_IN, JUNCTION_OUT } from '@features/node-canvas/nodes/junction';
import { DropAddPopover, type DropEntry } from '@features/node-canvas/picker/drop-add-popover';
import { NodeCanvasMinimap } from '@features/node-canvas/minimap/node-canvas-minimap';
import { ViewControls, ZoomChip } from '@features/node-canvas/ui/view-controls';
import { useEmbedAddedSetting } from './embed-added-setting';
import { PortLegend } from './port-legend';
import type { MinimapNodes } from '@features/node-canvas/minimap/use-node-canvas-minimap';
import { onBeforeLoad, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { OpNode } from '@/bitsmixer/features/nodes/op-node';
import { FileNode } from '@/bitsmixer/features/nodes/file-node';
import { NumberInputNode } from '@/bitsmixer/features/nodes/number-input-node';
import { ListInputNode } from '@/bitsmixer/features/nodes/list-input-node';
import { InputNode, inputDrops } from '@/bitsmixer/features/nodes/input-node';
import { ChainNode } from '@/bitsmixer/features/nodes/chain-node';
import { ChainPortNode } from '@/bitsmixer/features/nodes/chain-port-node';
import { SaveNode } from '@/bitsmixer/features/save/save-node';
import {
  isOpen,
  openInstance,
  refuse,
  shownReadOnly,
  up,
  useOpenChain,
} from '@/bitsmixer/stores/open-chain';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { requestRename } from '@/bitsmixer/stores/rename-request';
import { OpaqueFrame } from '@/bitsmixer/features/nodes/opaque-node';
import { HexMonitorNode } from '@/bitsmixer/features/nodes/hex-monitor-node';
import { TextMonitorNode } from '@/bitsmixer/features/nodes/text-monitor-node';
import { TreeMonitorNode } from '@/bitsmixer/features/nodes/tree-monitor-node';
import { CheckMonitorNode } from '@/bitsmixer/features/check/check-monitor-node';
import { DiffMonitorNode } from '@/bitsmixer/features/diff/diff-monitor-node';
import { ReportMonitorNode } from '@/bitsmixer/features/report/report-monitor-node';
import { TreeNode } from '@/bitsmixer/features/tree-builder/tree-node';
import { EntropyMonitorNode } from '@/bitsmixer/features/entropy/entropy-monitor-node';
import { ImageMonitorNode } from '@/bitsmixer/features/image/image-monitor-node';
import { nodeAccent } from '@/bitsmixer/features/nodes/node-look';
import {
  converterOf,
  dropRefusal,
  portByKey,
  outputTypeOf,
  portOf,
} from '@/bitsmixer/stores/ports';
import { hoverType, kindSignature } from '@/bitsmixer/features/nodes/port-hover';
import { RerouteNodeView } from '@/bitsmixer/features/nodes/reroute-node';
import { useEntries, Glyph } from '@/bitsmixer/features/picker/picker';
import { dropCandidates, everyCandidate, type DropCandidate, type DropDrag } from './drop-add';
import { insertParseJson, insertTextToNumber, parserFromEngine, parserNow } from './insert-parse';
import { onHistoryRestore } from '@/bitsmixer/stores/history';
import { keepStoreInStepWithEngine, roughAt } from './place-new';
import { OutputMenu, outputAt, type OutputMenuAt } from '@/bitsmixer/features/sidebar/output-menu';
import { inField, isTyping, onControl } from './sheet-keys';
import { dropOnTree } from '@/bitsmixer/features/tree-builder/tree-wire-drop';
import { DropHint } from './drop-hint';
import { estimatedSize } from '@/bitsmixer/stores/node-sizes';
import { WireChip } from './wire-chip';
import { EngineNotice } from './engine-notice';
import { SourceNotice } from './source-notice';
import { ReopenNotice } from './reopen-notice';
import { HostNotice } from './host-notice';
import { BypassNotice } from './bypass-notice';
import { SaveNotice } from './save-notice';
import { isBypassKey, toggleBypassOf } from '@/bitsmixer/features/nodes/bypass-toggle';
import { isCollapseKey } from '@/bitsmixer/features/nodes/node-menu';
import { collapse } from '@/bitsmixer/stores/chain-actions';
import { onPageCommand } from '@/bitsmixer/stores/page-commands';
import { EmptyHint } from './empty-hint';
import { openFileInto } from '@/bitsmixer/engine/files';
import { dragFileCount, droppedFiles, planDrop } from './file-drop';
import { PickerToggles, SidebarToggle } from '@/bitsmixer/features/surface/panel-toggles';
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

function handleHoveredPortChange(key: string | null, twin?: boolean) {
  useSheetStore.getState().setHoveredPortKey(key, twin);
}

function handleNodeDragStart(nodeId: string) {
  useSheetStore.getState().bringToFront(nodeId);
}

function handleNodeMove(nodeId: string, x: number, y: number) {
  useSheetStore.getState().moveNode(nodeId, x, y);
}

/**
 * Connect where the sheet allows it; a wire dragged off an input and dropped elsewhere goes. A
 * bytes or text wire dropped on a Tree view gets a parser put between them: Parse
 * JSON, or Parse YAML or Parse TOML when the data clearly is one (insert-parse.ts). When
 * neither the file's name nor an Input's own bytes say, the engine's first bytes for the wire do,
 * and the parser comes a moment later. The wire uses the sockets it was drawn from and dropped on;
 * a picked-up wire dropped on its input's other socket moves there, the same wire.
 */
function dropConnection(
  engine: NodeCanvasEngine,
  { from, to, pickedUp, sockets, pickedUpSockets }: ConnectionDrop
) {
  const store = useSheetStore.getState();
  if (to) {
    if (pickedUp && samePort(pickedUp, to)) {
      store.connect(from, to, sockets);
      return;
    }
    const tryDrop = (parser?: string) => {
      const current = useSheetStore.getState();
      if (pickedUp) current.disconnect(pickedUp);
      if (current.connect(from, to, sockets)) return;
      const refusal = dropRefusal(useSheetStore.getState(), from, to);
      if (refusal?.kind === 'toNumber' && insertTextToNumber(engine, from, to, sockets)) return;
      if (
        refusal?.kind === 'parseJson' &&
        parser &&
        insertParseJson(engine, from, to.node, parser, sockets)
      )
        return;
      if (pickedUp) current.connect(from, pickedUp, pickedUpSockets);
    };
    if (dropRefusal(store, from, to)?.kind === 'parseJson') {
      const parser = parserNow(store, from);
      if (parser) tryDrop(parser);
      else {
        const { loads, edges } = store;
        void parserFromEngine(from).then(op => {
          const current = useSheetStore.getState();
          if (current.loads === loads && current.edges === edges) tryDrop(op);
        });
      }
    } else tryDrop();
  } else if (pickedUp) {
    store.disconnect(pickedUp);
  }
}

/**
 * The drop-to-add popover's choice: the node goes where the wire was let go, its
 * landing port on the exact release point, and the wire rewires through it. Two cases, because
 * the popover is for new wires only: a new wire from the dragged output lands on
 * the node's accepting input; a drag pulled from an empty input is fed by the new node's output.
 * The dragged port's end keeps the socket it was drawn from (its twin or its side); the new node's
 * end is its landing port's side socket. If the connection fails, remove the candidate node.
 */
function applyDropAdd(
  engine: NodeCanvasEngine,
  drop: DropOnEmpty,
  drag: DropDrag,
  cand: DropCandidate
) {
  const id = useSheetStore.getState().addNode(cand.node, roughAt(cand.node, drop.world));
  engine.placeNodeWithPortAt(id, cand.landing, drop.world);
  keepStoreInStepWithEngine(engine, id);
  const s = useSheetStore.getState();
  const landing = { node: id, port: cand.landing };
  const twin = drop.port.twin === true;
  if (drag.direction === 'output') {
    const from = { node: drop.port.node, port: drop.port.port };
    if (!s.connect(from, landing, twin ? { fromTwin: true } : {})) s.removeNode(id);
  } else {
    const to = { node: drop.port.node, port: drop.port.port };
    if (!s.connect(landing, to, twin ? { toTwin: true } : {})) s.removeNode(id);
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

/** A drag must move this far before it's a drag, not a click */
const DRAG_THRESHOLD = 4;

/**
 * A built-in chain's definition is read-only: a press on a header that moves is refused (the bar's
 * line flashes once); a click still selects
 */
function refuseDrag(e: React.MouseEvent): void {
  if (e.button !== 0) return;
  const start = { x: e.clientX, y: e.clientY };
  const move = (ev: MouseEvent) => {
    if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) <= DRAG_THRESHOLD) return;
    end();
    refuse();
  };
  const end = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', end);
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', end);
}

/** The node selected alone, if one is */
function onlySelected(store: ReturnType<typeof useSheetStore.getState>): BmUiNode | undefined {
  const only = store.selected.length === 1 ? store.selected[0] : null;
  return only ? store.nodes.find(n => n.id === only) : undefined;
}

/**
 * A popover or a menu is open (a node's status, its menu, Repeat…, a chip's choices): it takes
 * Enter and Escape for itself
 */
function popupOpen(): boolean {
  // A closed select keeps its list mounted, hidden: only one shown counts
  return [
    ...document.querySelectorAll(
      '[role="menu"], [role="dialog"], [role="listbox"], [data-bm-popover-keep]'
    ),
  ].some(e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden');
}

/** Ctrl+G: the selection into one chain (the node menu's *Collapse selection into a chain*) */
function collapseByKey(target: EventTarget | null): boolean {
  const store = useSheetStore.getState();
  if (isTyping(target) || store.selected.length === 0 || popupOpen()) return false;
  collapse(store.selected);
  return true;
}

/**
 * The selection's keys: Alt+B toggles bypass on the selected nodes, Alt+R turns the
 * selected reroutes a quarter, Ctrl+G collapses the selection into a chain, Escape clears the
 * selection. Only while the sheet is
 * shown (mounted), and never while typing in a field. In VS Code, Ctrl+G is the extension's
 * keybinding (Go to Line elsewhere): its command comes as the page's command, not as this key
 */
function useSelectionKeys() {
  useEffect(
    () =>
      onPageCommand(command => {
        if (command === 'collapse') collapseByKey(document.activeElement);
      }),
    []
  );
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTyping(e.target)) return;
      const store = useSheetStore.getState();
      if (isBypassKey(e)) {
        e.preventDefault();
        if (store.selected.length > 0) toggleBypassOf(store.selected);
      } else if (isCollapseKey(e)) {
        if (!isVSCode && collapseByKey(e.target)) e.preventDefault();
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyR') {
        // Alt+R: the quarter turn (the menu's *Turn a quarter*); Alt is what the webview leaves
        const dots = store.selected.filter(
          id => store.nodes.find(n => n.id === id)?.kind === 'reroute'
        );
        if (dots.length > 0) {
          e.preventDefault();
          store.rotateReroutes(dots);
        }
      } else if (e.key === 'Escape' && popupOpen()) {
        // An open popover or menu takes Escape itself
      } else if (e.key === 'Escape' && store.selected.length > 0) {
        store.clearSelection();
      } else if (e.key === 'Escape' && isOpen() && !inField(e.target)) {
        // Inside a chain's definition: up one level, a button focused or not. A field left by
        // Escape keeps the focus, so the next Escape there is the field's, never the level's
        e.preventDefault();
        up();
      } else if (
        e.key === 'Enter' &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        !popupOpen() &&
        !onControl(e.target)
      ) {
        // A selected chain instance opens
        const node = onlySelected(store);
        if (node?.kind === 'chain') {
          e.preventDefault();
          openInstance(node.id);
        }
      } else if (e.key === 'F2' && !popupOpen() && !inField(e.target)) {
        // A selected Chain input's or output's name, or an instance's chain's, renamed in place
        const node = onlySelected(store);
        if (
          node?.kind === 'chainInput' ||
          node?.kind === 'chainOutput' ||
          node?.kind === 'chain' ||
          node?.kind === 'monitor.save'
        ) {
          e.preventDefault();
          requestRename(node.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

/**
 * In VS Code, a press on the sheet gives the page the focus when it hasn't it: the canvas's own
 * presses cancel the browser's focus move (no text selection while dragging), and the host's keys
 * for the page (Ctrl+G) go to the editor that has the focus. For the same reason a press on the
 * canvas lets go of a focus held in a side panel (the monitor sidebar's tabs): the keys pressed
 * next are the sheet's, and Delete acts on the sheet, not on the focused tab
 */
function takeFocus(target: EventTarget) {
  if (isVSCode && !document.hasFocus()) window.focus();
  const held = document.activeElement;
  if (
    held instanceof HTMLElement &&
    held.closest('[data-side-panel]') &&
    target instanceof Element &&
    target.closest('[data-node-canvas-container]')
  )
    held.blur();
}

/**
 * The selection, from every mouse down on the sheet, seen before the canvas takes it
 * (a header's drag stops the event): a click on a node selects it, Shift or Ctrl (Cmd) adds it or
 * takes it away; a right-click keeps a selection the node is in, so its menu acts on the
 * selection; a click on the empty canvas clears. A pan with Space changes nothing
 */
function selectOnMouseDown(e: React.MouseEvent<HTMLElement>) {
  const target = e.target;
  // From a portal (a node's menu or popover), or off the canvas (the view bar): not a click here
  if (!(target instanceof Element) || !e.currentTarget.contains(target)) return;
  if (!target.closest('[data-node-canvas-container]')) return;
  const store = useSheetStore.getState();
  if (store.spacePressed) return;
  const nodeId = target.closest('[data-node-canvas-node]')?.getAttribute('data-node-canvas-node');
  if (!nodeId) {
    if (e.button === 0) store.clearSelection();
    return;
  }
  if (e.button === 2) {
    if (!store.selected.includes(nodeId)) store.select(nodeId, false);
  } else if (e.button === 0) {
    // In a field, Shift extends the text's selection: the node stays in the selection it's in
    if (isTyping(target) && store.selected.includes(nodeId)) return;
    store.select(nodeId, e.shiftKey || e.ctrlKey || e.metaKey);
  }
}

/**
 * Whether a right-click is on the empty canvas: its ground, the world layer, or the wires' layer
 * between wires; never a node, a wire, its chip or a port, nor the view bar, the minimap or a
 * notice over the canvas
 */
function onEmptyCanvas(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const container = target.closest('[data-node-canvas-container]');
  if (!container) return false;
  return (
    target === container ||
    target.matches('[data-node-canvas-edges]') ||
    target.matches('[data-node-canvas-world]')
  );
}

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
  const embedAddedSetting = useEmbedAddedSetting();
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const [dropping, setDropping] = useState(false);
  // A file dragged over an Input: the node, where it is on the sheet, and how many files come
  const [dropOn, setDropOn] = useState<{
    id: string;
    left: number;
    top: number;
    width: number;
    height: number;
    files: number;
  } | null>(null);
  const [cellRefusal, setCellRefusal] = useState<{
    text: string;
    left: number;
    top: number;
    below: boolean;
  }>();
  useEffect(() => {
    if (!cellRefusal) return;
    const timeout = window.setTimeout(() => setCellRefusal(undefined), 3500);
    return () => window.clearTimeout(timeout);
  }, [cellRefusal]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // The canvas's centre stays on the same world point, at the same zoom, when its width changes
  // (the monitor sidebar opened, closed or resized, the window made wider or narrower)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (width > 0 && w > 0 && w !== width) {
        const v = engine.getViewport();
        engine.setViewport({ x: v.x + (w - width) / 2, y: v.y, zoom: v.zoom });
      }
      width = w;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [engine]);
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
  // A built-in chain's definition shown: read-only
  const readOnly = useOpenChain(s => {
    const level = s.levels[s.levels.length - 1];
    return !!level && isBuiltInChainId(level.chain.id);
  });
  const insertConverters = useBmSettings(s => s.sheet.insertConverters);

  const zIndexes = useMemo(() => new Map(zStack.map((id, i) => [id, i])), [zStack]);
  const handleConnectionDrop = useCallback(
    (drop: ConnectionDrop) => {
      setCellRefusal(undefined);
      const handled = dropOnTree(drop, t, (text, anchor) => {
        const bounds = engine.getContainerRect();
        if (!bounds) return;
        const rect = anchor.getBoundingClientRect();
        const x = drop.releaseAt?.x ?? (rect.left + rect.right) / 2;
        const y = drop.releaseAt?.y ?? rect.top;
        const inset = Math.min(155, bounds.width / 2);
        setCellRefusal({
          text,
          left: Math.max(inset, Math.min(bounds.width - inset, x - bounds.left)),
          top: Math.max(12, Math.min(bounds.height - 12, y - bounds.top)),
          below: y - bounds.top < 82,
        });
      });
      if (!handled) dropConnection(engine, drop);
    },
    [engine, t]
  );
  // The port a dragged wire hovers and can't go into is drawn as refused (its hint: DropHint);
  // one Parse JSON would be put before isn't refused
  const refusedPorts = useMemo(() => {
    if (!connectionState || hoveredPortKey === null) return NO_INVALID;
    const sheet = { nodes, edges };
    const reverse = connectionState.type === 'receiver';
    const target = portByKey(sheet, hoveredPortKey, reverse ? 'out' : 'in');
    const origin = { node: connectionState.nodeId, port: connectionState.pointId };
    const refusal =
      target && dropRefusal(sheet, reverse ? target : origin, reverse ? origin : target);
    return refusal && refusal.kind !== 'parseJson' && refusal.kind !== 'toNumber'
      ? new Set([hoveredPortKey])
      : NO_INVALID;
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

  useEffect(
    () =>
      onHistoryRestore(ids => {
        if (!ids.length) return;
        requestAnimationFrame(() => engine.revealNodes(ids));
      }),
    [engine]
  );

  const handleDelete = useCallback((e: React.MouseEvent, nodeId: string) => {
    e.stopPropagation();
    useSheetStore.getState().removeNode(nodeId);
  }, []);
  const refusedConnection = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    if (shownReadOnly()) refuse();
  }, []);
  const handleClick = useCallback((_e: React.MouseEvent, nodeId: string) => {
    useSheetStore.getState().bringToFront(nodeId);
  }, []);
  useSelectionKeys();

  // --- drop-to-add: a wire let go on empty canvas opens the popover there ---
  const pickerEntries = useEntries();
  const [dropAdd, setDropAdd] = useState<{
    drop: DropOnEmpty;
    drag: DropDrag;
    carrying: string;
  } | null>(null);
  const handleDropOnEmpty = useCallback(
    (drop: DropOnEmpty) => {
      const st = useSheetStore.getState();
      const sheet = { nodes: st.nodes, edges: st.edges };
      if (drop.port.type === 'transmitter') {
        const carried = outputTypeOf(sheet, { node: drop.port.node, port: drop.port.port });
        setDropAdd({
          drop,
          drag: { direction: 'output', carried },
          carrying: t('tools.bitsmixer.sheet.dropAdd.carrying', { type: hoverType(carried) }),
        });
      } else {
        // An empty input asks the picker for nodes that can supply its value.
        const node = st.nodes.find(n => n.id === drop.port.node);
        const port = node && portOf(node, drop.port.port);
        if (!port) return;
        setDropAdd({
          drop,
          drag: { direction: 'input', port },
          carrying: t('tools.bitsmixer.sheet.dropAdd.wanted', { type: hoverType(port.type) }),
        });
      }
    },
    [t]
  );
  // The list: the Reroute pinned first, then what takes the wire — exact, per item, with a chip
  const dropChoices = useMemo(() => {
    if (!dropAdd) return [];
    const choices: DropCandidate[] = [
      {
        entry: {
          key: 'reroute',
          title: t('tools.bitsmixer.nodes.reroute.title'),
          aliases: ['junction', 'dot', 'bend', 'turn'],
          icon: (
            <>
              <Glyph port={kindSignature('in', 'any')} />
              <Glyph port={kindSignature('out', 'any')} />
            </>
          ),
          pinned: true,
        },
        node: { kind: 'reroute' },
        // In a reversed drag the dot's output is what lands on the port
        landing: dropAdd.drag.direction === 'input' ? JUNCTION_OUT : JUNCTION_IN,
      },
      ...dropCandidates(pickerEntries, dropAdd.drag, t),
    ];
    return choices;
  }, [dropAdd, pickerEntries, t]);
  const closeDropAdd = useCallback(() => setDropAdd(null), []);

  // --- Quick add from a right-click on the empty canvas: every entry, added where it was ---
  const [quickAdd, setQuickAdd] = useState<{
    client: { x: number; y: number };
    world: { x: number; y: number };
  } | null>(null);
  const quickChoices = useMemo(
    () => (quickAdd ? everyCandidate(pickerEntries) : []),
    [quickAdd, pickerEntries]
  );
  // --- An output's menu, from a right-click on its port, its twin socket or its result strip ---
  const [outputMenu, setOutputMenu] = useState<OutputMenuAt | null>(null);
  const closeOutputMenu = useCallback(() => setOutputMenu(null), []);
  const handleContextMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const output = outputAt(e.target);
      if (output) {
        e.preventDefault();
        setQuickAdd(null);
        setOutputMenu({ ...output, at: { x: e.clientX, y: e.clientY } });
        return;
      }
      if (!onEmptyCanvas(e.target)) return;
      e.preventDefault();
      // A built-in chain's definition: an add is refused, the bar's line flashing
      if (shownReadOnly()) {
        refuse();
        return;
      }
      setDropAdd(null);
      setQuickAdd({
        client: { x: e.clientX, y: e.clientY },
        world: engine.screenToWorld(e.clientX, e.clientY),
      });
    },
    [engine]
  );
  const closeQuickAdd = useCallback(() => setQuickAdd(null), []);
  const handleQuickPick = useCallback(
    (entry: DropEntry) => {
      if (!quickAdd) return;
      const cand = quickChoices.find(c => c.entry.key === entry.key);
      setQuickAdd(null);
      if (!cand) return;
      // Where the right-click was, as a picker entry dropped there is placed
      const size = estimatedSize(cand.node);
      useSheetStore.getState().addNode(cand.node, {
        x: Math.round(quickAdd.world.x - Math.min(40, size.width / 2)),
        y: Math.round(quickAdd.world.y - 12),
      });
    },
    [quickAdd, quickChoices]
  );
  const handleDropPick = useCallback(
    (entry: DropEntry) => {
      if (!dropAdd) return;
      const cand = dropChoices.find(c => c.entry.key === entry.key);
      setDropAdd(null);
      if (cand) applyDropAdd(engine, dropAdd.drop, dropAdd.drag, cand);
    },
    [dropAdd, dropChoices, engine]
  );
  // A double-click or an Alt-click on a line makes a reroute in it, where the pointer was
  const handleEdgeMake = useCallback((edge: Edge, world: { x: number; y: number }) => {
    useSheetStore.getState().splitEdge(portKey(edge.to), world);
  }, []);

  // A wire whose ends' types differ shows its converter's chip: Decode text for bytes
  // into a text port, Encode text (UTF-8 by default) for text into a bytes port; a list of either
  // per item too (the wire's type is the sheet's)
  const edgeLabel = useCallback(
    (edge: Edge) => (converterOf({ nodes, edges }, edge) ? <WireChip edge={edge} /> : null),
    [nodes, edges]
  );

  const renderNode = (node: BmUiNode, handlers: NodeCanvasHandlers) => {
    const key = `${loads}:${node.id}`;
    const ownPort = (port: string | null) => (port?.startsWith(node.id + '::') ? port : null);
    const hovered = ownPort(hoveredPortKey);
    const common = {
      spacePressed,
      hoveredPointId: hovered,
      activePortKey: ownPort(activePortKey),
      dotRadius: DOT_RADIUS,
      zIndex: zIndexes.get(node.id) ?? 0,
      onDragStart: readOnly ? refuseDrag : handlers.onDragStart,
      onConnectionMouseDown: readOnly ? refusedConnection : handlers.onConnectionMouseDown,
      onDelete: handleDelete,
      onClick: handleClick,
      invalidPorts: hovered ? refusedPorts : NO_INVALID,
      nodeId: node.id,
    };
    switch (node.kind) {
      case 'op':
        return <OpNode key={key} {...common} node={node} />;
      case 'file':
        return <FileNode key={key} {...common} node={node} />;
      case 'input':
        return <InputNode key={key} {...common} node={node} />;
      case 'input.number':
        return <NumberInputNode key={key} {...common} node={node} />;
      case 'input.list':
        return <ListInputNode key={key} {...common} node={node} />;
      case 'reroute':
        return <RerouteNodeView key={key} {...common} node={node} />;
      case 'chain':
        return <ChainNode key={key} {...common} node={node} />;
      case 'chainInput':
      case 'chainOutput':
        return <ChainPortNode key={key} {...common} node={node} />;
      case 'opaque':
        return <OpaqueFrame key={key} {...common} node={node} />;
      case 'monitor.hex':
        return <HexMonitorNode key={key} {...common} node={node} />;
      case 'monitor.text':
        return <TextMonitorNode key={key} {...common} node={node} />;
      case 'monitor.tree':
        return <TreeMonitorNode key={key} {...common} node={node} />;
      case 'monitor.check':
        return <CheckMonitorNode key={key} {...common} node={node} />;
      case 'monitor.diff':
        return <DiffMonitorNode key={key} {...common} node={node} />;
      case 'monitor.report':
        return <ReportMonitorNode key={key} {...common} node={node} />;
      case 'tree':
        return <TreeNode key={key} {...common} node={node} />;
      case 'monitor.entropy':
        return <EntropyMonitorNode key={key} {...common} node={node} />;
      case 'monitor.image':
        return <ImageMonitorNode key={key} {...common} node={node} />;
      case 'monitor.save':
        return <SaveNode key={key} {...common} node={node} />;
    }
  };

  // The Input node a drag is over, and its element
  const inputUnder = (e: React.DragEvent): { id: string; el: Element } | null => {
    const el = (e.target as Element | null)?.closest?.('[data-node-canvas-node]');
    const id = el?.getAttribute('data-node-canvas-node');
    if (!el || !id) return null;
    const n = useSheetStore.getState().nodes.find(x => x.id === id);
    return n?.kind === 'input' ? { id, el } : null;
  };
  const onDragOver = (e: React.DragEvent) => {
    if (!DROP_FILES || !draggingFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dropping) setDropping(true);
    const under = inputUnder(e);
    if (!under) {
      if (dropOn) setDropOn(null);
      return;
    }
    const r = under.el.getBoundingClientRect();
    // The frame is drawn in the canvas, under the view bar: placed from the canvas's corner
    const root = (containerRef.current ?? e.currentTarget).getBoundingClientRect();
    const next = {
      id: under.id,
      left: Math.round(r.left - root.left),
      top: Math.round(r.top - root.top),
      width: Math.round(r.width),
      height: Math.round(r.height),
      files: dragFileCount(e.dataTransfer.items),
    };
    if (!dropOn || (Object.keys(next) as (keyof typeof next)[]).some(k => next[k] !== dropOn[k]))
      setDropOn(next);
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDropping(false);
    setDropOn(null);
  };
  // A file dropped on an Input loads into it, as its Load file… does; elsewhere it makes a File
  // node (file-drop.ts)
  const onDrop = (e: React.DragEvent) => {
    setDropping(false);
    setDropOn(null);
    if (!DROP_FILES || !draggingFiles(e)) return;
    e.preventDefault();
    // A folder is left out, here and on an Input alike; the snackbar says so
    const handles = new Map<File, Promise<FileSystemHandle | null>>();
    const max = useBmSettings.getState().embedAddedMaxBytes;
    const { files, folders } = droppedFiles(e.dataTransfer, (file, item) => {
      // The drop grants a handle only during this event. Keep it so Reload can reopen the link.
      if ((max === 0 || file.size > max) && item.getAsFileSystemHandle) {
        handles.set(
          file,
          item.getAsFileSystemHandle().catch(() => null)
        );
      }
    });
    if (folders) showSnack(t('tools.bitsmixer.sheet.dropFolders', { count: folders }));
    if (!files.length) return;
    const under = inputUnder(e);
    const plan = planDrop(
      files,
      engine.screenToWorld(e.clientX, e.clientY),
      under ? engine.getNodeRect(under.id) : null
    );
    if (plan.load && under) {
      const picked = { source: plan.load, name: plan.load.name };
      const load = inputDrops.get(under.id);
      if (load) load(picked);
      else void openFileInto(under.id, picked);
    }
    for (const { file, at } of plan.fileNodes) {
      const id = useSheetStore.getState().addNode({ kind: 'file' }, at);
      const handle = handles.get(file);
      if (handle) {
        void handle.then(h =>
          openFileInto(id, {
            source: file,
            name: file.name,
            handle: h?.kind === 'file' ? (h as FileSystemFileHandle) : null,
          })
        );
      } else {
        void openFileInto(id, { source: file, name: file.name });
      }
    }
  };

  return (
    <div
      className={styles.root}
      data-bitsmixer-sheet
      onMouseDownCapture={e => {
        takeFocus(e.target);
        selectOnMouseDown(e);
      }}
      onContextMenu={handleContextMenu}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* The view controls, as Words' calculator toolbar has them (no Export: no sheet export yet),
          between the panels' toggles: the operations panel's and its search first, the monitor
          sidebar's last */}
      <div className={styles.viewBar} data-bm-view-bar>
        <ViewControls
          collapsible
          start={<PickerToggles />}
          end={<SidebarToggle />}
          dragLock={dragLock}
          onDragLockChange={on => useBmSettings.getState().setSheetSetting('dragLock', on)}
          toggles={[
            {
              value: 'insert-converters',
              label: t('tools.bitsmixer.sheet.insertConverters'),
              hint: t('tools.bitsmixer.sheet.insertConvertersHint'),
              on: insertConverters,
              onChange: on => useBmSettings.getState().setSheetSetting('insertConverters', on),
            },
          ]}
          actions={[embedAddedSetting]}
          trail={
            <>
              <ZoomChip zoom={settledZoom} />
              {/* The ports' legend: the canvas's help */}
              <PortLegend />
            </>
          }
        />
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
        onDropOnEmpty={handleDropOnEmpty}
        onEdgeMake={handleEdgeMake}
      >
        <NodeCanvasMinimap containerRef={containerRef} nodes={MINIMAP_NODES} />
        <EngineNotice />
        <SourceNotice />
        <ReopenNotice />
        <HostNotice />
        <BypassNotice />
        <SaveNotice />
        <EmptyHint dropFiles={DROP_FILES} />
        <DropHint />
        {cellRefusal && (
          <div
            className={cc([styles.dropHint, cellRefusal.below && styles.dropHintBelow])}
            role="status"
            style={{ left: cellRefusal.left, top: cellRefusal.top }}
          >
            {cellRefusal.text}
          </div>
        )}
        {dropping && !dropOn && (
          <div className={styles.dropping}>{t('tools.bitsmixer.sheet.dropHere')}</div>
        )}
        {dropOn && (
          // The sheet's drop frame, drawn around the Input that takes the file
          <div
            className={cc([styles.dropping, styles.droppingOn])}
            style={{
              left: dropOn.left - 4,
              top: dropOn.top - 4,
              width: dropOn.width + 8,
              height: dropOn.height + 8,
            }}
            data-bm-drop-input={dropOn.id}
          >
            <span className={styles.droppingOnWords}>
              {t(
                dropOn.files > 1
                  ? 'tools.bitsmixer.sheet.dropOnInputMany'
                  : 'tools.bitsmixer.sheet.dropOnInput'
              )}
            </span>
          </div>
        )}
      </NodeCanvas>
      {outputMenu && <OutputMenu menu={outputMenu} engine={engine} onClose={closeOutputMenu} />}
      {quickAdd && (
        <DropAddPopover
          entries={quickChoices.map(c => c.entry)}
          at={quickAdd.client}
          onPick={handleQuickPick}
          onCancel={closeQuickAdd}
        />
      )}
      {dropAdd && (
        <DropAddPopover
          carrying={dropAdd.carrying}
          entries={dropChoices.map(c => c.entry)}
          at={dropAdd.drop.client}
          onPick={handleDropPick}
          onCancel={closeDropAdd}
        />
      )}
    </div>
  );
}
