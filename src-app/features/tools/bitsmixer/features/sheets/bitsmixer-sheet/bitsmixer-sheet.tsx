/**
 * BitsMixer's sheet: the node canvas library's `NodeCanvas` (docs/en/architecture/node-canvas/
 * README.md) over the sheet store, with BitsMixer's three kinds. The canvas's core rule holds:
 * dragging, panning and zooming never re-render React (the engine writes positions to the DOM, and
 * the store hears of a gesture only once it ends).
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { isVSCode } from '@utils/system';
import { isTyping } from '@utils/typing-target';
import { themeCssColor } from '@shared/theme/theme';
import {
  ConnectionDrop,
  DOT_RADIUS,
  NodeCanvas,
  NodeCanvasHandlers,
} from '@features/node-canvas/canvas/node-canvas';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { Edge, edgeKeyOf, edgesByReceiver } from '@shared/domain/edges';
import type { ConnectionState } from '@features/node-canvas/canvas/connection-state';
import { useKeptCentre } from '@features/node-canvas/canvas/keep-centre';
import { useSheetFit } from '@features/node-canvas/canvas/sheet-fit';
import type { DropOnEmpty } from '@features/node-canvas/canvas/node-canvas';
import { JUNCTION_IN, JUNCTION_OUT } from '@shared/format/common/junction';
import { onEmptyCanvas, overCanvas } from '@features/node-canvas/canvas/empty-canvas';
import {
  onlySelected,
  pressesSeveral,
  selectOnPress,
  takeFocus,
  type CanvasSelection,
} from '@features/node-canvas/canvas/selection';
import type { NodeMove } from '@features/node-canvas/canvas/use-node-drag';
import {
  inField,
  popupOpen,
  useSelectionKeys,
  type SheetSelection,
} from '@features/node-canvas/canvas/selection-keys';
import { pasteData, pasteOnSheet } from '@features/node-canvas/canvas/paste-command';
import { useSheetClipboard } from '@features/node-canvas/canvas/sheet-clipboard';
import { frameSelection } from '@features/node-canvas/frames/canvas-frames';
import { DropAddPopover, type DropEntry } from '@features/node-canvas/picker/drop-add-popover';
import { PASTE_ENTRY, usePasteCommand } from '@features/node-canvas/ui/use-paste-command';
import { NodeCanvasMinimap } from '@features/node-canvas/minimap/node-canvas-minimap';
import { useShownCanvas } from '@features/node-canvas/export/shown-canvas';
import { ExportMenu } from '@features/node-canvas/ui/export-menu';
import { ViewBar } from '@features/node-canvas/ui/view-bar';
import { ViewControls, ZoomChip } from '@features/node-canvas/ui/view-controls';
import { PortLegend } from './port-legend';
import { saveShownSheet } from './export-sheet';
import { sheetFrames, shownCanvas } from './shown-sheet';
import type { MinimapNodes } from '@features/node-canvas/minimap/use-node-canvas-minimap';
import { onBeforeLoad, selectionSettled, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { OpNode } from '@/bitsmixer/features/nodes/op-node/op-node';
import { FileNode } from '@/bitsmixer/features/nodes/file-node';
import { NumberInputNode } from '@/bitsmixer/features/nodes/number-input-node';
import { RequestNode } from '@/bitsmixer/features/request/request-node';
import { addPicked } from '@/bitsmixer/features/variables/add-picked';
import { VariablesNode } from '@/bitsmixer/features/variables/variables-node';
import { SecretNode } from '@/bitsmixer/features/secrets/secret-node';
import { WordsValuePicker } from '@/bitsmixer/features/nodes/words-value-picker';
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
  useShownReadOnly,
} from '@/bitsmixer/stores/open-chain';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { requestRename } from '@/bitsmixer/stores/rename-request';
import { canRename } from '@shared/tools/bitsmixer/edit/node-name';
import { sheetFit } from '@/bitsmixer/stores/sheet-fit';
import { OpaqueFrame } from '@/bitsmixer/features/nodes/opaque-node';
import { HexMonitorNode } from '@/bitsmixer/features/nodes/hex-monitor-node';
import { TextMonitorNode } from '@/bitsmixer/features/nodes/text-monitor-node';
import { TreeMonitorNode } from '@/bitsmixer/features/nodes/tree-monitor-node/tree-monitor-node';
import { CheckMonitorNode } from '@/bitsmixer/features/check/check-monitor-node';
import { DiffMonitorNode } from '@/bitsmixer/features/diff/diff-monitor-node';
import { ReportMonitorNode } from '@/bitsmixer/features/report/report-monitor-node';
import { TreeNode } from '@/bitsmixer/features/tree-builder/tree-node';
import { EntropyMonitorNode } from '@/bitsmixer/features/entropy/entropy-monitor-node';
import { ImageMonitorNode } from '@/bitsmixer/features/image/image-monitor-node';
import { nodeAccent } from '@/bitsmixer/features/nodes/node-look';
import { dropRefusal } from '@/bitsmixer/stores/ports';
import { converterOf, portByKey, outputTypeOf, portOf } from '@shared/tools/bitsmixer/edit/wires';
import { hoverType, kindSignature } from '@/bitsmixer/features/nodes/port-hover';
import { RerouteNodeView } from '@/bitsmixer/features/nodes/reroute-node';
import { useEntries } from '@/bitsmixer/features/picker/use-entries';
import { Glyph } from '@/bitsmixer/features/picker/glyph';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { dropCandidates, everyCandidate, type DropCandidate, type DropDrag } from './drop-add';
import { applyDropAdd } from './apply-drop-add';
import { dropConnection } from './connection-drop';
import { onHistoryRestore } from '@/bitsmixer/stores/history';
import { OutputMenu, outputAt, type OutputMenuAt } from '@/bitsmixer/features/sidebar/output-menu';
import { onControl } from './sheet-keys';
import { dropOnTree } from '@/bitsmixer/features/tree-builder/tree-wire-drop';
import { DropHint } from './drop-hint';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import { sheetNodeSize } from '@/bitsmixer/stores/node-size';
import { KeptChip, WireChip } from './wire-chip';
import { EngineNotice } from './engine-notice';
import { SourceNotice } from './source-notice';
import { overReopenNotice, ReopenNotice } from './reopen-notice';
import { HostNotice } from './host-notice';
import { BypassNotice } from './bypass-notice';
import { SaveNotice } from './save-notice';
import { SelectionBar } from '@features/node-canvas/ui/selection-bar';
import { useDragGone } from '@ui/use-drag-gone';
import { selectionActions } from '@/bitsmixer/features/nodes/selection-actions';
import { toggleBypassOf } from '@/bitsmixer/features/nodes/bypass-toggle';
import { collapseNodes } from '@/bitsmixer/features/surface/make-chain';
import { onPageCommand } from '@/bitsmixer/stores/page-commands';
import { EmptyHint } from './empty-hint';
import { openFileInto } from '@/bitsmixer/engine/files';
import { sheetCopies } from './copied-nodes';
import { draggedCount, dropFiles, draggingFiles } from './drop-files';
import { pasteContent } from './paste-content';
import { pastedKind } from './pasted';
import { toDocument } from './to-document';
import { PickerToggles, SidebarControls } from '@/bitsmixer/features/surface/panel-toggles';
import styles from './bitsmixer-sheet.module.scss';

const NO_INVALID: ReadonlySet<string> = new Set();
const LINE = themeCssColor('tools.bitsmixer.nodes.line');
const BACKGROUND = themeCssColor('tools.bitsmixer.sheet.background');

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

/**
 * Another number once another sheet, or a chain, is shown. The first one loaded takes the place of
 * the empty one before it, and what is pasted there waits for it
 */
const sheetLoads = () => Math.max(useSheetStore.getState().loads, 1);

function handleNodesToFront(ids: readonly string[]) {
  useSheetStore.getState().bringAllToFront(ids);
}

function handleNodesMove(moves: readonly NodeMove[]) {
  useSheetStore.getState().moveNodes(moves);
}

const CANVAS_SELECTION: CanvasSelection = {
  color: themeCssColor('tools.bitsmixer.nodes.selected'),
  selected: () => useSheetStore.getState().selected,
  set: ids => useSheetStore.getState().setSelected(ids),
  settled: selectionSettled,
};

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
  nodeSize: sheetNodeSize,
  nodeColor: nodeAccent,
  frames: sheetFrames,
};

/** Ctrl+G: the selection into one chain (the node menu's *Collapse selection into a chain*) */
function collapseByKey(target: EventTarget | null): boolean {
  const store = useSheetStore.getState();
  if (isTyping(target) || store.selected.length === 0 || popupOpen()) return false;
  collapseNodes(store.selected);
  return true;
}

/** The sheet's selection, for the keys that every node canvas has */
function selection(): SheetSelection {
  const frame = frameSelection(sheetFrames, refuse);
  if (frame) return frame;
  const store = useSheetStore.getState();
  return {
    selected: store.selected,
    clear: () => store.clearSelection(),
    remove: ids => store.removeNodes(ids),
    // A node's name, a chain port's, or an instance's chain's
    rename() {
      const node = onlySelected(store.selected, store.nodes);
      if (!node || (node.kind !== 'chain' && !canRename(node))) return false;
      requestRename(node.id);
      return true;
    },
    turn() {
      const dots = store.selected.filter(
        id => store.nodes.find(n => n.id === id)?.kind === 'reroute'
      );
      if (dots.length > 0) store.rotateReroutes(dots);
      return dots.length > 0;
    },
  };
}

/**
 * Alt+B toggles bypass on the selected nodes, Ctrl+G collapses the selection into a chain. In VS
 * Code, Ctrl+G is the extension's keybinding (Go to Line elsewhere): its command comes as the page's
 * command, not as this key
 */
function selectionKey(e: KeyboardEvent): boolean {
  if (isShortcut(e, 'node.bypass')) {
    e.preventDefault();
    const { selected } = useSheetStore.getState();
    if (selected.length > 0) toggleBypassOf(selected);
    return true;
  }
  if (!isShortcut(e, 'chain.collapse')) return false;
  if (!isVSCode && collapseByKey(e.target)) e.preventDefault();
  return true;
}

/** With nothing for the selection to do, Escape leaves a chain's definition and Enter opens one */
function chainKey(e: KeyboardEvent): void {
  if (isShortcut(e, 'chain.leave') && isOpen() && !inField(e.target)) {
    // Up one level, a button focused or not. A field left by Escape keeps the focus, so the next
    // Escape there is the field's, never the level's
    e.preventDefault();
    up();
  } else if (isShortcut(e, 'chain.open') && !popupOpen() && !onControl(e.target)) {
    const { selected, nodes } = useSheetStore.getState();
    const node = onlySelected(selected, nodes);
    if (node?.kind === 'chain') {
      e.preventDefault();
      openInstance(node.id);
    }
  }
}

/** On its own, as the sheet isn't drawn again by a selection; a change of the sheet draws both */
function BmSelectionBar() {
  const selected = useSheetStore(s => s.selected);
  return (
    <SelectionBar
      count={selected.length}
      actions={() => selectionActions(selected)}
      onClear={() => useSheetStore.getState().clearSelection()}
    />
  );
}

export function BitsMixerSheet() {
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
  useKeptCentre(engine, containerRef);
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
  const pngScale = useBmSettings(s => s.sheet.exportPngScale);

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
  useSheetFit(engine, sheetFit);
  useShownCanvas(shownCanvas, engine);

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
  const handleClick = useCallback((e: React.MouseEvent, nodeId: string) => {
    const store = useSheetStore.getState();
    if (!pressesSeveral(e, nodeId, store.selected)) store.bringToFront(nodeId);
  }, []);
  useSelectionKeys(
    useMemo(
      () => ({
        canvas: containerRef,
        selection,
        selectAll: () =>
          sheetFrames.selectNodes(useSheetStore.getState().nodes.map(node => node.id)),
        covered: popupOpen,
        before: selectionKey,
        after: chainKey,
      }),
      []
    )
  );
  useEffect(
    () =>
      onPageCommand(command => {
        if (command === 'collapse') collapseByKey(document.activeElement);
      }),
    []
  );

  useSheetClipboard(
    containerRef,
    useCallback(
      (data, at) => {
        const bounds = engine.getContainerRect();
        const middle = bounds && {
          x: bounds.left + bounds.width / 2,
          y: bounds.top + bounds.height / 2,
        };
        const { x, y } = at ?? middle ?? { x: 0, y: 0 };
        return pasteContent(data, { point: engine.screenToWorld(x, y), isMiddle: !at });
      },
      [engine]
    ),
    sheetLoads,
    sheetCopies
  );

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
      const node = st.nodes.find(n => n.id === drop.port.node);
      const category = node?.kind === 'op' ? specOf(node.op)?.category : undefined;
      if (drop.port.type === 'transmitter') {
        const carried = outputTypeOf(sheet, { node: drop.port.node, port: drop.port.port });
        setDropAdd({
          drop,
          drag: { direction: 'output', carried, port: drop.port.port, category },
          carrying: t('ui.dropAdd.carrying', { type: hoverType(carried) }),
        });
      } else {
        // An empty input asks the picker for nodes that can supply its value.
        const port = node && portOf(node, drop.port.port);
        if (!port) return;
        setDropAdd({
          drop,
          drag: { direction: 'input', port, category },
          carrying: t('ui.dropAdd.wanted', { type: hoverType(port.type) }),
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
    /** With Paste, as the clipboard was then: a row that comes or goes would move the others */
    paste: boolean;
  } | null>(null);
  const quickChoices = useMemo(
    () => (quickAdd ? everyCandidate(pickerEntries) : []),
    [quickAdd, pickerEntries]
  );
  const { button: pasteButton, entry: pasteEntry } = usePasteCommand(useShownReadOnly());
  const canPaste = !pasteButton.disabled;
  const quickEntries = useMemo(
    () => [...(quickAdd?.paste ? [pasteEntry] : []), ...quickChoices.map(c => c.entry)],
    [quickAdd, pasteEntry, quickChoices]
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
        paste: canPaste,
      });
    },
    [engine, canPaste]
  );
  const closeQuickAdd = useCallback(() => setQuickAdd(null), []);
  const handleQuickPick = useCallback(
    (entry: DropEntry) => {
      if (!quickAdd) return;
      const cand = quickChoices.find(c => c.entry.key === entry.key);
      setQuickAdd(null);
      if (entry.key === PASTE_ENTRY) void pasteOnSheet(quickAdd.client);
      if (!cand) return;
      // Where the right-click was, as a picker entry dropped there is placed
      const size = estimatedSize(cand.node);
      const at = {
        x: Math.round(quickAdd.world.x - Math.min(40, size.width / 2)),
        y: Math.round(quickAdd.world.y - 12),
      };
      void toDocument(placed => addPicked(cand.node, placed(at)));
    },
    [quickAdd, quickChoices]
  );
  /** Ctrl+V in the list's search pastes as its row does; a text can be what is searched for */
  const handleQuickPaste = useCallback(
    (data: DataTransfer) => {
      if (!quickAdd || pastedKind(data)?.kind === 'text') return false;
      const taken = pasteData(data, quickAdd.client);
      void Promise.resolve(taken).then(
        done => done && setQuickAdd(open => (open === quickAdd ? null : open))
      );
      return taken !== false;
    },
    [quickAdd]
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
    const sheet = useSheetStore.getState();
    sheet.splitEdge(edgeKeyOf(sheet.edges, edge), world);
  }, []);

  // A wire whose ends' types differ shows its converter's chip: Decode text for bytes
  // into a text port, Encode text (UTF-8 by default) for text into a bytes port; a list of either
  // per item too (the wire's type is the sheet's)
  const edgeLabel = useCallback(
    (edge: BmEdge) => {
      if (converterOf({ nodes, edges }, edge)) return <WireChip edge={edge} />;
      return edge.converter?.raw ? <KeptChip raw={edge.converter.raw} /> : null;
    },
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
      onDragStart: handlers.onDragStart,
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
      case 'secret':
        return <SecretNode key={key} {...common} node={node} />;
      case 'variables':
        return <VariablesNode key={key} {...common} node={node} />;
      case 'request.http':
        return <RequestNode key={key} {...common} node={node} />;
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
  // Not what lies over the canvas: the view bar, the minimap, a notice, an open menu. The notice of
  // a document that didn't reopen lies over all of it: a drop there says why nothing is added
  const takesDrop = (e: React.DragEvent) =>
    draggingFiles(e) && (overCanvas(e.target) || overReopenNotice(e.target));
  const onDragOver = (e: React.DragEvent) => {
    if (!takesDrop(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!overCanvas(e.target)) return;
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
      files: draggedCount(e),
    };
    if (!dropOn || (Object.keys(next) as (keyof typeof next)[]).some(k => next[k] !== dropOn[k]))
      setDropOn(next);
  };
  const endDrag = () => {
    setDropping(false);
    setDropOn(null);
  };
  useDragGone(dropping, overCanvas, endDrag);
  const onDragLeave = (e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) endDrag();
  };
  // A file dropped on an Input loads into it, as its Load file… does; elsewhere it makes a File
  // node (file-drop.ts)
  const onDrop = (e: React.DragEvent) => {
    endDrag();
    if (!takesDrop(e)) return;
    e.preventDefault();
    const under = inputUnder(e);
    dropFiles(
      e.dataTransfer,
      engine.screenToWorld(e.clientX, e.clientY),
      under && {
        rect: engine.getNodeRect(under.id),
        load: picked => {
          const load = inputDrops.get(under.id);
          if (load) load(picked);
          else void openFileInto(under.id, picked);
        },
      }
    );
  };

  return (
    <div
      className={styles.root}
      data-bitsmixer-sheet
      onPointerDownCapture={e => {
        takeFocus(e.target);
        selectOnPress(e, useSheetStore.getState());
      }}
      onContextMenu={handleContextMenu}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* The view controls, as Words' calculator toolbar has them, between the panels' toggles: the
          operations panel's and its search first, the monitor sidebar's last */}
      <ViewBar data-bm-view-bar>
        <ViewControls
          start={<PickerToggles />}
          end={<SidebarControls />}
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
          trail={
            <>
              <ExportMenu
                disabled={nodes.length === 0}
                pngScale={pngScale}
                onPngScaleChange={scale =>
                  useBmSettings.getState().setSheetSetting('exportPngScale', scale)
                }
                onExport={(format, scale) => saveShownSheet(engine, format, scale)}
              />
              {/* The ports' legend: the canvas's help */}
              <PortLegend />
              {/* Last: its width follows the zoom's digits, and would move what came after it */}
              <ZoomChip />
            </>
          }
        />
      </ViewBar>
      <NodeCanvas
        nodes={nodes}
        edges={edges}
        renderNode={renderNode}
        frames={sheetFrames}
        copying={sheetCopies}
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
        sheetKey={loads}
        selection={CANVAS_SELECTION}
        onNodesToFront={handleNodesToFront}
        onNodesMove={handleNodesMove}
        // A built-in chain's definition: a click still selects, a drag flashes the bar's line
        onNodeDragRefused={readOnly ? refuse : undefined}
        onConnectionDrop={handleConnectionDrop}
        onDropOnEmpty={handleDropOnEmpty}
        onEdgeMake={handleEdgeMake}
      >
        <NodeCanvasMinimap containerRef={containerRef} nodes={MINIMAP_NODES} />
        <BmSelectionBar />
        <EngineNotice />
        <SourceNotice />
        <ReopenNotice />
        <HostNotice />
        <BypassNotice />
        <SaveNotice />
        <EmptyHint />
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
      <WordsValuePicker />
      {quickAdd && (
        <DropAddPopover
          entries={quickEntries}
          at={quickAdd.client}
          onPick={handleQuickPick}
          onPaste={handleQuickPaste}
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
