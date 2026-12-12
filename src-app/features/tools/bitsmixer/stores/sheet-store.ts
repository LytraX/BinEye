import { opText } from '@/bitsmixer/engine/ops';
import { nameHistoryEdit } from './history-hint';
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
import { nanoid } from 'nanoid';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import {
  connect as connectEdge,
  disconnectReceiver,
  removeNode as removeNodeEdges,
  samePort,
  PortRef,
} from '@features/node-canvas/graph/edges';
import type { ConnectionState } from '@features/node-canvas/canvas/connection-state';
import { defaultParams } from '@shared/tools/bitsmixer/projection/op-defaults';
import { specOf } from '@/bitsmixer/engine/ops';
import { paramShown } from '@shared/tools/bitsmixer/op-spec';
import { withParam } from './custom-alphabet';
import { promotedParams } from './chain-interface';
import { MAX_ROWS, tidyInputs, type CheckRow } from '@shared/tools/bitsmixer/projection/check';
import {
  TREE_ROOT,
  treeOutline,
  treePorts,
  treeSockets,
} from '@shared/tools/bitsmixer/projection/tree-rows';
import { tidyTreeWires } from '@shared/tools/bitsmixer/projection/tree-wires';
import { editTreeRows, treeRemovedWires, type TreeEdit } from './tree-edits';
import {
  editedTemplate,
  renamedTemplateSlot,
  templateWired,
  withTemplateRule,
} from './template-edits';
import {
  TEMPLATE_OP,
  templateTextOf,
  type TemplateRule,
} from '@shared/tools/bitsmixer/projection/template';
import {
  keptSlotNames,
  slotSyntaxOf,
  type SlotSyntax,
} from '@shared/tools/bitsmixer/projection/text-slots';
import { reportMarkdown, reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { canConnect, converterOf, neededConverter, outputTypeOf, portOf } from './ports';
import { constantFits } from '@shared/format/bitsmixer/schema';
import {
  convertedType,
  passesThrough,
  tidyConverters,
} from '@shared/tools/bitsmixer/projection/converters';
import { withConverterParam } from './converters';
import { useSourceStore } from './source-store';
import {
  BmSheet,
  BmUiNode,
  BytesForm,
  formOfBase,
  type NumberParamBase,
  ENTROPY_BLOCK_DEFAULT,
  ENTROPY_BLOCK_MAX,
  ENTROPY_BLOCK_MIN,
  type EntropyMode,
  type DiffMode,
  IMAGE_ZOOM_MAX,
  type ImageZoom,
  TEXT_AUTO,
  type CheckMonitorNode,
  type ListInputNode,
  type NumberInputNode,
  type RepeatMode,
  type ReportNode,
  type TreePin,
} from '@shared/tools/bitsmixer/projection/sheet';
import {
  HEX_MONITOR_DEFAULT_SIZE,
  ENTROPY_MONITOR_DEFAULT_SIZE,
  ENTROPY_MONITOR_MIN_SIZE,
  DIFF_MONITOR_DEFAULT_SIZE,
  DIFF_MONITOR_MIN_SIZE,
  IMAGE_MONITOR_DEFAULT_SIZE,
  IMAGE_MONITOR_MIN_SIZE,
  HEX_MONITOR_MIN_SIZE,
  TEXT_MONITOR_DEFAULT_SIZE,
  TEXT_MONITOR_MIN_SIZE,
  TREE_MONITOR_DEFAULT_SIZE,
  TREE_MONITOR_MIN_SIZE,
  CHECK_MONITOR_DEFAULT_SIZE,
  CHECK_MONITOR_MIN_SIZE,
  TREE_NODE_DEFAULT_SIZE,
  INPUT_MIN_SIZE,
  LIST_INPUT_MIN_SIZE,
  TEMPLATE_MIN_SIZE,
} from './node-sizes';
import { DEFAULT_REPEAT } from '@shared/tools/bitsmixer/projection/repeat-form';
import { normalizeAngle } from '@shared/format/common/junction';
import {
  DEFAULT_JUNCTION_DIRECTIONS,
  type JunctionDirections,
} from '@shared/format/common/junction';
import { JUNCTION_SIZE } from '@features/node-canvas/nodes/junction';
import { dissolveNodeEdges } from '@features/node-canvas/graph/junction';
import {
  portKey as canvasPortKey,
  socketsOf,
  type EdgeSockets,
} from '@features/node-canvas/graph/edges';
import type { BmEdge, RerouteNode } from '@shared/tools/bitsmixer/projection/sheet';
import type {
  ChainDoc,
  ChainInputNodeDoc,
  ChainOutputNodeDoc,
} from '@shared/format/bitsmixer/schema';

/** A Template slot's rules to change */
export type TemplateRulePatch = Partial<Omit<TemplateRule, 'name'>>;

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

// A drag replaces the array for observers of layout. The graph's consumers can skip that update.
const positionGroup = new WeakMap<BmUiNode[], symbol>();

export function movedPositionsOnly(nodes: BmUiNode[], previous: BmUiNode[]): boolean {
  const group = positionGroup.get(previous);
  return group !== undefined && positionGroup.get(nodes) === group;
}

/** What a new node is: an op by its id, a file, an input (typed bytes), or the hex monitor */
export type NewNode =
  // `params`: set over the op's defaults (the picker's Math entries, ADD for Arithmetic)
  | { kind: 'op'; op: string; params?: Record<string, BmParam> }
  | { kind: 'file' }
  // `mode`: how a new Input is edited (Text unless said: a wire picked onto a bytes port gives Hex)
  | { kind: 'input'; mode?: 'hex' | 'text' }
  // The Number and List inputs
  | { kind: 'input.number' }
  | { kind: 'input.list' }
  // The Reroute: a dot on the sheet — its sides are all it is
  | { kind: 'reroute' }
  | { kind: 'monitor.hex' }
  | { kind: 'monitor.text' }
  | { kind: 'monitor.tree' }
  // The Check monitor
  | { kind: 'monitor.check' }
  | { kind: 'tree' }
  // The Entropy view
  | { kind: 'monitor.entropy' }
  // The Diff monitor
  | { kind: 'monitor.diff' }
  | { kind: 'monitor.report' }
  // The Image view
  | { kind: 'monitor.image' }
  | { kind: 'monitor.save' }
  // A chain's port, inside a definition (open-chain.ts gives its port id)
  | { kind: 'chainInput' }
  | { kind: 'chainOutput' }
  // A chain's instance (the picker's chains): the version it names, with the versions it holds,
  // brought into the document as it's added
  | { kind: 'chain'; version: ChainDoc; uses: readonly ChainDoc[] };

/** A sheet as a document gives it (features/document/manifest-glue.ts) */
export interface LoadedSheet extends BmSheet {
  viewport: Viewport;
  hideSpeedNotes: boolean;
}

/**
 * A sheet shown again as it was left (sheets-store.ts): its order of nodes, back to front, and its
 * next node id, which a document's sheet doesn't keep
 */
export interface ShownSheet extends LoadedSheet {
  zStack?: string[];
  nextId?: number;
}

export interface SheetState extends BmSheet {
  viewport: Viewport;
  /** Node ids, back to front (a node dragged or clicked comes to the front) */
  zStack: string[];
  /**
   * The selected nodes: a click on a node selects it, Shift or Ctrl adds or takes it
   * away, a click on the empty canvas or Escape clears. Not the document's: never saved, never
   * an edit
   */
  selected: string[];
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
  moveNode(id: string, x: number, y: number): void;
  resizeNode(id: string, width: number, height: number): void;
  bringToFront(id: string): void;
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
  /** Every occurrence of a Template's slot renamed, its rules and wire kept */
  renameTemplateSlot(id: string, from: string, to: string): boolean;
  /** A Template slot's escaping, bytes rule or missing rule */
  setTemplateRule(id: string, slot: string, patch: TemplateRulePatch): void;
  /**
   * A wire's converter's parameter (converters.ts), by the wire's receiver: kept on the
   * wire while any differs from the converter's defaults
   */
  setConverterParam(to: PortRef, param: string, value: BmParam): void;
  /** A Number input's or a List input's own fields */
  setInputFields(
    id: string,
    fields: Partial<Pick<NumberInputNode, 'text' | 'bits' | 'signed' | 'widthChosen'>> &
      Partial<Pick<ListInputNode, 'itemType' | 'mark' | 'group' | 'as'>>
  ): void;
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
  /** The Image view's zoom: fit, or an integer scale from 1 to IMAGE_ZOOM_MAX */
  setImageZoom(id: string, zoom: ImageZoom): void;
  setSaveTitle(id: string, title: string): void;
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
   * parameter's. The caller checks which can be (stores/bypass.ts); a node that isn't an op is
   * left as it is
   */
  setBypass(ids: readonly string[], on: boolean): void;
  /**
   * Sets repeat on ops, or takes it off (null); a patch changes only its fields of
   * each node's mode (the popover's Until, Max, the text rule, the pass given). Saved in the
   * document, like bypass. The caller checks which can repeat (stores/repeat.ts)
   */
  setRepeat(ids: readonly string[], mode: RepeatMode | Partial<RepeatMode> | null): void;
  /** Selects a node; `add`: Shift or Ctrl held, the node joins the selection or leaves it */
  select(id: string, add: boolean): void;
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
   * input lands at `at`, the wire runs into it and out again, and the dot is selected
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
  disconnect(to: PortRef): void;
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
  connectionState: null,
  hoveredPortKey: null,
  hoveredTwin: false,
  spacePressed: false,
  hideSpeedNotes: false,
  nextId: 1,
};

function mapNode(nodes: BmUiNode[], id: string, f: (n: BmUiNode) => BmUiNode): BmUiNode[] {
  return nodes.map(n => (n.id === id ? f(n) : n));
}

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
    const id = node.kind === 'monitor.save' ? `save-${crypto.randomUUID()}` : `n${get().nextId}`;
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
    const created = newNodeOf(node, { id, at, nodes: get().nodes, source });
    if (!created) return '';
    set(s => ({
      nodes: [...s.nodes, created],
      zStack: [...s.zStack, id],
      nextId: s.nextId + 1,
    }));
    return id;
  },

  removeNode(id) {
    if (!editable('removeNode', id)) return;
    const gone = get().nodes.find(n => n.id === id);
    set(s => {
      // A Reroute is only a bend: deleting it dissolves it, its wires carry on
      const edges =
        gone?.kind === 'reroute'
          ? keepDissolvedSockets(s.edges, dissolveNodeEdges(s.edges, id), id)
          : removeNodeEdges(s.edges, id);
      return {
        nodes: tidyChecks(
          s.nodes.filter(n => n.id !== id),
          edges
        ),
        edges,
        zStack: s.zStack.filter(z => z !== id),
        selected: s.selected.includes(id) ? s.selected.filter(z => z !== id) : s.selected,
      };
    });
    if (gone && (gone.kind === 'file' || gone.kind === 'input' || gone.kind === 'input.list'))
      dropUnread(gone.source);
    if (gone?.kind === 'monitor.report') for (const image of gone.images) dropUnread(image.source);
  },

  moveNode(id, x, y) {
    if (!editable('moveNode', id)) return;
    set(s => {
      const nodes = mapNode(s.nodes, id, n => ({ ...n, x, y }));
      if (nodes !== s.nodes) {
        const group = positionGroup.get(s.nodes) ?? Symbol();
        positionGroup.set(s.nodes, group);
        positionGroup.set(nodes, group);
      }
      return { nodes };
    });
  },

  resizeNode(id, width, height) {
    if (!editable('resizeNode', id)) return;
    set(s => ({
      nodes: mapNode(s.nodes, id, n =>
        n.kind === 'monitor.hex'
          ? {
              ...n,
              width: Math.max(HEX_MONITOR_MIN_SIZE.width, Math.round(width)),
              height: Math.max(HEX_MONITOR_MIN_SIZE.height, Math.round(height)),
            }
          : n.kind === 'monitor.text'
            ? {
                ...n,
                width: Math.max(TEXT_MONITOR_MIN_SIZE.width, Math.round(width)),
                height: Math.max(TEXT_MONITOR_MIN_SIZE.height, Math.round(height)),
              }
            : n.kind === 'monitor.tree'
              ? {
                  ...n,
                  width: Math.max(TREE_MONITOR_MIN_SIZE.width, Math.round(width)),
                  height: Math.max(TREE_MONITOR_MIN_SIZE.height, Math.round(height)),
                }
              : n.kind === 'monitor.check' || n.kind === 'tree'
                ? {
                    ...n,
                    width: Math.max(CHECK_MONITOR_MIN_SIZE.width, Math.round(width)),
                    height: Math.max(CHECK_MONITOR_MIN_SIZE.height, Math.round(height)),
                  }
                : n.kind === 'monitor.entropy'
                  ? {
                      ...n,
                      width: Math.max(ENTROPY_MONITOR_MIN_SIZE.width, Math.round(width)),
                      height: Math.max(ENTROPY_MONITOR_MIN_SIZE.height, Math.round(height)),
                    }
                  : n.kind === 'monitor.diff' || n.kind === 'monitor.report'
                    ? {
                        ...n,
                        width: Math.max(DIFF_MONITOR_MIN_SIZE.width, Math.round(width)),
                        height: Math.max(DIFF_MONITOR_MIN_SIZE.height, Math.round(height)),
                      }
                    : n.kind === 'monitor.image'
                      ? {
                          ...n,
                          width: Math.max(IMAGE_MONITOR_MIN_SIZE.width, Math.round(width)),
                          height: Math.max(IMAGE_MONITOR_MIN_SIZE.height, Math.round(height)),
                        }
                      : n.kind === 'input'
                        ? {
                            ...n,
                            width: Math.max(INPUT_MIN_SIZE.width, Math.round(width)),
                            height: Math.max(INPUT_MIN_SIZE.height, Math.round(height)),
                          }
                        : n.kind === 'input.list'
                          ? {
                              ...n,
                              width: Math.max(LIST_INPUT_MIN_SIZE.width, Math.round(width)),
                              height: Math.max(LIST_INPUT_MIN_SIZE.height, Math.round(height)),
                            }
                          : n.kind === 'op' && n.op === TEMPLATE_OP
                            ? {
                                ...n,
                                width: Math.max(TEMPLATE_MIN_SIZE.width, Math.round(width)),
                                height: Math.max(TEMPLATE_MIN_SIZE.height, Math.round(height)),
                              }
                            : n
      ),
    }));
  },

  bringToFront(id) {
    const { zStack } = get();
    if (zStack[zStack.length - 1] === id) return;
    set({ zStack: [...zStack.filter(z => z !== id), id] });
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
    set(s => ({
      nodes: mapNode(s.nodes, id, n =>
        n.kind === 'op'
          ? { ...n, params: withParam(specOf(n.op), n.params, param, value) }
          : n.kind === 'chain' && n.definition.params.some(p => p.id === param)
            ? { ...n, params: { ...n.params, [param]: value } }
            : n
      ),
    }));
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
        paramShown({ params: fields }, p, node.params) &&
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
    const next = { ...node, ...patch };
    if (
      !insert &&
      next.text === node.text &&
      next.syntax === node.syntax &&
      next.mode === node.mode &&
      next.images === node.images
    )
      return false;

    let edges = sheet.edges;
    if (next.text !== node.text || next.syntax !== node.syntax) {
      const slots = reportMarkdown(next).names;
      const kept = keptSlotNames(reportMarkdown(node).names, slots, next.syntax === node.syntax);
      next.slots = slots.map(name => ({ name }));
      const ports = new Map([...kept].map(([to, from]) => [reportPortId(from), reportPortId(to)]));
      const updated = edges.flatMap(edge => {
        if (edge.to.node !== id) return [edge];
        const port = ports.get(edge.to.port);
        if (!port) return [];
        return port === edge.to.port ? [edge] : [{ ...edge, to: { ...edge.to, port } }];
      });
      if (updated.length !== edges.length || updated.some((edge, i) => edge !== edges[i]))
        edges = updated;
    }
    const nodes = mapNode(sheet.nodes, id, () => next);
    if (insert) {
      const to = { node: id, port: reportPortId(insert.name) };
      if (!canConnect({ ...sheet, nodes, edges }, insert.from, to)) return false;
      edges = connectEdge(edges, insert.from, to);
    }
    set({ nodes, edges });
    if (next.images !== node.images) {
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
    set(s => ({
      nodes: mapNode(s.nodes, id, n =>
        n.kind === 'input.number' || n.kind === 'input.list' ? ({ ...n, ...fields } as BmUiNode) : n
      ),
    }));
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
        edges = disconnectReceiver(edges, wire.pickedUp);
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
        const type =
          conv && carried && !passesThrough(conv) ? convertedType(carried, conv.op) : carried;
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
    const node = get().nodes.find(n => n.id === check);
    if (node?.kind !== 'monitor.check' || node.rows.length >= MAX_ROWS) return null;
    const used = new Set(node.rows.map(r => r.id));
    let k = node.rows.length + 1;
    while (used.has(`r${k}`)) k++;
    const id = `r${k}`;
    set(s => {
      const nodes = mapNode(s.nodes, check, n => {
        if (n.kind !== 'monitor.check') return n;
        const rows = [...n.rows];
        rows.splice(at ?? rows.length, 0, { id, ...row });
        return { ...n, rows };
      });
      return { nodes: tidyChecks(nodes, s.edges) };
    });
    return id;
  },

  updateCheckRow(check, row, patch) {
    if (!editable('updateCheckRow', check)) return;
    set(s => ({
      nodes: tidyChecks(
        mapNode(s.nodes, check, n =>
          n.kind === 'monitor.check'
            ? { ...n, rows: n.rows.map(r => (r.id === row ? { ...r, ...patch } : r)) }
            : n
        ),
        s.edges
      ),
    }));
  },

  removeCheckRow(check, row) {
    if (!editable('removeCheckRow', check)) return;
    set(s => ({
      nodes: tidyChecks(
        mapNode(s.nodes, check, n =>
          n.kind === 'monitor.check' ? { ...n, rows: n.rows.filter(r => r.id !== row) } : n
        ),
        s.edges
      ),
    }));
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
    const next = zoom === 'fit' ? 'fit' : Math.min(IMAGE_ZOOM_MAX, Math.max(1, Math.round(zoom)));
    set(s => ({
      nodes: mapNode(s.nodes, id, n =>
        n.kind === 'monitor.image' && n.zoom !== next ? { ...n, zoom: next } : n
      ),
    }));
  },

  setSaveTitle(id, title) {
    if (!editable('setSaveTitle', id)) return;
    set(s => ({
      nodes: mapNode(s.nodes, id, n =>
        n.kind === 'monitor.save' ? { ...n, title: title.trim() } : n
      ),
    }));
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
      nodes: mapNode(s.nodes, id, n => (n.kind === 'op' ? { ...n, advanced: shown } : n)),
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
    const edge = get().edges.find(e => canvasPortKey(e.to) === edgeKey);
    if (!edge) return null;
    const id = `n${get().nextId}`;
    set(s => ({
      nodes: [
        ...s.nodes,
        {
          id,
          x: Math.round(at.x - JUNCTION_SIZE / 2),
          y: Math.round(at.y - JUNCTION_SIZE / 2),
          kind: 'reroute',
          ...DEFAULT_JUNCTION_DIRECTIONS,
        } as RerouteNode,
      ],
      edges: [
        ...s.edges.filter(e => e !== edge),
        {
          from: edge.from,
          to: { node: id, port: 'in' },
          ...socketsOf({ fromTwin: edge.fromTwin }),
        },
        {
          from: { node: id, port: 'out' },
          to: edge.to,
          ...socketsOf({ toTwin: edge.toTwin }),
        },
      ],
      zStack: [...s.zStack, id],
      nextId: s.nextId + 1,
      selected: [id],
    }));
    return id;
  },

  setBypass(ids, on) {
    if (!editable('setBypass')) return;
    const change = new Set(ids);
    const nodes = get().nodes;
    // A chain instance keeps the flag on its document node
    const flag = (n: BmUiNode) =>
      n.kind === 'op' ? (n.bypass ?? false) : n.kind === 'chain' ? n.raw.bypass === true : on;
    // Nothing changes: the nodes stay the same array, so nothing marks the document
    if (!nodes.some(n => change.has(n.id) && flag(n) !== on)) return;
    set({
      nodes: nodes.map(n => {
        if (!change.has(n.id) || flag(n) === on) return n;
        if (n.kind === 'chain') {
          const { bypass: _was, ...raw } = n.raw;
          void _was;
          return { ...n, raw: on ? { ...raw, bypass: true } : raw };
        }
        if (n.kind !== 'op') return n;
        if (on) return { ...n, bypass: true };
        const { bypass: _off, ...rest } = n;
        void _off;
        return rest;
      }),
    });
  },

  setRepeat(ids, mode) {
    if (!editable('setRepeat')) return;
    const change = new Set(ids);
    const nodes = get().nodes;
    let changed = false;
    const next = nodes.map(n => {
      if ((n.kind !== 'op' && n.kind !== 'chain') || !change.has(n.id)) return n;
      if (mode === null) {
        if (!n.repeat) return n;
        changed = true;
        const { repeat: _off, ...rest } = n;
        void _off;
        return rest;
      }
      const merged: RepeatMode = { ...DEFAULT_REPEAT, ...n.repeat, ...mode };
      if (n.repeat && JSON.stringify(n.repeat) === JSON.stringify(merged)) return n;
      changed = true;
      return { ...n, repeat: merged };
    });
    // Nothing changes: the nodes stay the same array, so nothing marks the document
    if (changed) set({ nodes: next });
  },

  select(id, add) {
    const { selected } = get();
    if (!add) {
      if (selected.length !== 1 || selected[0] !== id) set({ selected: [id] });
    } else {
      set({
        selected: selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id],
      });
    }
    for (const fn of selectListeners) fn(get().selected);
  },

  clearSelection() {
    if (get().selected.length > 0) set({ selected: [] });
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
      nodes: sheet.nodes,
      edges: sheet.edges,
      viewport: sheet.viewport,
      hideSpeedNotes: sheet.hideSpeedNotes,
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
    // A Chain input's or output's first wire gives it its type
    const typed = firstWireTyped(get(), from, to);
    const state = typed ? { ...get(), nodes: typed } : get();
    if (!canConnect(state, from, to)) return false;
    set(s => {
      const edges = connectEdge(s.edges, from, to, sockets);
      const nodes = tidyChecks(typed ?? s.nodes, edges);
      return { edges, nodes: templateWired(s, { ...s, nodes, edges }, from, to) };
    });
    return true;
  },

  disconnect(to) {
    if (!editable('disconnect')) return;
    set(s => {
      const edges = disconnectReceiver(s.edges, to);
      return { edges, nodes: tidyChecks(s.nodes, edges) };
    });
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

/**
 * The user's own selections (a click on a node, a node chosen from elsewhere), each one even when
 * it selects what was selected: a selection restored by Undo, a load or an edit isn't one
 */
const selectListeners = new Set<(selected: readonly string[]) => void>();

export function onNodeSelect(fn: (selected: readonly string[]) => void): () => void {
  selectListeners.add(fn);
  return () => {
    selectListeners.delete(fn);
  };
}

export const useSheetStore = create<SheetState>()(withTreeWires(createSheet));

/**
 * A wire's converter goes when its types stop differing (converters.ts), whatever changed
 * them (a wire upstream, a bypass, a parameter, another sheet shown): after every change of the
 * nodes or the wires, so it comes back with its defaults when they differ again
 */
useSheetStore.subscribe((state, prev) => {
  if (state.nodes === prev.nodes && state.edges === prev.edges) return;
  const edges = tidyConverters(state.edges, e => neededConverter(state, e));
  if (edges !== state.edges) useSheetStore.setState({ edges });
});

/**
 * A reroute dissolved (`dissolveNodeEdges`): each wire that carries on keeps the sockets its
 * ends had, the source's from the wire into the dot, the receiver's from the wire out of it
 */
function keepDissolvedSockets(
  before: readonly BmEdge[],
  after: BmEdge[],
  rerouteId: string
): BmEdge[] {
  const incoming = before.find(e => e.to.node === rerouteId);
  return after.map(e => {
    if (before.includes(e)) return e;
    const outgoing = before.find(
      o => o.from.node === rerouteId && o.to.node === e.to.node && o.to.port === e.to.port
    );
    const sockets = socketsOf({ fromTwin: incoming?.fromTwin, toTwin: outgoing?.toTwin });
    return sockets.fromTwin || sockets.toTwin ? { ...e, ...sockets } : e;
  });
}

/**
 * The Check monitors' letters after a change: wired or used by a row, in the order they
 * came; the nodes array is kept when nothing changed
 */
function tidyChecks(nodes: BmUiNode[], edges: BmSheet['edges']): BmUiNode[] {
  let changed = false;
  const next = nodes.map(n => {
    if (n.kind !== 'monitor.check') return n;
    const inputs = tidyInputs(n, edges);
    if (inputs.length === n.inputs.length && inputs.every((l, i) => l === n.inputs[i])) return n;
    changed = true;
    return { ...n, inputs } as CheckMonitorNode;
  });
  return changed ? next : nodes;
}

/** The next node id of a sheet: past every `n<k>` it has */
export function nextNodeId(nodes: readonly BmUiNode[]): number {
  let next = 1;
  for (const n of nodes) {
    const m = /^n(\d+)$/.exec(n.id);
    if (m) next = Math.max(next, Number(m[1]) + 1);
  }
  return next;
}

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
  const { nodes, edges, chains } = useSheetStore.getState();
  return { nodes, edges, chains };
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

/** The sheet store's actions that change the sheet, by name (the edit guard tells them apart) */
export type SheetAction =
  | TreeEdit['action']
  | 'addCheckRow'
  | 'addNode'
  | 'addPin'
  | 'connect'
  | 'disconnect'
  | 'duplicateCheckRow'
  | 'moveCheckRow'
  | 'moveNode'
  | 'removeCheckRow'
  | 'removeNode'
  | 'removePin'
  | 'renameTemplateSlot'
  | 'resizeNode'
  | 'rotateReroutes'
  | 'setAdvanced'
  | 'setBoundary'
  | 'setBypass'
  | 'setBytesForm'
  | 'setConverterParam'
  | 'setEntropyView'
  | 'setImageZoom'
  | 'setDiffView'
  | 'setSaveTitle'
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
  | 'updateCheckRow'
  | 'updatePin';

/** A new Chain input's or output's fields: its port id, name and order (open-chain.ts) */
let boundaryMaker: (
  kind: 'chainInput' | 'chainOutput',
  nodes: readonly BmUiNode[]
) => ChainInputNodeDoc | ChainOutputNodeDoc | null = () => null;

export function setBoundaryMaker(fn: typeof boundaryMaker): void {
  boundaryMaker = fn;
}

function newBoundary(kind: 'chainInput' | 'chainOutput', nodes: readonly BmUiNode[]) {
  return boundaryMaker(kind, nodes);
}

/** A chain's version and those it holds into the document's chains (open-chain.ts); false: refused */
let chainBringer: (version: ChainDoc, uses: readonly ChainDoc[]) => boolean = () => true;

export function setChainBringer(fn: typeof chainBringer): void {
  chainBringer = fn;
}

/** What a chain's port may carry (bitsmixer-chains.md 1.1): no `any` */
/**
 * The node a picker entry makes, as the sheet holds it (no side effects): what `addNode` adds, and
 * what Quick add asks the ports of (`portsOf`), so both see one node. `source`: an Input's or List
 * input's, made by the caller. Null when it can't be made here (a Chain input or output with no
 * definition shown)
 */
export function newNodeOf(
  node: NewNode,
  {
    id,
    at,
    nodes,
    source = null,
  }: {
    id: string;
    at: { x: number; y: number };
    nodes: readonly BmUiNode[];
    source?: string | null;
  }
): BmUiNode | null {
  let created: BmUiNode;
  if (node.kind === 'op') {
    const spec = specOf(node.op);
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'op',
      op: node.op,
      params: { ...(spec ? defaultParams(spec) : {}), ...(node.params ?? {}) },
    };
  } else if (node.kind === 'file') {
    created = { id, x: at.x, y: at.y, kind: 'file', source: null };
  } else if (node.kind === 'input') {
    created = { id, x: at.x, y: at.y, kind: 'input', source: source ?? '' };
  } else if (node.kind === 'input.number') {
    created = { id, x: at.x, y: at.y, kind: 'input.number', text: '0', bits: 8, signed: false };
  } else if (node.kind === 'input.list') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'input.list',
      source: source ?? '',
      itemType: 'text',
      mark: 'dot',
      group: 'none',
      as: 'automatic',
    };
  } else if (node.kind === 'chainInput' || node.kind === 'chainOutput') {
    const raw = newBoundary(node.kind, nodes);
    if (!raw) return null;
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: node.kind,
      raw: { ...raw, id, x: at.x, y: at.y },
    } as BmUiNode;
  } else if (node.kind === 'chain') {
    const { version } = node;
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'chain',
      raw: {
        id,
        type: 'chain',
        x: at.x,
        y: at.y,
        chain: version.id,
        hash: version.hash,
        params: {},
      },
      definition: version,
      params: {},
    };
  } else if (node.kind === 'reroute') {
    created = { id, x: at.x, y: at.y, kind: 'reroute', ...DEFAULT_JUNCTION_DIRECTIONS };
  } else if (node.kind === 'monitor.text') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.text',
      ...TEXT_MONITOR_DEFAULT_SIZE,
      // A new view detects; a document's keeps the encoding it was saved with
      encoding: TEXT_AUTO,
    };
  } else if (node.kind === 'monitor.tree') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.tree',
      ...TREE_MONITOR_DEFAULT_SIZE,
      pins: [],
    };
  } else if (node.kind === 'tree') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'tree',
      ...TREE_NODE_DEFAULT_SIZE,
      rows: [{ id: TREE_ROOT, parent: null, kind: 'object' }],
    };
  } else if (node.kind === 'monitor.check') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.check',
      ...CHECK_MONITOR_DEFAULT_SIZE,
      inputs: [],
      rows: [],
    };
  } else if (node.kind === 'monitor.entropy') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.entropy',
      ...ENTROPY_MONITOR_DEFAULT_SIZE,
      blockSize: ENTROPY_BLOCK_DEFAULT,
      mode: 'entropy',
    };
  } else if (node.kind === 'monitor.report') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.report',
      ...DIFF_MONITOR_DEFAULT_SIZE,
      text: '',
      syntax: 'dollar',
      mode: 'split',
      slots: [],
      images: [],
    };
  } else if (node.kind === 'monitor.diff') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.diff',
      ...DIFF_MONITOR_DEFAULT_SIZE,
      ignoreWhitespace: false,
      ignoreCase: false,
      compareLineEndings: false,
    };
  } else if (node.kind === 'monitor.save') {
    created = { id, x: at.x, y: at.y, kind: 'monitor.save' };
  } else if (node.kind === 'monitor.image') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.image',
      ...IMAGE_MONITOR_DEFAULT_SIZE,
      zoom: 'fit',
    };
  } else if (node.kind === 'monitor.hex') {
    created = { id, x: at.x, y: at.y, kind: 'monitor.hex', ...HEX_MONITOR_DEFAULT_SIZE };
  } else {
    // Every kind a picker entry can make is made above: a new one fails to compile here
    const unmade: never = node;
    return unmade;
  }
  return created;
}

/** Whether a Chain input's or output's first wire can give it `type` (a port's value type) */
export function firstWireTypes(type: string): boolean {
  return PORT_TYPES.has(type);
}

const PORT_TYPES = new Set([
  'bytes',
  'text',
  'number',
  'bool',
  'record',
  'list<bytes>',
  'list<text>',
  'list<number>',
  'list<bool>',
]);

/**
 * The nodes with a Chain input's or output's type set from its first wire (the other end's type),
 * its values dropped where they don't fit it; null when this wire sets none
 */
function firstWireTyped(sheet: BmSheet, from: PortRef, to: PortRef): BmUiNode[] | null {
  const source = sheet.nodes.find(n => n.id === from.node);
  const receiver = sheet.nodes.find(n => n.id === to.node);
  let node: BmUiNode | undefined;
  let type: string | undefined;
  if (source?.kind === 'chainInput' && !sheet.edges.some(e => e.from.node === source.id)) {
    node = source;
    type = receiver ? portOf(receiver, to.port)?.type : undefined;
  } else if (
    receiver?.kind === 'chainOutput' &&
    !sheet.edges.some(e => e.to.node === receiver.id)
  ) {
    node = receiver;
    type = outputTypeOf(sheet, from);
  }
  if (!node || !type || !PORT_TYPES.has(type)) return null;
  if (node.kind !== 'chainInput' && node.kind !== 'chainOutput') return null;
  if (node.raw.valueType === type) return null;
  const raw = { ...node.raw, valueType: type } as Record<string, unknown>;
  for (const field of ['default', 'test']) {
    const value = raw[field] as Parameters<typeof constantFits>[1] | null | undefined;
    if (value && (type === 'record' || !constantFits(type as never, value))) delete raw[field];
  }
  const id = node.id;
  return sheet.nodes.map(n => (n.id === id ? ({ ...n, raw } as BmUiNode) : n));
}
