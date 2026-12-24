/**
 * The calculator's UI state: which calculator sheet the view shows (`sheetId`), the connection
 * being dragged, the hovered port, Space, node z-order, the selection and the menus. None of it is
 * persisted.
 *
 * The sheet itself (nodes, edges, viewport) is in the document store; the views read it by
 * `sheetId`. The document actions here are shortcuts for the shown sheet: each forwards to the
 * document store's action (Number Link writes go to the linked number sheet).
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md.
 */
import { create } from 'zustand';
import { writeTextClipboard, type ClipboardStatus } from '@ui/clipboard';
import {
  LedColor,
  OperationFlag,
  Resolution,
  StoredFloatFormat,
  StoredFloatRounding,
} from '@shared/format/words';
import { CalculatorNode, CalculatorNodeId } from '@shared/tools/words/domain/nodes';
import type { Point } from '@shared/domain/geometry';
import { withFrame, withFrameChanged, withFramesMoved, withoutFrame } from '@shared/domain/frames';
import { NO_FRAMES, type SheetFrame } from '@shared/format/common/frames';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { getNumberNodeIntValue } from '../features/calculator/helpers/node-value-helpers';
import type { JunctionDirections } from '@shared/format/common/junction';
import type { EdgeSockets, PortRef } from '@shared/domain/edges';
import { junctionCornerAt } from '@shared/domain/junction-edges';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { ConnectionState } from '@features/node-canvas/canvas/connection-state';
import {
  broughtToFront,
  createSelectionEvent,
  selectionLeft,
  selectionWith,
} from '@features/node-canvas/canvas/selection';
import type { FrameActions } from '@features/node-canvas/frames/frame-store';
import type { NodeMove } from '@features/node-canvas/canvas/use-node-drag';
import {
  isReferencedNumberNode,
  isValueNumberNode,
} from '@shared/tools/words/node-types/number/model';
import { rerouteModel } from '@shared/tools/words/node-types/reroute/model';
import { Selection } from '@shared/tools/words/node-types/selector-integer-words/ports';
import type { BitRangeBits } from '@shared/tools/words/node-types/selector-bit-range/ranges';
import type { ComposerWords } from '@shared/tools/words/node-types/composer-integer-words/words';
import type { NumberNodeEntryState } from '@shared/tools/words/node-types/number/entry';
import { selectCalculatorSheet, selectNumberSheet, useDocumentStore } from './document-store';
import { useViewStateStore } from './view-state-store';
import type { NewWire } from '@shared/tools/words/edit/calculator-sheet';
import { mergeLowBits } from '@shared/tools/words/edit/number-sheet';

interface MoreMenuContext {
  /** The node's More button */
  anchorEl: HTMLElement | null;
  /** Where the menu shows: at the button, or at the pointer */
  place: ReturnType<typeof virtualAnchor> | HTMLElement | null;
  node: CalculatorNode | null;
}

interface CalculatorState {
  /** The calculator sheet the view shows ('' for none) */
  sheetId: SheetId;

  // Interaction state
  connectionState: ConnectionState | null;
  hoveredPointId: string | null;
  spacePressed: boolean;
  nodeZIndexStack: CalculatorNodeId[]; // Stack order for z-index (last = top)
  /** The selected nodes; not the document's: never saved, never an edit */
  selected: CalculatorNodeId[];
  /** The selected frame: never with a node selected */
  selectedFrame: string | null;
  moreMenu: MoreMenuContext;
}

interface CalculatorStore extends CalculatorState, FrameActions {
  reset(): void;
  /** Show a calculator sheet; z-order starts in node order, with nothing selected */
  setSheet: (sheetId: SheetId) => void;

  // Document actions for the shown sheet (see the module comment)
  /** Persist a settled viewport; `sheetId` for a late commit to a sheet no longer shown */
  setViewport: (zoom: number, pan: Point, sheetId?: SheetId) => void;
  addNode: (node: CalculatorNode) => void;
  /** Add a node and its wire to a node of the sheet, in one change */
  addWiredNode: (node: CalculatorNode, wire: NewWire) => void;
  /** Run the wire into `to` through a new Reroute whose middle is at `at`, and select it */
  splitEdge: (to: PortRef, at: Point) => void;
  /** Turn a Reroute's sockets to these directions */
  setRerouteDirections: (nodeId: CalculatorNodeId, directions: Partial<JunctionDirections>) => void;
  /** Turn Reroutes a quarter, clockwise, in one change */
  turnReroutes: (ids: readonly CalculatorNodeId[]) => void;
  updateNodePosition: (nodeId: CalculatorNodeId, x: number, y: number) => void;
  /** Move several nodes, in one change */
  moveNodes: (moves: readonly NodeMove[]) => void;
  removeNode: (nodeId: CalculatorNodeId) => void;
  /** Remove several nodes with their wires, in one change */
  removeNodes: (ids: readonly CalculatorNodeId[]) => void;
  /**
   * Connect a transmitter to a receiver, on the sockets given (the side ones by default),
   * replacing the receiver's existing edge
   */
  connectNodes: (
    fromNodeId: string,
    fromPointId: string,
    toNodeId: string,
    toPointId: string,
    sockets?: EdgeSockets
  ) => void;
  /** Remove every edge of a port, on either end */
  disconnectPoint: (nodeId: string, pointId: string) => void;
  /** Remove the edge of a receiver (dragged off it) */
  disconnectTransmitterConnection: (
    transmitterNodeId: string,
    transmitterPointId: string,
    receiverNodeId: string,
    receiverPointId: string
  ) => void;
  /** Select an Integer Words word, or deselect it and remove its edges */
  toggleIntegerWordsSelection: (nodeId: CalculatorNodeId, selection: Selection) => void;
  /** Add a range to a Bit Range selector, after its last range */
  addBitRange: (nodeId: CalculatorNodeId) => void;
  /** Set a Bit Range selector's range (clamped to the limits); its edges stay */
  updateBitRange: (nodeId: CalculatorNodeId, rangeId: string, edit: Partial<BitRangeBits>) => void;
  /** Remove a Bit Range selector's range and its edges */
  removeBitRange: (nodeId: CalculatorNodeId, rangeId: string) => void;
  /** Set an Integer Words Composer's word size and/or count; dropped inputs lose their edges */
  updateComposerWords: (nodeId: CalculatorNodeId, change: Partial<ComposerWords>) => void;
  updateNodeInputCount: (nodeId: CalculatorNodeId, inputCount: number) => void;
  /** Turn an operation's flag ports on or off */
  updateOperationFlags: (nodeId: CalculatorNodeId, flags: readonly OperationFlag[]) => void;
  /** Turn an operation's "Wrap at input width" switch; off drops its flags and their edges */
  updateOperationWrap: (nodeId: CalculatorNodeId, wrap: boolean) => void;
  /** Set an operation's shift / rotate / bit-test amount (the body's amount control) */
  updateOperationAmount: (nodeId: CalculatorNodeId, amount: number) => void;
  /** Set a width operation's target width (the body's target-width control) */
  updateOperationTargetBits: (nodeId: CalculatorNodeId, targetBits: Resolution) => void;
  /** Set a float operation's format; `null` is Auto (the body's format control) */
  updateOperationFormat: (nodeId: CalculatorNodeId, format: StoredFloatFormat | null) => void;
  /** Set a rounding float operation's mode (the body's rounding row) */
  updateOperationRounding: (nodeId: CalculatorNodeId, rounding: StoredFloatRounding) => void;
  /** Set `FCVT`'s target format (the body's "To" picker) */
  updateOperationTargetFormat: (nodeId: CalculatorNodeId, targetFormat: StoredFloatFormat) => void;
  /** Set `FTOI`'s "Unsigned result" */
  updateOperationUnsigned: (nodeId: CalculatorNodeId, unsigned: boolean) => void;
  updateMonitorNodeConverters: (nodeId: CalculatorNodeId, converters: string[]) => void;
  /** Set a Number node's formats (a Number's or a Number Link's own) */
  updateNumberNodeConverters: (nodeId: CalculatorNodeId, converters: string[]) => void;
  updateMonitorNodeSigned: (nodeId: CalculatorNodeId, signed: boolean) => void;
  /** Set an LED monitor's colour (the body's color picker) */
  updateLedMonitorColor: (nodeId: CalculatorNodeId, color: LedColor) => void;
  /** Turn a Switch on or off (the body's toggle) */
  updateSwitchNodeOn: (nodeId: CalculatorNodeId, on: boolean) => void;
  /**
   * Set a Number node's whole value: a Number's own (at `resolution`, or its current one), or the
   * linked sheet's (at the sheet's resolution)
   */
  setNumberNodeValue: (nodeId: CalculatorNodeId, int: bigint, resolution?: Resolution) => void;
  /**
   * Set a Number's own value, width and sign in one edit (`numberNodeEntry`'s result); a Number
   * Link is left as it is
   */
  setNumberNodeEntry: (nodeId: CalculatorNodeId, entry: NumberNodeEntryState) => void;
  /** Write only the low `width` bits of a Number node's value (its own, or the linked sheet's) */
  setNumberNodeLowBits: (nodeId: CalculatorNodeId, int: bigint, width: number) => void;
  /**
   * Mark a Number node's value signed or not at `bits`: a Number's signs become just that one, a
   * linked sheet's signs keep the others
   */
  setNumberNodeSign: (nodeId: CalculatorNodeId, bits: number, signed: boolean) => void;
  linkNumberNodeToBitsSheet: (nodeId: CalculatorNodeId, sheetId: SheetId) => void;
  /** A Number Link becomes a Number with the linked sheet's value (zero when it is missing) */
  unlinkNumberNode: (nodeId: CalculatorNodeId) => void;
  clipboardCopyNumberNode: (node: CalculatorNode) => Promise<ClipboardStatus | undefined>;

  // Interaction state
  setConnectionState: (state: ConnectionState | null) => void;
  setHoveredPointId: (id: string | null) => void;
  setSpacePressed: (pressed: boolean) => void;
  bringNodeToFront: (nodeId: CalculatorNodeId) => void;
  /** Several nodes, which keep their order among themselves */
  bringAllToFront: (ids: readonly CalculatorNodeId[]) => void;
  /** Select a node; `add`: Shift or Ctrl held, the node joins the selection or leaves it */
  select: (nodeId: CalculatorNodeId, add: boolean) => void;
  /** Select these; what follows the selection hears of it by `selectionSettled` */
  setSelected: (ids: CalculatorNodeId[]) => void;
  clearSelection: () => void;
  /** `at`: a right-click's place; without one the button opens the menu, and closes it */
  showMoreMenu: (anchorEl: HTMLElement, node: CalculatorNode, at?: Point) => void;
  hideMoreMenu: () => void;
}

const initialCalculatorState: () => CalculatorState = () => ({
  sheetId: '',
  connectionState: null,
  hoveredPointId: null,
  spacePressed: false,
  nodeZIndexStack: [],
  selected: [],
  selectedFrame: null,
  moreMenu: { anchorEl: null, place: null, node: null },
});

const selectionEvent = createSelectionEvent(() => useCalculatorStore.getState().selected);

/** The user's selections, for what follows them; the returned function stops it */
export const onNodeSelect = selectionEvent.onSelect;

/** The selection is made: a click's at once, a box's at its release */
export const selectionSettled = selectionEvent.settled;

const documentStore = () => useDocumentStore.getState();

/** A node of the shown sheet */
function findNode(sheetId: SheetId, nodeId: CalculatorNodeId): CalculatorNode | undefined {
  const nodes = selectCalculatorSheet(documentStore(), sheetId)?.nodes as
    | CalculatorNode[]
    | undefined;
  return nodes?.find(node => node.id === nodeId);
}

export const useCalculatorStore = create<CalculatorStore>((set, get) => {
  /** The shown sheet's Number node (own value or link), with its linked sheet */
  const numberNode = (nodeId: CalculatorNodeId) => {
    const node = findNode(get().sheetId, nodeId);
    const linked = isReferencedNumberNode(node)
      ? selectNumberSheet(documentStore(), node.refId)
      : null;
    return { node, linked };
  };

  return {
    ...initialCalculatorState(),

    reset() {
      set(initialCalculatorState());
    },

    setSheet(sheetId) {
      const sheet = selectCalculatorSheet(documentStore(), sheetId);
      set({
        sheetId,
        nodeZIndexStack: sheet?.nodes.map(node => node.id) ?? [],
        selected: [],
        selectedFrame: null,
      });
    },

    setViewport(zoom, pan, sheetId = get().sheetId) {
      documentStore().setViewport(sheetId, zoom, pan);
    },

    addNode(node) {
      // The z-order follows the document (see the subscription below): a new node goes on top
      documentStore().addNode(get().sheetId, node);
    },

    addWiredNode(node, wire) {
      documentStore().addWiredNode(get().sheetId, node, wire);
    },

    splitEdge(to, at) {
      const reroute = rerouteModel.create(junctionCornerAt(at));
      documentStore().splitEdge(get().sheetId, to, reroute);
      if (findNode(get().sheetId, reroute.id)) set({ selected: [reroute.id] });
    },

    setRerouteDirections(nodeId, directions) {
      documentStore().setRerouteDirections(get().sheetId, nodeId, directions);
    },

    turnReroutes(ids) {
      documentStore().turnReroutes(get().sheetId, ids);
    },

    updateNodePosition(nodeId, x, y) {
      get().moveNodes([{ id: nodeId, x, y }]);
    },

    moveNodes(moves) {
      documentStore().moveNodes(get().sheetId, moves);
    },

    addFrame(place, others) {
      const made = withFrame(getCalculatorFrames(), place, {}, others);
      if (!made) return null;
      documentStore().changeFrames(get().sheetId, () => made.frames);
      get().selectFrame(made.frame.id);
      return made.frame.id;
    },

    changeFrame(id, _action, change) {
      documentStore().changeFrames(get().sheetId, frames => withFrameChanged(frames, id, change));
    },

    moveFrames(places, moves) {
      documentStore().changeFrames(get().sheetId, frames => withFramesMoved(frames, places), moves);
    },

    removeFrame(id) {
      documentStore().changeFrames(get().sheetId, frames => withoutFrame(frames, id));
    },

    selectFrame(id) {
      if (id !== get().selectedFrame)
        set(id === null ? { selectedFrame: null } : { selected: [], selectedFrame: id });
    },

    removeNode(nodeId) {
      documentStore().removeNode(get().sheetId, nodeId);
    },

    removeNodes(ids) {
      documentStore().removeNodes(get().sheetId, ids);
    },

    connectNodes(fromNodeId, fromPointId, toNodeId, toPointId, sockets) {
      documentStore().connect(
        get().sheetId,
        { node: fromNodeId, port: fromPointId },
        { node: toNodeId, port: toPointId },
        sockets
      );
    },

    disconnectPoint(nodeId, pointId) {
      documentStore().disconnectPort(get().sheetId, { node: nodeId, port: pointId });
    },

    disconnectTransmitterConnection(
      _transmitterNodeId,
      _transmitterPointId,
      receiverNodeId,
      receiverPointId
    ) {
      // A receiver has one edge, so it identifies the edge
      documentStore().disconnectReceiver(get().sheetId, {
        node: receiverNodeId,
        port: receiverPointId,
      });
    },

    toggleIntegerWordsSelection(nodeId, selection) {
      documentStore().toggleSelection(get().sheetId, nodeId, selection);
    },

    addBitRange(nodeId) {
      documentStore().addBitRange(get().sheetId, nodeId);
    },

    updateBitRange(nodeId, rangeId, edit) {
      documentStore().setBitRange(get().sheetId, nodeId, rangeId, edit);
    },

    removeBitRange(nodeId, rangeId) {
      documentStore().removeBitRange(get().sheetId, nodeId, rangeId);
    },

    updateComposerWords(nodeId, change) {
      documentStore().setComposerWords(get().sheetId, nodeId, change);
    },

    updateNodeInputCount(nodeId, inputCount) {
      documentStore().setInputCount(get().sheetId, nodeId, inputCount);
    },

    updateOperationFlags(nodeId, flags) {
      documentStore().setOperationFlags(get().sheetId, nodeId, flags);
    },

    updateOperationWrap(nodeId, wrap) {
      documentStore().setOperationWrap(get().sheetId, nodeId, wrap);
    },

    updateOperationAmount(nodeId, amount) {
      documentStore().setOperationAmount(get().sheetId, nodeId, amount);
    },

    updateOperationTargetBits(nodeId, targetBits) {
      documentStore().setOperationTargetBits(get().sheetId, nodeId, targetBits);
    },

    updateOperationFormat(nodeId, format) {
      documentStore().setOperationFormat(get().sheetId, nodeId, format);
    },

    updateOperationRounding(nodeId, rounding) {
      documentStore().setOperationRounding(get().sheetId, nodeId, rounding);
    },

    updateOperationTargetFormat(nodeId, targetFormat) {
      documentStore().setOperationTargetFormat(get().sheetId, nodeId, targetFormat);
    },

    updateOperationUnsigned(nodeId, unsigned) {
      documentStore().setOperationUnsigned(get().sheetId, nodeId, unsigned);
    },

    updateMonitorNodeConverters(nodeId, converters) {
      documentStore().setMonitorFormats(get().sheetId, nodeId, converters);
    },

    updateNumberNodeConverters(nodeId, converters) {
      documentStore().setNumberNodeFormats(get().sheetId, nodeId, converters);
    },

    updateMonitorNodeSigned(nodeId, signed) {
      documentStore().setMonitorSigned(get().sheetId, nodeId, signed);
    },

    updateLedMonitorColor(nodeId, color) {
      documentStore().setLedMonitorColor(get().sheetId, nodeId, color);
    },

    updateSwitchNodeOn(nodeId, on) {
      documentStore().setSwitchNodeOn(get().sheetId, nodeId, on);
    },

    setNumberNodeValue(nodeId, int, resolution) {
      const { node, linked } = numberNode(nodeId);
      if (linked) {
        documentStore().setNumberValue(linked.id, int);
      } else if (isValueNumberNode(node)) {
        documentStore().setNumberNodeValue(get().sheetId, nodeId, {
          int,
          // A Number's stored width is always a width a file can hold (1-bit values exist, but
          // never as a Number's `intResolution`)
          intResolution: (resolution ?? node.intResolution) as Resolution,
        });
      }
    },

    setNumberNodeEntry(nodeId, { int, intResolution, signed }) {
      documentStore().setNumberNodeValue(get().sheetId, nodeId, {
        int,
        intResolution,
        signMap: { [`0:${intResolution}`]: signed },
      });
    },

    setNumberNodeLowBits(nodeId, int, width) {
      const { node, linked } = numberNode(nodeId);
      if (linked) {
        documentStore().setNumberLowBits(linked.id, int, width);
      } else if (isValueNumberNode(node)) {
        documentStore().setNumberNodeValue(get().sheetId, nodeId, {
          int: mergeLowBits(node.int, node.intResolution, int, width),
        });
      }
    },

    setNumberNodeSign(nodeId, bits, signed) {
      const { node, linked } = numberNode(nodeId);
      if (linked) {
        documentStore().setNumberSigns(linked.id, { ...linked.signMap, [`0:${bits}`]: signed });
      } else if (isValueNumberNode(node)) {
        documentStore().setNumberNodeValue(get().sheetId, nodeId, {
          signMap: { [`0:${bits}`]: signed },
        });
      }
    },

    linkNumberNodeToBitsSheet(nodeId, sheetId) {
      documentStore().linkNumberNode(get().sheetId, nodeId, sheetId);
    },

    unlinkNumberNode(nodeId) {
      const { node, linked } = numberNode(nodeId);
      if (!isReferencedNumberNode(node)) {
        console.warn('Target node is not a referenced number node');
        return;
      }
      // When the linked sheet is gone the node becomes a new Number
      const value = linked
        ? { int: linked.int, intResolution: linked.intResolution, signMap: linked.signMap }
        : { int: 0n, intResolution: 8 as const, signMap: {} };
      documentStore().unlinkNumberNode(get().sheetId, nodeId, value);
    },

    async clipboardCopyNumberNode(node) {
      if (node.type !== 'number') {
        return;
      }

      const linked = node.refId !== null ? selectNumberSheet(documentStore(), node.refId) : null;
      return writeTextClipboard(getNumberNodeIntValue(node, linked).toString());
    },

    // Interaction state
    setConnectionState(state) {
      set({ connectionState: state });
    },

    setHoveredPointId(id) {
      set({ hoveredPointId: id });
    },

    setSpacePressed(pressed) {
      set({ spacePressed: pressed });
    },

    bringNodeToFront(nodeId) {
      get().bringAllToFront([nodeId]);
    },

    bringAllToFront(ids) {
      const nodeZIndexStack = broughtToFront(get().nodeZIndexStack, ids);
      if (nodeZIndexStack !== get().nodeZIndexStack) set({ nodeZIndexStack });
    },

    select(nodeId, add) {
      const selected = selectionWith(get().selected, nodeId, add);
      if (selected !== get().selected) set({ selected });
      selectionSettled();
    },

    setSelected(selected) {
      set({ selected });
    },

    clearSelection() {
      if (get().selected.length > 0) set({ selected: [] });
      get().selectFrame(null);
    },

    showMoreMenu(anchorEl, node, at) {
      const shown = !at && get().moreMenu.anchorEl === anchorEl ? null : anchorEl;
      set({
        moreMenu: { anchorEl: shown, place: at && shown ? virtualAnchor(at) : shown, node },
      });
    },

    hideMoreMenu() {
      set({
        moreMenu: { anchorEl: null, place: null, node: null },
      });
    },
  };
});

// Follow the document: the store resets when its sheet is gone, and the z-order keeps the nodes
// that are still there in their order, with new nodes (added, or loaded) on top. The selection keeps
// those still there
useDocumentStore.subscribe(state => {
  const { sheetId, nodeZIndexStack, selected, selectedFrame } = useCalculatorStore.getState();
  if (!sheetId) return;

  const sheet = selectCalculatorSheet(state, sheetId);
  if (!sheet) {
    useCalculatorStore.getState().reset();
    return;
  }

  const ids = sheet.nodes.map(node => node.id);
  const present = new Set(ids);
  const kept = nodeZIndexStack.filter(id => present.has(id));
  const stacked = new Set(kept);
  const added = ids.filter(id => !stacked.has(id));
  if (added.length > 0 || kept.length !== nodeZIndexStack.length) {
    useCalculatorStore.setState({ nodeZIndexStack: [...kept, ...added] });
  }
  const left = selectionLeft(selected, id => present.has(id));
  if (left !== selected) useCalculatorStore.setState({ selected: left });
  if (selectedFrame !== null && !sheet.frames?.some(frame => frame.id === selectedFrame))
    useCalculatorStore.setState({ selectedFrame: null });
});

useCalculatorStore.subscribe((state, previous) => {
  if (state.selectedFrame !== null && state.selected.length && state.selected !== previous.selected)
    useCalculatorStore.setState({ selectedFrame: null });
});

// Another sheet on the screen: the calculator behind a bits sheet stays the store's, unselected
useViewStateStore.subscribe((state, previous) => {
  if (state.activeSheetId !== previous.activeSheetId)
    useCalculatorStore.getState().clearSelection();
});

/** The shown calculator sheet's nodes, now (for handlers; views subscribe through selectors) */
export function getCalculatorNodes(): CalculatorNode[] {
  const sheet = selectCalculatorSheet(documentStore(), useCalculatorStore.getState().sheetId);
  return (sheet?.nodes as CalculatorNode[] | undefined) ?? [];
}

/** The shown calculator sheet's frames, now */
export function getCalculatorFrames(): readonly SheetFrame[] {
  const { sheetId } = useCalculatorStore.getState();
  return selectCalculatorSheet(documentStore(), sheetId)?.frames ?? NO_FRAMES;
}

export function useCalculatorNodeMoreMenu() {
  const { anchorEl, place, node } = useCalculatorStore(state => state.moreMenu);
  const hideMoreMenu = useCalculatorStore(state => state.hideMoreMenu);
  return { anchorEl, place, node, hideMoreMenu };
}
