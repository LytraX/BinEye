import { opText } from '@shared/tools/bitsmixer/ops';
import { nameHistoryEdit } from './history-hint';
import { byUser } from './own-requests';
/**
 * BitsMixer's sheet and its canvas state: the sheet shown (the active one of the
 * document's sheets, the others are held in sheets-store.ts). One store for the
 * graph (nodes and edges, the viewport) and the canvas's interaction state (the dragged
 * connection, the hovered port, Space, z-order), as Words keeps them; the engine's view of the
 * nodes (status, results) is in `engine-store.ts`, so a status event re-renders only the nodes it
 * names.
 *
 * Every action is plain: what it changes in the graph reaches the engine through the glue
 * (`use-engine-sync.ts`), which diffs the graph after each change.
 */
import { create, type StateCreator } from 'zustand';
import type { LoadedSheet, Viewport } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { NO_FRAMES, type SheetFrame } from '@shared/format/common/frames';
import { ALL_CHANNELS, type ChannelSet } from '@shared/domain/channels';
import { movedTo } from '@shared/domain/geometry';
import { secretNamesIn } from '@shared/tools/bitsmixer/projection/secret';
import { withFrame, withFrameChanged, withFramesMoved, withoutFrame } from '@shared/domain/frames';
import {
  frameStaysSelected,
  type FrameActions,
  type FrameEdit,
} from '@features/node-canvas/frames/frame-store';
import { nanoid } from 'nanoid';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import {
  connect as connectEdge,
  edgeTo,
  disconnectReceiver,
  samePort,
  PortRef,
} from '@shared/domain/edges';
import type { ConnectionState } from '@features/node-canvas/canvas/connection-state';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { paramShown } from '@shared/tools/bitsmixer/op-spec';
import { withParam } from '@shared/tools/bitsmixer/edit/custom-alphabet';
import {
  checkRowAdded,
  checkRowRemoved,
  checkRowUpdated,
  connected,
  disconnected,
  firstWireTyped,
  inputFieldsSet,
  numberLinked,
  numberUnlinked,
  mapNode,
  nodeNamed,
  nodesRemoved,
  nodeHeightAutomatic,
  nodeResized,
  nodesBypassed,
  nodesRepeated,
  paramSet,
  reportEdited,
  tidiedConverters,
  tidyChecks,
} from '@shared/tools/bitsmixer/edit/sheet-edits';
import {
  newNodeOf,
  nextNodeId,
  withSecretName,
  type BoundaryMaker,
  type NewNode,
} from '@shared/tools/bitsmixer/edit/new-node';
import type { PlacedCopies } from '@shared/tools/bitsmixer/edit/copy-nodes';
import { promotedParams } from '@shared/tools/bitsmixer/chain-texts';
import { type CheckRow } from '@shared/tools/bitsmixer/projection/check';
import { treeOutline, treePorts, treeSockets } from '@shared/tools/bitsmixer/projection/tree-rows';
import { tidyTreeWires } from '@shared/tools/bitsmixer/projection/tree-wires';
import { editTreeRows, treeRemovedWires, type TreeEdit } from './tree-edits';
import {
  editedTemplate,
  renamedTemplateSlot,
  withTemplateRule,
} from '@shared/tools/bitsmixer/edit/template-edits';
import {
  TEMPLATE_OP,
  templateTextOf,
  type TemplateRule,
} from '@shared/tools/bitsmixer/projection/template';
import {
  changedRequest,
  requestRemovedWires,
  type RequestFields,
} from '@shared/tools/bitsmixer/projection/request';
import { slotSyntaxOf, type SlotSyntax } from '@shared/tools/bitsmixer/projection/text-slots';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { canConnect, insertingConverters } from './ports';
import { converterOf, outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import { typeGiven } from '@shared/tools/bitsmixer/projection/converters';
import { withConverterParam } from '@shared/tools/bitsmixer/edit/converters';
import { useSourceStore } from './source-store';
import {
  BmSheet,
  BmUiNode,
  BytesForm,
  formOfBase,
  type NumberParamBase,
  ENTROPY_BLOCK_MAX,
  ENTROPY_BLOCK_MIN,
  type EntropyMode,
  type DiffMode,
  PIXEL_ZOOM_MAX,
  type ImageZoom,
  type ListInputNode,
  type SecretNode,
  type NumberInputNode,
  type RepeatMode,
  type ReportNode,
  type TreePin,
} from '@shared/tools/bitsmixer/projection/sheet';
import type { WordsLink } from '@shared/format/bitsmixer/schema';
import type { LinkedNumber } from '@shared/tools/bitsmixer/links/words-link';
import { normalizeAngle } from '@shared/format/common/junction';
import {
  DEFAULT_JUNCTION_DIRECTIONS,
  type JunctionDirections,
} from '@shared/format/common/junction';
import {
  createSelectionEvent,
  broughtToFront,
  selectionLeft,
  selectionWith,
} from '@features/node-canvas/canvas/selection';
import type { NodeMove } from '@features/node-canvas/canvas/use-node-drag';
import { junctionCornerAt, splitEdgeAt } from '@shared/domain/junction-edges';
import { edgeKeyOf, socketsOf, type EdgeSockets } from '@shared/domain/edges';
import type { RerouteNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { ChainDoc, ChainInputNodeDoc } from '@shared/format/bitsmixer/schema';

/** A Template slot's rules to change */
export type TemplateRulePatch = Partial<Omit<TemplateRule, 'name'>>;

// A drag replaces the array for observers of layout. The graph's consumers can skip that update.
const positionGroup = new WeakMap<BmUiNode[], symbol>();

export function movedPositionsOnly(nodes: BmUiNode[], previous: BmUiNode[]): boolean {
  const group = positionGroup.get(previous);
  return group !== undefined && positionGroup.get(nodes) === group;
}

function movedNodes(before: BmUiNode[], moves: readonly NodeMove[]): BmUiNode[] {
  const nodes = moves.reduce(
    (all, { id, ...to }) => mapNode(all, id, n => ({ ...n, ...movedTo(n, to) })),
    before
  );
  if (nodes !== before) {
    const group = positionGroup.get(before) ?? Symbol();
    positionGroup.set(before, group);
    positionGroup.set(nodes, group);
  }
  return nodes;
}

/**
 * A sheet shown again as it was left (sheets-store.ts): its order of nodes, back to front, and its
 * next node id, which a document's sheet doesn't keep
 */
export interface ShownSheet extends LoadedSheet {
  zStack?: string[];
  nextId?: number;
}

export interface SheetState extends BmSheet, FrameActions {
  viewport: Viewport;
  /** Node ids, back to front (a node dragged or clicked comes to the front) */
  zStack: string[];
  /**
   * The selected nodes: a click on a node selects it, Shift or Ctrl adds or takes it
   * away, a click on the empty canvas or Escape clears. Not the document's: never saved, never
   * an edit
   */
  selected: string[];
  frames: readonly SheetFrame[];
  /** The selected frame: never with a node selected, and not the document's */
  selectedFrame: string | null;
  connectionState: ConnectionState | null;
  hoveredPortKey: string | null;
  /** The dragged wire hovers the twin socket of `hoveredPortKey`'s port */
  hoveredTwin: boolean;
  spacePressed: boolean;
  /** The sheet hides the speed notes (Slower here, Single-threaded: 4.4) */
  hideSpeedNotes: boolean;
  nextId: number;
  /**
   * Counts the documents' sheets loaded (`load`): an editor holding a node's value (the Input
   * node's) takes it again from the sources after one, as its node and source ids may be reused
   */
  loads: number;

  addNode(node: NewNode, at: { x: number; y: number }): string;
  removeNode(id: string): void;
  /** Several nodes with their wires, in one change */
  removeNodes(ids: readonly string[]): void;
  /** Copies of nodes with their wires and frames, in one change */
  addPlaced(copies: PlacedCopies, how: 'paste' | 'duplicate'): void;
  moveNode(id: string, x: number, y: number): void;
  /** Several nodes to new places, in one change */
  moveNodes(moves: readonly NodeMove[]): void;
  /** One side alone leaves the other; a null height: automatic again, the width kept */
  resizeNode(id: string, width: number | undefined, height?: number | null): void;
  bringToFront(id: string): void;
  /** Several nodes, which keep their order among themselves */
  bringAllToFront(ids: readonly string[]): void;
  setParam(id: string, param: string, value: BmParam): void;
  fillParams(id: string, param: string, values: Record<string, BmParam>): void;
  /**
   * A Template's text (template-edits.ts): its slots' rules and wires follow, a renamed slot's
   * under its new name, a removed slot's taken away (counted on the node). False when the text is
   * refused or changes nothing
   */
  editTemplate(id: string, text: string): boolean;
  editReport(
    id: string,
    patch: Partial<Pick<ReportNode, 'text' | 'syntax' | 'mode' | 'images'>>,
    insert?: { name: string; from: PortRef }
  ): boolean;
  /**
   * A Template's syntax: its text read again, a slot whose name is still there keeping its rules
   * and wire, the others' wires taken away (counted on the node). `text`, the editor's kept text
   * the new syntax takes, goes with it: one change. False when it changes nothing
   */
  setTemplateSyntax(id: string, syntax: SlotSyntax, text?: string): boolean;
  /**
   * Fields of a Request, and its wires with them: a `{{name}}` that is no longer in its texts takes
   * its wire along (counted on the node, `requestRemovedWires`)
   */
  editRequest(id: string, change: Partial<RequestFields>): void;
  /** Every occurrence of a Template's slot renamed, its rules and wire kept */
  renameTemplateSlot(id: string, from: string, to: string): boolean;
  /** A Template slot's escaping, bytes rule or missing rule */
  setTemplateRule(id: string, slot: string, patch: TemplateRulePatch): void;
  /**
   * A wire's converter's parameter (converters.ts), by the wire's receiver: kept on the
   * wire while any differs from the converter's defaults
   */
  setConverterParam(to: PortRef, param: string, value: BmParam): void;
  /** The own fields of a Number, a List or a Secret */
  setInputFields(
    id: string,
    fields: Partial<Pick<NumberInputNode, 'text' | 'bits' | 'signed' | 'widthChosen'>> &
      Partial<Pick<ListInputNode, 'itemType' | 'mark' | 'group' | 'as'>> &
      Partial<Pick<SecretNode, 'form'>>
  ): void;
  /** Links a Number to a Words document's value, which it has from now on */
  linkNumber(id: string, value: LinkedNumber, link: WordsLink): void;
  unlinkNumber(id: string, value: LinkedNumber): void;
  setBytesForm(id: string, param: string, form: BytesForm): void;
  /** A Chain input's or Chain output's own fields: its name, type, default and test value */
  setBoundary(id: string, patch: BoundaryPatch): void;
  /** Several Chain inputs' or outputs' fields at once: one change of the sheet */
  setBoundaries(patches: Readonly<Record<string, BoundaryPatch>>): void;
  /** A text monitor's decoding (an encoding's id): what it shows, never the value */
  setMonitorEncoding(id: string, encoding: string): void;
  /** The Entropy view's Block size (clamped to 16 to 16 MiB) or mode */
  setEntropyView(id: string, change: { blockSize?: number; mode?: EntropyMode }): void;
  /** The Diff monitor's mode (Lines or Bytes) and its Lines options */
  setDiffView(
    id: string,
    change: {
      mode?: DiffMode;
      ignoreWhitespace?: boolean;
      ignoreCase?: boolean;
      compareLineEndings?: boolean;
    }
  ): void;
  /** The Image view's zoom: fit, or an integer scale from 1 to PIXEL_ZOOM_MAX */
  setImageZoom(id: string, zoom: ImageZoom): void;
  setImageChannels(id: string, channels: ChannelSet): void;
  /** A node's name, checked by its caller (node-name.ts); none removes it */
  setNodeName(id: string, name: string | undefined): void;
  /**
   * A Tree monitor's pins: add one (its id made here, `p1`, `p2`, ... never reused in
   * the node), change one (its path, name, type, first: its port id and wires stay), remove one
   * (its wires go with it)
   */
  addPin(tree: string, pin: Omit<TreePin, 'id'>): string;
  updatePin(tree: string, pin: string, patch: Partial<Omit<TreePin, 'id'>>): void;
  removePin(tree: string, pin: string): void;
  /**
   * A Check monitor's rows: add one (its id made here, `r1`, `r2`, ... never reused in
   * the node; null past 64 rows), change one, remove one, put one at another place, copy one under
   * itself. A row's letters are kept as inputs while it uses them
   */
  addCheckRow(check: string, row: Omit<CheckRow, 'id'>, at?: number): string | null;
  updateCheckRow(check: string, row: string, patch: Partial<Omit<CheckRow, 'id'>>): void;
  removeCheckRow(check: string, row: string): void;
  moveCheckRow(check: string, row: string, to: number): void;
  duplicateCheckRow(check: string, row: string): string | null;
  editTree(
    id: string,
    edit: TreeEdit,
    wire?: { from: PortRef; pickedUp: PortRef | null; sockets: EdgeSockets }
  ): { selected?: string } | undefined;
  /** A number parameter's base, kept in the node's forms: "hex" for 16, nothing for 10 */
  setNumberBase(id: string, param: string, base: NumberParamBase): void;
  setAdvanced(id: string, shown: boolean): void;
  /**
   * Bypasses ops or turns them on: saved in the document, so an edit like a
   * parameter's. The caller checks which can be (edit/bypass.ts); a node that isn't an op is
   * left as it is
   */
  setBypass(ids: readonly string[], on: boolean): void;
  /**
   * Sets repeat on ops, or takes it off (null); a patch changes only its fields of
   * each node's mode (the popover's Until, Max, the text rule, the pass given). Saved in the
   * document, like bypass. The caller checks which can repeat (edit/repeat.ts)
   */
  setRepeat(ids: readonly string[], mode: RepeatMode | Partial<RepeatMode> | null): void;
  /** Selects a node; `add`: Shift or Ctrl held, the node joins the selection or leaves it */
  select(id: string, add: boolean): void;
  /** Selects these; what follows the selection hears of it by `selectionSettled` */
  setSelected(ids: string[]): void;
  clearSelection(): void;
  /**
   * Turn the reroutes a quarter: both sockets of each go to the next side clockwise
   * (left → top → right → bottom). The sheet's shortcut and the dot's menu both go through it
   */
  rotateReroutes(ids: readonly string[]): void;
  /** Say which side a reroute's input or output sits on, from its menu */
  setRerouteDirections(id: string, directions: Partial<JunctionDirections>): void;
  /**
   * Make a reroute in a wire: a double-click or an Alt-click on a line. The dot's
   * input lands at `at`, the wire runs into it and out again, and the dot is selected.
   * `edgeKey` is the line's (`edgeKeyOf`)
   */
  splitEdge(edgeKey: string, at: { x: number; y: number }): string | null;
  /**
   * Sets the source a file, input or list input node reads (its old one goes when nothing else
   * reads it)
   */
  setSource(id: string, source: string | null): void;
  /**
   * A sheet replacing this one: a document's (an Open, a reopen) or another of the document's
   * sheets (a tab; sheets-store.ts)
   */
  load(sheet: ShownSheet): void;
  /**
   * Connects when the sheet allows it (types, loops), on the sockets given (the side sockets by
   * default); true when it did. The same wire on other sockets moves to them
   */
  connect(from: PortRef, to: PortRef, sockets?: EdgeSockets): boolean;
  /** Takes out the wire into `to`; with `from`, only the one that comes from there */
  disconnect(to: PortRef, from?: PortRef): void;
  setViewport(viewport: Viewport): void;
  setConnectionState(state: ConnectionState | null): void;
  setHoveredPortKey(key: string | null, twin?: boolean): void;
  setSpacePressed(pressed: boolean): void;
  setHideSpeedNotes(hide: boolean): void;
  /** Empties the sheet (tests) */
  reset(): void;
}

const EMPTY = {
  nodes: [] as BmUiNode[],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  zStack: [] as string[],
  selected: [] as string[],
  frames: NO_FRAMES,
  selectedFrame: null,
  connectionState: null,
  hoveredPortKey: null,
  hoveredTwin: false,
  spacePressed: false,
  hideSpeedNotes: false,
  nextId: 1,
};

function withTreeWires(createSheet: StateCreator<SheetState>): StateCreator<SheetState> {
  return (baseSet, get, api) => {
    type Update = Partial<SheetState> | ((state: SheetState) => Partial<SheetState>);
    function set(update: Update, replace?: false): void;
    function set(update: SheetState | ((state: SheetState) => SheetState), replace: true): void;
    function set(update: Update, replace = false): void {
      const previous = get();
      const patch = typeof update === 'function' ? update(previous) : update;
      if (patch === previous) return;
      const next = replace ? (patch as SheetState) : { ...previous, ...patch };
      if (next.selectedFrame !== null && !frameStaysSelected(next, previous))
        next.selectedFrame = null;
      const nodes =
        next.nodes !== previous.nodes || next.edges !== previous.edges
          ? tidyTreeWires(next.nodes, next.edges)
          : next.nodes;
      baseSet(nodes === next.nodes ? next : { ...next, nodes }, true);
    }
    api.setState = set;
    return createSheet(set, get, api);
  };
}

const createSheet: StateCreator<SheetState> = (set, get) => ({
  ...EMPTY,
  loads: 0,

  addNode(node, at) {
    if (!editable('addNode')) return '';
    // Save destinations follow the node id across a document, including its other sheets.
    // So do a Request's replies
    const own =
      node.kind === 'monitor.save' ? 'save' : node.kind === 'request.http' ? 'request' : null;
    const id = own ? `${own}-${crypto.randomUUID()}` : `n${get().nextId}`;
    // An Input's or a List input's bytes: an inline data source, empty, typed as text (an Input
    // asked for in hex: as hex)
    let source: string | null = null;
    if (node.kind === 'input' || node.kind === 'input.list') {
      const sources = useSourceStore.getState();
      source = sources.newId();
      const form = node.kind === 'input' && node.mode === 'hex' ? 'hex' : 'text';
      sources.put(source, {
        ref: { id: source, kind: 'data', kindVersion: 1, mode: 'inline', form, value: '' },
        state: 'ready',
        value: { hex: '' },
        size: 0,
      });
    }
    // A chain's version comes into the document first: the instance names a version it holds
    if (node.kind === 'chain' && !chainBringer(node.version, node.uses)) return '';
    const given = node.kind === 'variables' && !node.group ? withNewGroup(node) : node;
    if (!given) return '';
    const created = newSheetNode(given, { id, at, nodes: get().nodes, source });
    if (!created) return '';
    set(s => ({
      nodes: [...s.nodes, created],
      zStack: [...s.zStack, id],
      nextId: s.nextId + 1,
    }));
    return id;
  },

  removeNode(id) {
    get().removeNodes([id]);
  },

  removeNodes(ids) {
    if (!editable('removeNode', ids.length === 1 ? ids[0] : undefined)) return;
    const going = new Set(ids);
    const gone = get().nodes.filter(n => going.has(n.id));
    set(s => ({
      ...nodesRemoved(s, ids),
      zStack: s.zStack.filter(id => !going.has(id)),
      selected: selectionLeft(s.selected, id => !going.has(id)),
    }));
    for (const source of new Set(gone.flatMap(nodeSources))) dropUnread(source);
  },

  addPlaced({ nodes, edges, frames, nextId, others }, how) {
    if (!editable(how)) return;
    set(s => {
      // Only the wire that joined the two ends of a Reroute, which is back, gives way
      const wires = [...s.edges.filter(e => !edgeTo(edges, e.to)), ...edges];
      return {
        nodes: tidyChecks([...(others ?? s.nodes), ...nodes], wires),
        edges: wires,
        frames: frames.length ? [...s.frames, ...frames] : s.frames,
        zStack: [...s.zStack, ...nodes.map(n => n.id)],
        nextId,
      };
    });
  },

  addFrame(place, others) {
    const made = withFrame(get().frames, place, {}, others);
    if (!made || !frameEditable('addFrame')) return null;
    set({ frames: made.frames, selected: [], selectedFrame: made.frame.id });
    return made.frame.id;
  },

  changeFrame(id, action, change) {
    const frames = withFrameChanged(get().frames, id, change);
    if (frames !== get().frames && frameEditable(action, id)) set({ frames });
  },

  moveFrames(places, moves) {
    const frames = withFramesMoved(get().frames, places);
    if (
      frames === get().frames ||
      !frameEditable('moveFrame', places.length === 1 ? places[0].id : undefined)
    )
      return;
    set(s => ({ frames, nodes: movedNodes(s.nodes, moves) }));
  },

  removeFrame(id) {
    const frames = withoutFrame(get().frames, id);
    if (frames !== get().frames && frameEditable('removeFrame', id)) set({ frames });
  },

  selectFrame(id) {
    if (id !== get().selectedFrame)
      set(id === null ? { selectedFrame: null } : { selected: [], selectedFrame: id });
  },

  moveNode(id, x, y) {
    get().moveNodes([{ id, x, y }]);
  },

  moveNodes(moves) {
    if (!editable('moveNode', moves.length === 1 ? moves[0].id : undefined)) return;
    set(s => ({ nodes: movedNodes(s.nodes, moves) }));
  },

  resizeNode(id, width, height) {
    if (!editable('resizeNode', id)) return;
    const { nodes } = get();
    const sized =
      height === null ? nodeHeightAutomatic(nodes, id) : nodeResized(nodes, id, { width, height });
    if (sized !== nodes) set({ nodes: sized });
  },

  bringToFront(id) {
    get().bringAllToFront([id]);
  },

  bringAllToFront(ids) {
    const { zStack } = get();
    const next = broughtToFront(zStack, ids);
    if (next !== zStack) set({ zStack: next });
  },

  setParam(id, param, value) {
    // A Template's text moves its slots' rules and wires with it
    const node = get().nodes.find(n => n.id === id);
    if (node?.kind === 'op' && node.op === TEMPLATE_OP && param === 'template') {
      if (typeof value === 'string') get().editTemplate(id, value);
      return;
    }
    if (node?.kind === 'op' && node.op === TEMPLATE_OP && param === 'syntax') {
      get().setTemplateSyntax(id, slotSyntaxOf(value));
      return;
    }
    if (!editable('setParam', id, param)) return;
    set(s => ({ nodes: paramSet(s.nodes, id, param, value) }));
  },

  fillParams(id, param, values) {
    const { nodes, edges } = get();
    const node = nodes.find(n => n.id === id);
    if (node?.kind !== 'op' && node?.kind !== 'chain') return;
    const spec = node.kind === 'op' ? specOf(node.op) : undefined;
    const fields =
      node.kind === 'chain'
        ? promotedParams(node.definition).map(p => ({ ...p.param, id: p.id, default: p.value }))
        : (spec?.params ?? []);
    const fills = fields.filter(
      p =>
        Object.prototype.hasOwnProperty.call(values, p.id) &&
        // Now, or with the value being set: it may be what shows or hides the others
        (paramShown({ params: fields }, p, node.params) ||
          paramShown({ params: fields }, p, { ...node.params, [param]: values[param] })) &&
        !edges.some(e => e.to.node === id && e.to.port === p.id)
    );
    if (!fills.some(p => p.id === param) || !editable('setParam', id, param)) return;
    const params = fills.reduce(
      (current, p) => withParam(spec, current, p.id, values[p.id]),
      node.params
    );
    set({ nodes: mapNode(nodes, id, n => (n === node ? { ...node, params } : n)) });
  },

  editReport(id, patch, insert) {
    const sheet = get();
    const node = sheet.nodes.find(n => n.id === id);
    if (node?.kind !== 'monitor.report' || !editable('setParam', id, 'report')) return false;
    const edited = reportEdited(sheet, id, patch, insertingConverters(), insert);
    if (!edited) return false;
    set({ nodes: edited.nodes, edges: edited.edges });
    const next = edited.nodes.find(n => n.id === id);
    if (next?.kind === 'monitor.report' && next.images !== node.images) {
      for (const image of node.images) {
        if (!next.images.some(kept => kept.source === image.source)) dropUnread(image.source);
      }
    }
    return true;
  },

  editTemplate(id, text) {
    const result = editedTemplate(get(), id, text);
    if (!result || !editable('setParam', id, 'template')) return false;
    set({ nodes: result.nodes, edges: result.edges });
    return true;
  },

  setTemplateSyntax(id, syntax, text) {
    const node = get().nodes.find(n => n.id === id);
    if (node?.kind !== 'op') return false;
    const result = editedTemplate(get(), id, text ?? templateTextOf(node.params), syntax);
    if (!result || !editable('setParam', id, 'syntax')) return false;
    set({ nodes: result.nodes, edges: result.edges });
    return true;
  },

  editRequest(id, change) {
    const node = get().nodes.find(n => n.id === id);
    if (node?.kind !== 'request.http' || !editable('editRequest', id)) return;
    const { edges, node: next, removed } = changedRequest(node, change, get().edges);
    if (removed) requestRemovedWires.set(next, removed);
    set({ nodes: mapNode(get().nodes, id, () => next), edges });
  },

  renameTemplateSlot(id, from, to) {
    const result = renamedTemplateSlot(get(), id, from, to);
    if (!result || !editable('renameTemplateSlot', id)) return false;
    set({ nodes: result.nodes, edges: result.edges });
    return true;
  },

  setTemplateRule(id, slot, patch) {
    const nodes = withTemplateRule(get().nodes, id, slot, patch);
    if (!nodes || !editable('setTemplateRule', id)) return;
    set({ nodes });
  },

  setConverterParam(to, param, value) {
    if (!editable('setConverterParam', to.node, param)) return;
    set(s => {
      const edge = s.edges.find(e => e.to.node === to.node && e.to.port === to.port);
      const op = edge ? converterOf(s, edge)?.op : undefined;
      if (!edge || !op) return {};
      return {
        edges: s.edges.map(e => (e === edge ? withConverterParam(e, op, param, value) : e)),
      };
    });
  },

  setInputFields(id, fields) {
    if (!editable('setInputFields', id)) return;
    set(s => ({ nodes: inputFieldsSet(s.nodes, id, fields) }));
  },

  linkNumber(id, value, link) {
    if (!editable('linkNumber', id)) return;
    set(s => ({ nodes: numberLinked(s.nodes, id, value, link) }));
  },

  unlinkNumber(id, value) {
    if (!editable('unlinkNumber', id)) return;
    set(s => ({ nodes: numberUnlinked(s.nodes, id, value) }));
  },

  addPin(tree, pin) {
    if (!editable('addPin', tree)) return '';
    const node = get().nodes.find(n => n.id === tree);
    if (node?.kind !== 'monitor.tree') return '';
    const used = new Set(node.pins.map(p => p.id));
    let k = node.pins.length + 1;
    while (used.has(`p${k}`)) k++;
    const id = `p${k}`;
    set(s => ({
      nodes: mapNode(s.nodes, tree, n =>
        n.kind === 'monitor.tree' ? { ...n, pins: [...n.pins, { id, ...pin }] } : n
      ),
    }));
    return id;
  },

  updatePin(tree, pin, patch) {
    if (!editable('updatePin', tree)) return;
    set(s => ({
      nodes: mapNode(s.nodes, tree, n =>
        n.kind === 'monitor.tree'
          ? { ...n, pins: n.pins.map(p => (p.id === pin ? { ...p, ...patch } : p)) }
          : n
      ),
    }));
  },

  removePin(tree, pin) {
    if (!editable('removePin', tree)) return;
    set(s => ({
      nodes: mapNode(s.nodes, tree, n =>
        n.kind === 'monitor.tree' ? { ...n, pins: n.pins.filter(p => p.id !== pin) } : n
      ),
      edges: s.edges.filter(e => !(e.from.node === tree && e.from.port === pin)),
    }));
  },

  editTree(id, edit, wire) {
    if (wire && edit.action !== 'addTreeRow' && edit.action !== 'wireTreeCell') return;
    if (!wire && edit.action === 'wireTreeCell') return;
    const state = get();
    const node = state.nodes.find(n => n.id === id);
    if (node?.kind !== 'tree') return;
    const result = editTreeRows(node.rows, edit);
    if (!result) return;
    if (edit.action === 'setTreeRule' && edit.fields.perItem === false) {
      const pairedBefore = new Set(
        treeOutline(node.rows)
          .filter(row => row.paired)
          .map(({ row }) => row.id)
      );
      const noLongerPaired = new Set(
        treeOutline(result.rows)
          .filter(({ row, paired }) => !paired && pairedBefore.has(row.id))
          .map(({ row }) => row.id)
      );
      const listPorts = new Set(
        state.edges
          .filter(edge => edge.to.node === id && !!itemOf(outputTypeOf(state, edge.from)))
          .map(edge => edge.to.port)
      );
      result.rows = result.rows.map(row => {
        if (!noLongerPaired.has(row.id)) return row;
        const key = listPorts.has(row.id + ':name');
        const value = listPorts.has(row.id + ':value');
        return key || value
          ? {
              ...row,
              ...(key ? { wiredName: undefined, keyText: undefined } : {}),
              ...(value ? { wiredValue: undefined, valueText: undefined } : {}),
            }
          : row;
      });
    }
    const ports = new Set(treePorts(result.rows).map(p => p.id));
    let removed = 0;
    const kept = state.edges.filter(edge => {
      if (edge.to.node !== id || (edit.action !== 'layOutTree' && ports.has(edge.to.port)))
        return true;
      if (!wire?.pickedUp || !samePort(edge.to, wire.pickedUp)) removed++;
      return false;
    });
    if (edit.action === 'moveTreeRow' && removed) return;
    let nodes = mapNode(state.nodes, id, n =>
      n.kind === 'tree' ? { ...n, rows: result.rows } : n
    );
    let edges = kept.length === state.edges.length ? state.edges : kept;
    if (wire) {
      const row = result.selected;
      if (!row) return;
      const to = {
        node: id,
        port: row + ':' + (edit.action === 'wireTreeCell' ? edit.cell : 'value'),
      };
      if (wire.pickedUp && !samePort(wire.pickedUp, to))
        edges = disconnectReceiver(edges, wire.pickedUp, wire.from);
      nodes = firstWireTyped({ ...state, nodes, edges }, wire.from, to) ?? nodes;
      if (!canConnect({ ...state, nodes, edges }, wire.from, to)) return;
      edges = connectEdge(edges, wire.from, to, socketsOf({ fromTwin: wire.sockets?.fromTwin }));
      nodes = tidyChecks(nodes, edges);
      const previous = state.edges.find(edge => samePort(edge.to, to));
      if (!previous || !samePort(previous.from, wire.from)) {
        const sheet = { ...state, nodes, edges };
        const edge = edges.find(edge => samePort(edge.to, to));
        const conv = edge && converterOf(sheet, edge);
        const carried = outputTypeOf(sheet, wire.from);
        const type = typeGiven(carried, conv);
        const role = edit.action === 'wireTreeCell' ? edit.cell : 'value';
        nodes = mapNode(nodes, id, n =>
          n.kind === 'tree'
            ? {
                ...n,
                rows: n.rows.map(r => {
                  if (r.id !== row) return r;
                  if (type === 'bytes') return { ...r, bytesPending: { role, token: nanoid() } };
                  return r.bytesPending?.role === role ? { ...r, bytesPending: undefined } : r;
                }),
              }
            : n
        );
      }
    }
    if (result.copies) {
      const byPort = new Map<string, string>();
      for (const [original, copy] of result.copies) {
        for (const role of ['name', 'value']) byPort.set(original + ':' + role, copy + ':' + role);
      }
      edges = [
        ...edges,
        ...edges.flatMap(edge => {
          const port = edge.to.node === id && byPort.get(edge.to.port);
          return port ? [{ ...edge, to: { node: id, port } }] : [];
        }),
      ];
    }
    if (!editable(edit.action, id)) return;
    if (removed && edit.action !== 'unwireTreeCell') treeRemovedWires.set(result.rows, removed);
    set({ nodes, edges });
    return { selected: result.selected };
  },

  addCheckRow(check, row, at) {
    if (!editable('addCheckRow', check)) return null;
    const added = checkRowAdded(get(), check, row, at);
    if (!added) return null;
    set({ nodes: added.nodes });
    return added.id;
  },

  updateCheckRow(check, row, patch) {
    if (!editable('updateCheckRow', check)) return;
    set(s => ({ nodes: checkRowUpdated(s, check, row, patch) }));
  },

  removeCheckRow(check, row) {
    if (!editable('removeCheckRow', check)) return;
    set(s => ({ nodes: checkRowRemoved(s, check, row) }));
  },

  moveCheckRow(check, row, to) {
    if (!editable('moveCheckRow', check)) return;
    set(s => ({
      nodes: mapNode(s.nodes, check, n => {
        if (n.kind !== 'monitor.check') return n;
        const from = n.rows.findIndex(r => r.id === row);
        if (from < 0) return n;
        const rows = [...n.rows];
        const [moved] = rows.splice(from, 1);
        rows.splice(Math.max(0, Math.min(rows.length, to)), 0, moved);
        return { ...n, rows };
      }),
    }));
  },

  duplicateCheckRow(check, row) {
    if (!editable('duplicateCheckRow', check)) return null;
    const node = get().nodes.find(n => n.id === check);
    if (node?.kind !== 'monitor.check') return null;
    const at = node.rows.findIndex(r => r.id === row);
    if (at < 0) return null;
    const { id: _id, ...copy } = node.rows[at];
    void _id;
    // A row is plain JSON: its copy shares nothing with it
    return get().addCheckRow(check, JSON.parse(JSON.stringify(copy)) as typeof copy, at + 1);
  },

  setEntropyView(id, change) {
    if (!editable('setEntropyView', id)) return;
    set(s => ({
      nodes: mapNode(s.nodes, id, n => {
        if (n.kind !== 'monitor.entropy') return n;
        const blockSize =
          change.blockSize === undefined
            ? n.blockSize
            : Math.min(
                ENTROPY_BLOCK_MAX,
                Math.max(ENTROPY_BLOCK_MIN, Math.round(change.blockSize))
              );
        return { ...n, blockSize, mode: change.mode ?? n.mode };
      }),
    }));
  },

  setDiffView(id, change) {
    if (!editable('setDiffView', id)) return;
    set(s => ({
      nodes: mapNode(s.nodes, id, n =>
        n.kind === 'monitor.diff'
          ? {
              ...n,
              ...(change.mode ? { mode: change.mode } : {}),
              ignoreWhitespace: change.ignoreWhitespace ?? n.ignoreWhitespace,
              ignoreCase: change.ignoreCase ?? n.ignoreCase,
              compareLineEndings: change.compareLineEndings ?? n.compareLineEndings,
            }
          : n
      ),
    }));
  },

  setImageZoom(id, zoom) {
    if (!editable('setImageZoom', id)) return;
    const next = zoom === 'fit' ? 'fit' : Math.min(PIXEL_ZOOM_MAX, Math.max(1, Math.round(zoom)));
    set(s => ({
      nodes: mapNode(s.nodes, id, n =>
        n.kind === 'monitor.image' && n.zoom !== next ? { ...n, zoom: next } : n
      ),
    }));
  },

  setImageChannels(id, channels) {
    if (!editable('setImageChannels', id)) return;
    set(s => ({
      nodes: mapNode(s.nodes, id, n => {
        if (n.kind !== 'monitor.image' || (n.channels ?? ALL_CHANNELS) === channels) return n;
        const { channels: _was, ...all } = n;
        void _was;
        return channels === ALL_CHANNELS ? all : { ...all, channels };
      }),
    }));
  },

  setNodeName(id, name) {
    if (!editable('setNodeName', id)) return;
    set(s => ({ nodes: nodeNamed(s.nodes, id, name) }));
  },

  setBoundary(id, patch) {
    get().setBoundaries({ [id]: patch });
  },

  setBoundaries(patches) {
    if (!editable('setBoundary')) return;
    if (!get().nodes.some(n => patches[n.id])) return;
    set(s => ({
      nodes: s.nodes.map(n => {
        const patch = patches[n.id];
        if (!patch || (n.kind !== 'chainInput' && n.kind !== 'chainOutput')) return n;
        const raw = { ...n.raw, ...patch } as Record<string, unknown>;
        for (const [k, v] of Object.entries(patch)) if (v === undefined) delete raw[k];
        return { ...n, raw } as BmUiNode;
      }),
    }));
  },

  setMonitorEncoding(id, encoding) {
    if (!editable('setMonitorEncoding', id)) return;
    set(s => ({
      nodes: mapNode(s.nodes, id, n => (n.kind === 'monitor.text' ? { ...n, encoding } : n)),
    }));
  },

  setBytesForm(id, param, form) {
    if (!editable('setBytesForm', id)) return;
    set(s => ({
      nodes: mapNode(s.nodes, id, n =>
        n.kind === 'op' || n.kind === 'chain' ? { ...n, forms: { ...n.forms, [param]: form } } : n
      ),
    }));
  },

  setNumberBase(id, param, base) {
    if (!editable('setNumberBase', id)) return;
    set(s => ({
      nodes: mapNode(s.nodes, id, n => {
        if (n.kind !== 'op' && n.kind !== 'chain') return n;
        const forms = { ...n.forms };
        const form = formOfBase(base);
        if (form) forms[param] = form;
        else delete forms[param];
        return { ...n, forms };
      }),
    }));
  },

  setAdvanced(id, shown) {
    if (!editable('setAdvanced', id)) return;
    set(s => ({
      nodes: mapNode(s.nodes, id, n =>
        n.kind === 'op' || n.kind === 'request.http' ? { ...n, advanced: shown } : n
      ),
    }));
  },

  /** Turn both sockets of each reroute 90 degrees clockwise. */
  rotateReroutes(ids) {
    if (!editable('rotateReroutes')) return;
    const change = new Set(ids);
    set(s => ({
      nodes: s.nodes.map(n =>
        n.kind === 'reroute' && change.has(n.id)
          ? {
              ...n,
              angleIn: normalizeAngle(n.angleIn + 90),
              angleOut: normalizeAngle(n.angleOut + 90),
            }
          : n
      ),
    }));
  },

  setRerouteDirections(id, directions) {
    if (!editable('setRerouteDirections', id)) return;
    set(s => ({
      nodes: mapNode(s.nodes, id, n => (n.kind === 'reroute' ? { ...n, ...directions } : n)),
    }));
  },

  /**
   * Make a reroute in a wire: the dot lands at `at` (its input's centre is put there
   * once it's measured), the wire runs into it and out again; the dot takes the selection, so its
   * shortcut and menu reach it at once
   */
  splitEdge(edgeKey: string, at: { x: number; y: number }): string | null {
    if (!editable('splitEdge')) return null;
    const { edges } = get();
    const edge = edges.find(e => edgeKeyOf(edges, e) === edgeKey);
    if (!edge) return null;
    const id = `n${get().nextId}`;
    set(s => ({
      nodes: [
        ...s.nodes,
        {
          id,
          ...junctionCornerAt(at),
          kind: 'reroute',
          ...DEFAULT_JUNCTION_DIRECTIONS,
        } as RerouteNode,
      ],
      edges: splitEdgeAt(s.edges, edge, id),
      zStack: [...s.zStack, id],
      nextId: s.nextId + 1,
      selected: [id],
    }));
    return id;
  },

  setBypass(ids, on) {
    if (!editable('setBypass')) return;
    const nodes = nodesBypassed(get().nodes, ids, on);
    // Nothing changes: the nodes stay the same array, so nothing marks the document
    if (nodes !== get().nodes) set({ nodes });
  },

  setRepeat(ids, mode) {
    if (!editable('setRepeat')) return;
    const nodes = nodesRepeated(get().nodes, ids, mode);
    if (nodes !== get().nodes) set({ nodes });
  },

  select(id, add) {
    const selected = selectionWith(get().selected, id, add);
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

  setSource(id, source) {
    if (!editable('setSource', id)) return;
    const before = get().nodes.find(n => n.id === id);
    set(s => ({
      nodes: mapNode(s.nodes, id, n =>
        n.kind === 'file'
          ? { ...n, source }
          : (n.kind === 'input' || n.kind === 'input.list') && source
            ? { ...n, source }
            : n
      ),
    }));
    if (
      before &&
      (before.kind === 'file' || before.kind === 'input' || before.kind === 'input.list') &&
      before.source !== source
    )
      dropUnread(before.source);
  },

  load(sheet) {
    // What the sheet shown now still has waiting (the canvas's viewport) goes to it first
    flushShownSheet();
    set({
      ...EMPTY,
      chains: sheet.chains,
      variables: sheet.variables,
      nodes: sheet.nodes,
      edges: sheet.edges,
      viewport: sheet.viewport,
      hideSpeedNotes: sheet.hideSpeedNotes,
      frames: sheet.frames,
      zStack: sheet.zStack ?? sheet.nodes.map(n => n.id),
      nextId: sheet.nextId ?? nextNodeId(sheet.nodes),
      loads: get().loads + 1,
    });
  },

  connect(from, to, sockets) {
    if (!editable('connect')) return false;
    const receiver = get().nodes.find(node => node.id === to.node);
    if (receiver?.kind === 'tree') {
      const socket = treeSockets(treeOutline(receiver.rows)).find(port => port.id === to.port);
      return (
        !!socket &&
        !!get().editTree(
          to.node,
          {
            action: 'wireTreeCell',
            row: socket.row,
            cell: socket.role,
          },
          { from, pickedUp: null, sockets: sockets ?? {} }
        )
      );
    }
    const wired = connected(get(), from, to, insertingConverters(), sockets);
    if (!wired) return false;
    set({ nodes: wired.nodes, edges: wired.edges });
    return true;
  },

  disconnect(to, from) {
    if (!editable('disconnect')) return;
    set(s => disconnected(s, to, from));
  },

  setViewport(viewport) {
    set({ viewport });
  },
  setConnectionState(connectionState) {
    set({ connectionState });
  },
  setHoveredPortKey(hoveredPortKey, twin = false) {
    const hoveredTwin = hoveredPortKey !== null && twin;
    if (get().hoveredPortKey !== hoveredPortKey || get().hoveredTwin !== hoveredTwin) {
      set({ hoveredPortKey, hoveredTwin });
    }
  },
  setSpacePressed(spacePressed) {
    if (get().spacePressed !== spacePressed) set({ spacePressed });
  },
  setHideSpeedNotes(hideSpeedNotes) {
    if (editable('setHideSpeedNotes')) set({ hideSpeedNotes });
  },
  reset() {
    set({ ...EMPTY });
  },
});

/** What the user types, wires or names here is theirs in the Requests it goes into */
const withOwnRequests =
  (make: StateCreator<SheetState>): StateCreator<SheetState> =>
  (set, get, api) => {
    const made = make(set, get, api);
    const own = <R>(edit: () => R) => byUser(get, edit);
    return {
      ...made,
      editRequest: (id, change) => own(() => made.editRequest(id, change)),
      connect: (from, to, sockets) => own(() => made.connect(from, to, sockets)),
      editTree: (id, edit, wire) => own(() => made.editTree(id, edit, wire)),
      setNodeName: (id, name) => own(() => made.setNodeName(id, name)),
      setSource: (id, source) => own(() => made.setSource(id, source)),
    };
  };

const selectionEvent = createSelectionEvent(() => useSheetStore.getState().selected);

/** The user's selections, for what follows them; the returned function stops it */
export const onNodeSelect = selectionEvent.onSelect;

/** The selection is made: a click's at once, a box's at its release */
export const selectionSettled = selectionEvent.settled;

export const useSheetStore = create<SheetState>()(withOwnRequests(withTreeWires(createSheet)));

/**
 * A wire's converter goes when its types stop differing (converters.ts), whatever changed
 * them (a wire upstream, a bypass, a parameter, another sheet shown): after every change of the
 * nodes or the wires, so it comes back with its defaults when they differ again
 */
useSheetStore.subscribe((state, prev) => {
  if (state.nodes === prev.nodes && state.edges === prev.edges) return;
  const edges = tidiedConverters(state);
  if (edges !== state.edges) useSheetStore.setState({ edges });
});

/** Whether a node of these reads the source */
export function readsSource(nodes: readonly BmUiNode[], source: string): boolean {
  return nodes.some(node => nodeSources(node).includes(source));
}

/** Run before a sheet replaces the one shown (the canvas commits its viewport) */
const beforeLoad = new Set<() => void>();

export function onBeforeLoad(fn: () => void): () => void {
  beforeLoad.add(fn);
  return () => {
    beforeLoad.delete(fn);
  };
}

/** What the sheet shown still has waiting goes to its store now (before it's held or replaced) */
export function flushShownSheet(): void {
  for (const fn of [...beforeLoad]) fn();
}

/** Whether a sheet that isn't shown reads a source (sheets-store.ts tells) */
let otherSheetsRead: (source: string) => boolean = () => false;

export function setOtherSheetsReader(fn: (source: string) => boolean): void {
  otherSheetsRead = fn;
}

/** A source no node of any sheet reads any more goes from the document */
function dropUnread(source: string | null): void {
  if (!source) return;
  const read = readsSource(useSheetStore.getState().nodes, source) || otherSheetsRead(source);
  if (!read) useSourceStore.getState().remove(source);
}

/** The sheet's graph now (for handlers) */
export function currentSheet(): BmSheet {
  const { nodes, edges, chains, variables } = useSheetStore.getState();
  return { nodes, edges, chains, variables };
}

export function nodeById(id: string): BmUiNode | undefined {
  return useSheetStore.getState().nodes.find(n => n.id === id);
}

export type BoundaryPatch = Partial<
  Pick<ChainInputNodeDoc, 'name' | 'valueType' | 'order' | 'default' | 'test'>
>;

/**
 * Whether the sheet shown may change now: a built-in chain's definition opened is read-only, and
 * its edits are refused (open-chain.ts says so)
 */
let editGuard: (action: SheetAction) => boolean = () => true;

export function setEditGuard(fn: (action: SheetAction) => boolean): void {
  editGuard = fn;
}

function editable(action: SheetAction, id?: string, param?: string): boolean {
  if (!editGuard(action)) return false;
  const node = id ? nodeById(id) : undefined;
  const subject = node?.kind === 'op' && param ? opText(node.op, `params.${param}.label`) : id;
  nameHistoryEdit(action, subject);
  return true;
}

function frameEditable(action: FrameEdit, id?: string): boolean {
  if (!editGuard(action)) return false;
  nameHistoryEdit(action, useSheetStore.getState().frames.find(f => f.id === id)?.title);
  return true;
}

/** The sheet store's actions that change the sheet, by name (the edit guard tells them apart) */
export type SheetAction =
  | TreeEdit['action']
  | FrameEdit
  | 'addCheckRow'
  | 'addNode'
  | 'addPin'
  | 'connect'
  | 'cut'
  | 'disconnect'
  | 'duplicate'
  | 'duplicateCheckRow'
  | 'linkNumber'
  | 'moveCheckRow'
  | 'moveNode'
  | 'paste'
  | 'removeCheckRow'
  | 'removeNode'
  | 'removePin'
  | 'editRequest'
  | 'renameTemplateSlot'
  | 'resizeNode'
  | 'rotateReroutes'
  | 'setAdvanced'
  | 'setBoundary'
  | 'setBypass'
  | 'setBytesForm'
  | 'setConverterParam'
  | 'setEntropyView'
  | 'setImageChannels'
  | 'setImageZoom'
  | 'setDiffView'
  | 'setNodeName'
  | 'setHideSpeedNotes'
  | 'setInputFields'
  | 'setMonitorEncoding'
  | 'setNumberBase'
  | 'setParam'
  | 'setRepeat'
  | 'setRerouteDirections'
  | 'setSource'
  | 'setTemplateRule'
  | 'splitEdge'
  | 'unlinkNumber'
  | 'updateCheckRow'
  | 'updatePin';

/** A new Chain input's or output's fields: its port id, name and order (open-chain.ts) */
let boundaryMaker: BoundaryMaker = () => null;

export function setBoundaryMaker(fn: BoundaryMaker): void {
  boundaryMaker = fn;
}

export const newBoundary: BoundaryMaker = (kind, nodes) => boundaryMaker(kind, nodes);

/** The nodes of the sheets that aren't shown (sheets-store.ts tells) */
let otherSheetsNodes: () => readonly BmUiNode[] = () => [];

export function setOtherSheetsNodes(fn: typeof otherSheetsNodes): void {
  otherSheetsNodes = fn;
}

/**
 * `newNodeOf` with the Chain input and output of the definition shown, and a Secret's name that no
 * secret of the document has: one with another's name would be the same secret
 */
export function newSheetNode(
  node: NewNode,
  made: Omit<Parameters<typeof newNodeOf>[1], 'boundary'>
): BmUiNode | null {
  const named = withSecretName(node, () =>
    secretNamesIn([...made.nodes, ...otherSheetsNodes()], useSheetStore.getState().variables?.raw)
  );
  return newNodeOf(named, { ...made, boundary: boundaryMaker });
}

type NewVariables = Extract<NewNode, { kind: 'variables' }>;
let withNewGroup: (node: NewVariables) => NewVariables | null = () => null;

/** A group into the document for a node that comes without one (new-group.ts); null: refused */
export function setGroupMaker(fn: typeof withNewGroup): void {
  withNewGroup = fn;
}

/** A chain's version and those it holds into the document's chains (open-chain.ts); false: refused */
let chainBringer: (version: ChainDoc, uses: readonly ChainDoc[]) => boolean = () => true;

export function setChainBringer(fn: typeof chainBringer): void {
  chainBringer = fn;
}
