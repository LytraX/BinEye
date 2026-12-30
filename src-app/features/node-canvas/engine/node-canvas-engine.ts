import type { RefObject } from 'react';
import { wholePlace } from '@shared/domain/geometry';
import type { Rect } from '@shared/domain/placement';
import { clamp, spreadAroundTitle } from '@shared/domain/twin-places';
import {
  defaultPortAngle,
  getCurvedPath,
  getCurveMidpoint,
  twinAngle,
} from '@shared/domain/wire-curve';
import { ConnectionPointDefinition, PortType, twinPortId } from '@shared/domain/ports';
import { isLinux } from '@utils/system';

/**
 * A node canvas's geometry engine.
 *
 * World coordinates are the only real data: a connection dot's world position is its node's
 * position plus the dot's offset inside the node. Offsets are measured only when a node's layout
 * changes (ResizeObserver / port definition changes), never on drag, pan or zoom.
 *
 * The engine writes node transforms, line paths and the world transform straight to the DOM, so
 * dragging, panning and zooming never re-render React.
 */

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface PortLayout {
  hidden?: boolean;
  /** Offset from the node root's top-left corner, in CSS px (zoom independent) */
  x: number;
  y: number;
  /** Effective relative X (0-1), used to pick the curve direction */
  relX: number;
  /** The measured port's outward angle */
  angle: number;
  type: PortType;
  /** A twin socket (on the node's top or bottom edge), measured under `twinPortId` of its port */
  twin?: true;
}

export interface NodeLayout {
  width: number;
  height: number;
  /** Body (BaseNode) offset from the node root, in CSS px */
  bodyX: number;
  bodyY: number;
  ports: ReadonlyMap<string, PortLayout>;
  bundles?: readonly PortBundle[];
}

export interface PortBundle {
  id: string;
  y: number;
  ports: readonly string[];
}

export interface PortRef {
  nodeId: string;
  portId: string;
}

export interface WorldPort {
  nodeId: string;
  portId: string;
  x: number;
  y: number;
  relX: number;
  angle: number;
  type: PortType;
  twin?: true;
}

/** What a node's body asks of the engine besides its ports */
export interface NodeBodyOptions {
  /** Measure a twin socket for every port (`twinPortId`): the tool turned twins on */
  twins?: boolean;
  title?: HTMLElement | null;
  twinHitWidth?: number;
  /** The width of the header's buttons at each end, which the top twins leave free when they can */
  twinInset?: number;
  /** Resolve scrolling ports and their bundles from the same measurements as the wires. */
  layoutPorts?: (
    ports: Map<string, PortLayout>,
    anchor: (id: string) => { top: number; height: number } | undefined
  ) => readonly PortBundle[];
}

type AnchorRefs = Map<string, RefObject<HTMLElement | null>>;

interface NodeEntry {
  id: string;
  root: HTMLElement | null;
  body: HTMLElement | null;
  x: number;
  y: number;
  defs: ConnectionPointDefinition[];
  anchors: AnchorRefs | undefined;
  bodyOptions: NodeBodyOptions | undefined;
  layout: NodeLayout | null;
  observer: ResizeObserver | null;
  listeners: Set<() => void>;
  edges: Set<string>;
  /** A `placeNodeWithPortAt` still waiting for the node's first measurement */
  align: { portId: string; x: number; y: number } | null;
}

interface EdgeEntry {
  key: string;
  from: PortRef;
  to: PortRef;
  path: SVGPathElement;
  /** The invisible wide line a gesture on a thin wire is caught on, when it has one */
  hit?: SVGPathElement;
}

/** A frame's place, by its id: apart from the nodes' ids */
export type FrameRect = Rect & { id: string };

interface FrameEntry {
  root: HTMLElement;
  place: FrameRect;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 5;
/** A node's texts can be read from here on */
const READABLE_ZOOM = 0.5;
const VIEWPORT_COMMIT_DELAY = 200;
/** Between the sheet's edge and a header that is panned into view (px) */
const HEADER_MARGIN = 16;

const EMPTY_PORTS: ReadonlyMap<string, PortLayout> = new Map();

export class NodeCanvasEngine {
  private viewport: Viewport = { x: 0, y: 0, zoom: 1 };
  private pendingMeasurements = new Set<string>();
  private measurementFrame: number | null = null;
  private world: HTMLElement | null = null;
  private container: HTMLElement | null = null;
  private commitTimer: ReturnType<typeof setTimeout> | null = null;
  private restTimer: ReturnType<typeof setTimeout> | undefined;
  private viewportListeners = new Set<(viewport: Viewport) => void>();
  private layoutListeners = new Set<() => void>();
  private busy = false;
  private busyListeners = new Set<() => void>();

  private nodes = new Map<string, NodeEntry>();
  private edges = new Map<string, EdgeEntry>();
  private frames = new Map<string, FrameEntry>();
  /** Elements placed at an edge's middle (a wire's chip), by the edge's key */
  private edgeLabels = new Map<string, HTMLElement>();

  /** Called once a viewport gesture settles, to persist pan/zoom */
  onViewportCommit: ((viewport: Viewport) => void) | null = null;

  // --- Viewport ---

  attachContainer(el: HTMLElement | null) {
    this.container = el;
  }

  attachWorld(el: HTMLElement | null) {
    this.world = el;
    this.applyViewport();
  }

  getViewport(): Viewport {
    return this.viewport;
  }

  /**
   * Set the live viewport. `commit: false` is for changes coming from the store (sheet switch,
   * restored state) that must not be written back.
   */
  setViewport(viewport: Viewport, { commit = true }: { commit?: boolean } = {}) {
    const zoom = clamp(viewport.zoom, MIN_ZOOM, MAX_ZOOM);
    const next = { x: viewport.x, y: viewport.y, zoom };
    const current = this.viewport;

    if (next.x === current.x && next.y === current.y && next.zoom === current.zoom) {
      return;
    }

    this.viewport = next;
    this.applyViewport();
    if (isLinux) this.layerWhileMoving();
    this.viewportListeners.forEach(listener => listener(next));

    if (commit) {
      this.scheduleViewportCommit();
    }
  }

  /** Zoom by `factor` keeping the world point under the given client position fixed */
  zoomAt(factor: number, clientX: number, clientY: number) {
    const rect = this.container?.getBoundingClientRect();
    if (!rect) return;

    const { x, y, zoom } = this.viewport;
    let newZoom = clamp(zoom * factor, MIN_ZOOM, MAX_ZOOM);

    // Stop at 100% when crossing it
    if ((zoom < 1 && newZoom > 1) || (zoom > 1 && newZoom < 1)) {
      newZoom = 1;
    }
    if (newZoom === zoom) return;

    const mx = clientX - rect.left;
    const my = clientY - rect.top;

    this.setViewport({
      x: mx - (mx - x) * (newZoom / zoom),
      y: my - (my - y) * (newZoom / zoom),
      zoom: newZoom,
    });
  }

  resetViewport() {
    this.setViewport({ x: 0, y: 0, zoom: 1 });
  }

  /** Fit all nodes and frames inside the container, or the nodes of `nodes` */
  fitToContent({
    padding = 60,
    maxZoom = 2,
    nodes,
  }: { padding?: number; maxZoom?: number; nodes?: readonly string[] } = {}) {
    const bounds = this.getContentBounds(nodes);
    const rect = this.container?.getBoundingClientRect();
    if (!bounds || !rect || rect.width === 0 || rect.height === 0) return;

    const contentWidth = bounds.maxX - bounds.minX + padding * 2;
    const contentHeight = bounds.maxY - bounds.minY + padding * 2;
    const zoom = clamp(
      Math.min(rect.width / contentWidth, rect.height / contentHeight, maxZoom),
      MIN_ZOOM,
      MAX_ZOOM
    );
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;

    this.setViewport({
      x: rect.width / 2 - centerX * zoom,
      y: rect.height / 2 - centerY * zoom,
      zoom,
    });
  }

  /** The same for some nodes, where they aren't seen whole already and large enough to read */
  fitToNodes(nodes: readonly string[], padding: number): void {
    const bounds = this.getContentBounds(nodes);
    const rect = this.getContainerRect();
    if (!bounds || !rect) return;
    const { x, y, zoom } = this.viewport;
    const seen =
      bounds.minX * zoom + x >= 0 &&
      bounds.minY * zoom + y >= 0 &&
      bounds.maxX * zoom + x <= rect.width &&
      bounds.maxY * zoom + y <= rect.height;
    if (!seen || zoom < READABLE_ZOOM) this.fitToContent({ padding, maxZoom: 1, nodes });
  }

  screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.container?.getBoundingClientRect();
    const left = rect?.left ?? 0;
    const top = rect?.top ?? 0;
    const { x, y, zoom } = this.viewport;
    return { x: (clientX - left - x) / zoom, y: (clientY - top - y) / zoom };
  }

  revealNodes(ids: readonly string[]): void {
    const rect = this.getContainerRect();
    const { x, y, zoom } = this.getViewport();
    const nodes = ids.flatMap(id => {
      const node = this.getNodeRect(id);
      return node ? [node] : [];
    });
    if (
      !rect ||
      !nodes.length ||
      nodes.some(
        node =>
          (node.x + node.width) * zoom + x >= 0 &&
          (node.y + node.height) * zoom + y >= 0 &&
          node.x * zoom + x <= rect.width &&
          node.y * zoom + y <= rect.height
      )
    )
      return;
    const first = nodes[0];
    this.setViewport({
      x: rect.width / 2 - (first.x + first.width / 2) * zoom,
      y: rect.height / 2 - (first.y + first.height / 2) * zoom,
      zoom,
    });
  }

  /** Pan down, only as far as it takes, when a node's header is above the visible sheet */
  revealHeader(id: string): void {
    const node = this.getNodeRect(id);
    if (!node) return;
    const { x, y, zoom } = this.viewport;
    const top = node.y * zoom;
    if (top + y < 0) this.setViewport({ x, y: HEADER_MARGIN - top, zoom });
  }

  /** Pan only as far as it takes to show an element of the sheet, its top left corner before the rest */
  revealElement(element: Element): void {
    const rect = this.getContainerRect();
    if (!rect) return;
    const at = element.getBoundingClientRect();
    const { width, height } = at;
    this.panTo({ x: at.left - rect.left, y: at.top - rect.top, width, height }, rect);
  }

  /** The same for a place on the sheet: all of it where the view has the room, else its `start` */
  revealPlace(whole: Rect, start: Rect): void {
    const view = this.getContainerRect();
    if (!view) return;
    const { x, y, zoom } = this.viewport;
    const room = 2 * HEADER_MARGIN;
    const fits =
      whole.width * zoom + room <= view.width && whole.height * zoom + room <= view.height;
    const at = fits ? whole : start;
    this.panTo(
      { x: at.x * zoom + x, y: at.y * zoom + y, width: at.width * zoom, height: at.height * zoom },
      view
    );
  }

  /** `at`: in the view's own pixels */
  private panTo(at: Rect, view: DOMRect): void {
    /** How far one side must move, `from` and `to` in the sheet's `size` */
    const by = (from: number, to: number, size: number): number => {
      if (from >= 0 && to <= size) return 0;
      const least = HEADER_MARGIN - from;
      return from < 0 ? least : Math.max(least, size - HEADER_MARGIN - to);
    };
    const x = by(at.x, at.x + at.width, view.width);
    const y = by(at.y, at.y + at.height, view.height);
    if (x === 0 && y === 0) return;
    const now = this.viewport;
    this.setViewport({ x: now.x + x, y: now.y + y, zoom: now.zoom });
  }

  getContainerRect(): DOMRect | null {
    return this.container?.getBoundingClientRect() ?? null;
  }

  /** The sheet's container element: export reads the shown sheet's DOM inside it */
  getContainer(): HTMLElement | null {
    return this.container;
  }

  subscribeViewport(listener: (viewport: Viewport) => void): () => void {
    this.viewportListeners.add(listener);
    return () => this.viewportListeners.delete(listener);
  }

  /** A drag of nodes, a wire or a selection box is under way */
  readonly isBusy = (): boolean => this.busy;

  setBusy(busy: boolean): void {
    if (busy === this.busy) return;
    this.busy = busy;
    for (const listener of this.busyListeners) listener();
  }

  readonly subscribeBusy = (listener: () => void): (() => void) => {
    this.busyListeners.add(listener);
    return () => this.busyListeners.delete(listener);
  };

  /**
   * Cancel a pending viewport commit and return the viewport it would have committed. Used on
   * sheet switch so the old sheet's viewport is not written to the new sheet.
   */
  takePendingViewportCommit(): Viewport | null {
    if (this.commitTimer === null) return null;
    clearTimeout(this.commitTimer);
    this.commitTimer = null;
    return this.viewport;
  }

  /** Flush any pending viewport commit right away (e.g. before unmount) */
  flushViewportCommit() {
    if (this.commitTimer === null) return;
    clearTimeout(this.commitTimer);
    this.commitTimer = null;
    this.onViewportCommit?.(this.viewport);
  }

  private applyViewport() {
    if (!this.world) return;
    const { x, y, zoom } = this.viewport;
    this.world.style.setProperty('--node-canvas-zoom', String(zoom));
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
  }

  /**
   * WebKitGTK draws all the sheet again for each step of a pan or a zoom, unless it's a layer; and
   * a layer is drawn at 100 % and enlarged, which blurs its text. So it's one only while it moves
   */
  private layerWhileMoving() {
    this.world?.style.setProperty('will-change', 'transform');
    clearTimeout(this.restTimer);
    this.restTimer = setTimeout(
      () => this.world?.style.removeProperty('will-change'),
      VIEWPORT_COMMIT_DELAY
    );
  }

  private scheduleViewportCommit() {
    if (this.commitTimer !== null) {
      clearTimeout(this.commitTimer);
    }
    this.commitTimer = setTimeout(() => {
      this.commitTimer = null;
      this.onViewportCommit?.(this.viewport);
    }, VIEWPORT_COMMIT_DELAY);
  }

  // --- Nodes ---

  /** Attach a node's root element. The engine owns its `transform`. */
  attachNode(id: string, root: HTMLElement): () => void {
    const entry = this.ensureNode(id);
    entry.root = root;
    this.applyNodePosition(entry);
    this.observeNode(entry);
    this.measureAttachedNode(entry);

    return () => {
      if (entry.root !== root) return;
      entry.root = null;
      this.observeNode(entry);
      this.maybeDropNode(entry);
    };
  }

  /** Attach a node's body element, its port definitions and anchor elements */
  attachNodeBody(
    id: string,
    body: HTMLElement,
    defs: ConnectionPointDefinition[],
    anchors?: AnchorRefs,
    options?: NodeBodyOptions
  ): () => void {
    const entry = this.ensureNode(id);
    entry.body = body;
    entry.defs = defs;
    entry.anchors = anchors;
    entry.bodyOptions = options;
    this.observeNode(entry);
    this.measureAttachedNode(entry);

    return () => {
      if (entry.body !== body) return;
      entry.body = null;
      entry.defs = [];
      entry.anchors = undefined;
      entry.bodyOptions = undefined;
      this.observeNode(entry);
      this.maybeDropNode(entry);
    };
  }

  setNodePosition(id: string, x: number, y: number) {
    const entry = this.ensureNode(id);
    if (!this.placeNode(entry, x, y)) return;
    this.updateNodeEdges(entry);
    this.layoutListeners.forEach(listener => listener());
  }

  /** Several nodes at once: a wire between two of them is drawn once, and the minimap told once */
  setNodePositions(places: readonly { id: string; x: number; y: number }[]) {
    const wires = new Set<EdgeEntry>();
    let moved = false;
    for (const { id, x, y } of places) {
      const entry = this.nodes.get(id);
      if (!entry || !this.placeNode(entry, x, y)) continue;
      moved = true;
      for (const key of entry.edges) {
        const edge = this.edges.get(key);
        if (edge) wires.add(edge);
      }
    }
    if (!moved) return;
    wires.forEach(edge => this.updateEdge(edge));
    this.layoutListeners.forEach(listener => listener());
  }

  /** False: it is there already */
  private placeNode(entry: NodeEntry, x: number, y: number): boolean {
    // A position set by hand (a drag, a move) cancels a place still waiting for measurement
    entry.align = null;
    if (entry.x === x && entry.y === y) return false;
    entry.x = x;
    entry.y = y;
    this.applyNodePosition(entry);
    return true;
  }

  getNodePosition(id: string): { x: number; y: number } | null {
    const entry = this.nodes.get(id);
    return entry ? { x: entry.x, y: entry.y } : null;
  }

  /** Whether a `placeNodeWithPortAt` for this node still waits for its first measurement */
  alignPending(id: string): boolean {
    return this.nodes.get(id)?.align != null;
  }

  getNodeLayout(id: string): NodeLayout | null {
    return this.nodes.get(id)?.layout ?? null;
  }

  /** Node rectangle in world coordinates, or null when it hasn't been measured yet */
  getNodeRect(id: string): { x: number; y: number; width: number; height: number } | null {
    const entry = this.nodes.get(id);
    if (!entry?.layout) return null;
    return { x: entry.x, y: entry.y, width: entry.layout.width, height: entry.layout.height };
  }

  /** The places of the nodes measured, by id */
  getNodeRects(): Map<string, Rect> {
    const rects = new Map<string, Rect>();
    for (const id of this.nodes.keys()) {
      const rect = this.getNodeRect(id);
      if (rect) rects.set(id, rect);
    }
    return rects;
  }

  subscribeNode(id: string, listener: () => void): () => void {
    const entry = this.ensureNode(id);
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      this.maybeDropNode(entry);
    };
  }

  /** Notified whenever any node or frame moves, or a node re-measures (minimap) */
  subscribeLayout(listener: () => void): () => void {
    this.layoutListeners.add(listener);
    return () => this.layoutListeners.delete(listener);
  }

  // --- Frames ---

  /** Attach a frame's element. The engine owns its `transform` and its size: `setFramePlaces` */
  attachFrame(id: string, root: HTMLElement): () => void {
    const entry: FrameEntry = { root, place: { id, x: 0, y: 0, width: 0, height: 0 } };
    this.frames.set(id, entry);

    return () => {
      if (this.frames.get(id) !== entry) return;
      this.frames.delete(id);
      this.layoutListeners.forEach(listener => listener());
    };
  }

  /** Places the frames that are drawn; the others of `places` are left out */
  setFramePlaces(places: readonly FrameRect[]): void {
    let changed = false;
    for (const place of places) {
      const entry = this.frames.get(place.id);
      if (!entry) continue;
      const { x, y, width, height } = entry.place;
      if (x === place.x && y === place.y && width === place.width && height === place.height)
        continue;
      changed = true;
      entry.place = place;
      this.applyFramePlace(entry);
    }
    if (changed) this.layoutListeners.forEach(listener => listener());
  }

  /** The frames drawn, where they are now */
  getFrameRects(): FrameRect[] {
    return [...this.frames.values()].map(entry => entry.place);
  }

  private applyFramePlace({ root, place }: FrameEntry) {
    root.style.transform = `translate(${place.x}px, ${place.y}px)`;
    root.style.width = `${place.width}px`;
    root.style.height = `${place.height}px`;
  }

  getPortWorld(nodeId: string, portId: string): WorldPort | null {
    const entry = this.nodes.get(nodeId);
    const port = entry?.layout?.ports.get(portId);
    if (!entry || !port) return null;
    return {
      nodeId,
      portId,
      x: entry.x + port.x,
      y: entry.y + port.y,
      relX: port.relX,
      angle: port.angle,
      type: port.type,
      ...(port.twin ? { twin: true as const } : {}),
    };
  }

  /** All measured ports in world coordinates */
  getWorldPorts(): WorldPort[] {
    const result: WorldPort[] = [];
    this.nodes.forEach(entry => {
      entry.layout?.ports.forEach((port, portId) => {
        if (port.hidden) return;
        result.push({
          nodeId: entry.id,
          portId,
          x: entry.x + port.x,
          y: entry.y + port.y,
          relX: port.relX,
          angle: port.angle,
          type: port.type,
          ...(port.twin ? { twin: true as const } : {}),
        });
      });
    });
    return result;
  }

  /**
   * The node nearest `point` whose rectangle, grown by `reach` on every side, holds it (`except`
   * left out); `null` when none does. World coordinates
   */
  nodeNear(point: { x: number; y: number }, reach: number, except?: string): string | null {
    let best: string | null = null;
    let bestDistance = Infinity;
    this.nodes.forEach(entry => {
      if (!entry.root || !entry.layout || entry.id === except) return;
      const dx = Math.max(entry.x - point.x, 0, point.x - (entry.x + entry.layout.width));
      const dy = Math.max(entry.y - point.y, 0, point.y - (entry.y + entry.layout.height));
      if (dx > reach || dy > reach) return;
      const distance = Math.hypot(dx, dy);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = entry.id;
      }
    });
    return best;
  }

  /** Set (a string) or remove (`null`) an attribute on a node's root element */
  setNodeAttribute(id: string, name: string, value: string | null) {
    const root = this.nodes.get(id)?.root;
    if (!root) return;
    if (value === null) root.removeAttribute(name);
    else root.setAttribute(name, value);
  }

  /** The bounds of the nodes and frames, or of `nodes` alone */
  getContentBounds(
    nodes?: readonly string[]
  ): { minX: number; minY: number; maxX: number; maxY: number } | null {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const take = (x: number, y: number, width: number, height: number) => {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + width);
      maxY = Math.max(maxY, y + height);
    };

    this.nodes.forEach(entry => {
      if (!entry.root || (nodes && !nodes.includes(entry.id))) return;
      take(entry.x, entry.y, entry.layout?.width ?? 0, entry.layout?.height ?? 0);
    });
    if (!nodes) {
      for (const { x, y, width, height } of this.getFrameRects()) take(x, y, width, height);
    }

    return minX === Infinity ? null : { minX, minY, maxX, maxY };
  }

  /**
   * Measure node size and port offsets. Uses the on-screen/layout size ratio of the node root as
   * the scale, so any ancestor transform (zoom, drag) cancels out.
   */
  measureNode(id: string) {
    const entry = this.nodes.get(id);
    const root = entry?.root;
    if (!entry || !root) return;

    const width = root.offsetWidth;
    const height = root.offsetHeight;

    // Hidden (inactive sheet tab): keep the last layout, the observer re-measures when shown
    if (width === 0 || height === 0) return;

    const rootRect = root.getBoundingClientRect();
    const scale = rootRect.width / width || 1;
    const local = (rect: DOMRect) => ({
      left: (rect.left - rootRect.left) / scale,
      top: (rect.top - rootRect.top) / scale,
      width: rect.width / scale,
      height: rect.height / scale,
    });

    const body = entry.body ? local(entry.body.getBoundingClientRect()) : null;
    const ports = new Map<string, PortLayout>();
    const measured = new Map<string, ReturnType<typeof local>>();
    const readAnchor = (id: string) => {
      const known = measured.get(id);
      if (known) return known;
      const el = entry.anchors?.get(id)?.current;
      if (!el) return;
      const rect = local(el.getBoundingClientRect());
      measured.set(id, rect);
      return rect;
    };

    if (body) {
      for (const def of entry.defs) {
        const fx = def.x < 0 ? 1 + def.x : def.x;
        const fy = def.y < 0 ? 1 + def.y : def.y;
        let x = body.left + fx * body.width;
        let y = body.top + fy * body.height;

        const anchorEl =
          def.positionMode === 'anchor' && def.anchorId ? readAnchor(def.anchorId) : null;

        const bounds = def.anchorBoundsId ? entry.anchors?.get(def.anchorBoundsId)?.current : null;
        if (anchorEl) {
          const anchor = anchorEl;

          if (def.anchorAlign) {
            x =
              def.anchorAlign === 'left'
                ? anchor.left
                : def.anchorAlign === 'right'
                  ? anchor.left + anchor.width
                  : anchor.left + anchor.width / 2;
          }

          if (def.anchorVerticalAlign) {
            y =
              def.anchorVerticalAlign === 'top'
                ? anchor.top
                : def.anchorVerticalAlign === 'bottom'
                  ? anchor.top + anchor.height
                  : anchor.top + anchor.height / 2;
          }
        } else if (bounds && def.anchorFallbackToBounds) {
          const viewport = local(bounds.getBoundingClientRect());
          y = viewport.top + viewport.height / 2;
        }
        if (anchorEl || def.anchorFallbackToBounds) {
          x += def.anchorOffset?.x ?? 0;
          y += def.anchorOffset?.y ?? 0;
        }
        if (bounds) {
          const viewport = local(bounds.getBoundingClientRect());
          const inset = Math.min(7, viewport.height / 2);
          y = Math.max(viewport.top + inset, Math.min(viewport.top + viewport.height - inset, y));
        }

        ports.set(def.id, {
          hidden: def.hidden,
          x,
          y,
          relX: fx,
          angle: def.angle ?? defaultPortAngle(fx),
          type: def.type,
        });
      }
    }

    if (body && entry.bodyOptions?.twins) {
      const { title, twinHitWidth = 18, twinInset } = entry.bodyOptions;
      // The bottom edge where it is drawn: a fractional height, not `offsetHeight`'s whole pixels
      measureTwins(
        ports,
        entry.defs,
        body.left,
        body.width,
        rootRect.height / scale,
        title ? local(title.getBoundingClientRect()) : null,
        twinHitWidth,
        twinInset
      );
    }

    const bundles = entry.bodyOptions?.layoutPorts?.(ports, readAnchor);
    const next: NodeLayout = {
      width,
      height,
      bodyX: body?.left ?? 0,
      bodyY: body?.top ?? 0,
      ports: ports.size > 0 ? ports : EMPTY_PORTS,
      ...(bundles?.length && { bundles }),
    };

    if (entry.layout && layoutsEqual(entry.layout, next)) {
      this.applyPendingAlign(entry);
      return;
    }

    entry.layout = next;
    this.applyPendingAlign(entry);
    this.updateNodeEdges(entry);
    entry.listeners.forEach(listener => listener());
    this.layoutListeners.forEach(listener => listener());
  }

  scheduleNodeMeasurement(id: string) {
    this.pendingMeasurements.add(id);
    if (this.measurementFrame !== null) return;
    this.measurementFrame = requestAnimationFrame(() => {
      this.measurementFrame = null;
      const pending = this.pendingMeasurements;
      this.pendingMeasurements = new Set();
      for (const node of pending) this.measureNode(node);
    });
  }

  /** Measures every node now: where the window draws no frames, nothing else says a size changed */
  measureAll(): void {
    for (const id of [...this.nodes.keys()]) this.measureNode(id);
  }

  private measureAttachedNode(entry: NodeEntry) {
    if (entry.bodyOptions?.layoutPorts) this.scheduleNodeMeasurement(entry.id);
    else this.measureNode(entry.id);
  }

  /**
   * Move the node so its `portId` sits at a world point (drop-to-add lands the wired port on the
   * drop point), as near as a node on whole pixels comes. While the node hasn't been measured, the
   * place is kept and applied at its first measurement; a position set by hand cancels it.
   */
  placeNodeWithPortAt(nodeId: string, portId: string, at: { x: number; y: number }) {
    const entry = this.ensureNode(nodeId);
    const port = entry.layout?.ports.get(portId);
    if (!port) {
      entry.align = { portId, x: at.x, y: at.y };
      return;
    }
    entry.align = null;
    const { x, y } = wholePlace({ x: at.x - port.x, y: at.y - port.y });
    this.setNodePosition(nodeId, x, y);
  }

  private applyPendingAlign(entry: NodeEntry) {
    const align = entry.align;
    if (!align) return;
    const port = entry.layout?.ports.get(align.portId);
    if (!port) return;
    entry.align = null;
    const { x, y } = wholePlace({ x: align.x - port.x, y: align.y - port.y });
    if (entry.x === x && entry.y === y) return;
    entry.x = x;
    entry.y = y;
    this.applyNodePosition(entry);
    this.layoutListeners.forEach(listener => listener());
  }

  private ensureNode(id: string): NodeEntry {
    let entry = this.nodes.get(id);
    if (!entry) {
      entry = {
        id,
        root: null,
        body: null,
        x: 0,
        y: 0,
        defs: [],
        anchors: undefined,
        bodyOptions: undefined,
        layout: null,
        observer: null,
        listeners: new Set(),
        edges: new Set(),
        align: null,
      };
      this.nodes.set(id, entry);
    }
    return entry;
  }

  private maybeDropNode(entry: NodeEntry) {
    if (!entry.root && !entry.body && entry.listeners.size === 0 && entry.edges.size === 0) {
      entry.observer?.disconnect();
      this.nodes.delete(entry.id);
      this.layoutListeners.forEach(listener => listener());
    }
  }

  private applyNodePosition(entry: NodeEntry) {
    if (entry.root) {
      entry.root.style.transform = `translate(${entry.x}px, ${entry.y}px)`;
    }
  }

  private observeNode(entry: NodeEntry) {
    entry.observer?.disconnect();
    entry.observer = null;

    if (!entry.root || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => this.measureAttachedNode(entry));
    observer.observe(entry.root);
    if (entry.body) {
      observer.observe(entry.body);
    }
    if (entry.bodyOptions?.title) {
      observer.observe(entry.bodyOptions.title);
    }
    entry.anchors?.forEach(ref => {
      if (ref.current) {
        observer.observe(ref.current);
      }
    });
    // A row can move the anchors below it when its own size changes, even without a port.
    entry.body
      ?.querySelectorAll('[data-node-canvas-layout-row]')
      .forEach(row => observer.observe(row));
    entry.observer = observer;
  }

  // --- Edges ---

  attachEdge(
    key: string,
    from: PortRef,
    to: PortRef,
    path: SVGPathElement,
    hit?: SVGPathElement
  ): () => void {
    this.detachEdge(key);

    const edge: EdgeEntry = { key, from, to, path, ...(hit ? { hit } : {}) };
    this.edges.set(key, edge);
    this.ensureNode(from.nodeId).edges.add(key);
    this.ensureNode(to.nodeId).edges.add(key);
    this.updateEdge(edge);

    return () => {
      if (this.edges.get(key) === edge) {
        this.detachEdge(key);
      }
    };
  }

  /**
   * Place `el` at the middle of the edge `key` (its top-left there; the element centres itself),
   * now and whenever the edge moves
   */
  attachEdgeLabel(key: string, el: HTMLElement): () => void {
    this.edgeLabels.set(key, el);
    const edge = this.edges.get(key);
    if (edge) this.updateEdge(edge);
    return () => {
      if (this.edgeLabels.get(key) === el) this.edgeLabels.delete(key);
    };
  }

  /** The lines drawn whose two ends are both among these nodes, by their keys */
  edgesAmong(nodes: ReadonlySet<string>): Map<string, SVGPathElement> {
    const among = new Map<string, SVGPathElement>();
    for (const { key, from, to, path } of this.edges.values())
      if (nodes.has(from.nodeId) && nodes.has(to.nodeId)) among.set(key, path);
    return among;
  }

  /** Curved path from a port to an arbitrary world point (connection preview) */
  getPathToPoint(from: PortRef, point: { x: number; y: number }): string | null {
    const start = this.getPortWorld(from.nodeId, from.portId);
    if (!start) return null;
    return getCurvedPath(
      { x: start.x, y: start.y, relativeX: start.relX, angle: start.angle, twin: start.twin },
      point
    );
  }

  private detachEdge(key: string) {
    const edge = this.edges.get(key);
    if (!edge) return;
    this.edges.delete(key);

    for (const nodeId of [edge.from.nodeId, edge.to.nodeId]) {
      const entry = this.nodes.get(nodeId);
      if (entry) {
        entry.edges.delete(key);
        this.maybeDropNode(entry);
      }
    }
  }

  private updateNodeEdges(entry: NodeEntry) {
    entry.edges.forEach(key => {
      const edge = this.edges.get(key);
      if (edge) {
        this.updateEdge(edge);
      }
    });
  }

  private updateEdge(edge: EdgeEntry) {
    const from = this.getPortWorld(edge.from.nodeId, edge.from.portId);
    const to = this.getPortWorld(edge.to.nodeId, edge.to.portId);

    const label = this.edgeLabels.get(edge.key);
    if (!from || !to) {
      edge.path.setAttribute('d', '');
      if (label) label.style.visibility = 'hidden';
      return;
    }

    const a = { x: from.x, y: from.y, relativeX: from.relX, angle: from.angle, twin: from.twin };
    const b = { x: to.x, y: to.y, relativeX: to.relX, angle: to.angle, twin: to.twin };
    const d = getCurvedPath(a, b);
    edge.path.setAttribute('d', d);
    edge.hit?.setAttribute('d', d);
    if (label) {
      const mid = getCurveMidpoint(a, b);
      label.style.transform = `translate(${mid.x}px, ${mid.y}px)`;
      label.style.visibility = '';
    }
  }

  destroy() {
    if (this.measurementFrame !== null) cancelAnimationFrame(this.measurementFrame);
    this.measurementFrame = null;
    this.pendingMeasurements.clear();
    this.flushViewportCommit();
    this.nodes.forEach(entry => entry.observer?.disconnect());
    this.nodes.clear();
    this.edges.clear();
    this.edgeLabels.clear();
    this.viewportListeners.clear();
    this.layoutListeners.clear();
  }
}

/**
 * The twin sockets of a node's ports, added to `ports`: the inputs' on the node's top edge, the
 * outputs' on its bottom edge. Each edge follows the rows' order (top to bottom).
 */
function measureTwins(
  ports: Map<string, PortLayout>,
  defs: readonly ConnectionPointDefinition[],
  bodyLeft: number,
  bodyWidth: number,
  height: number,
  title: { left: number; width: number } | null,
  hitWidth: number,
  inset = 0
) {
  for (const type of ['receiver', 'transmitter'] as const) {
    const side = defs
      .map((def, index) => ({ def, index, port: ports.get(def.id) }))
      .filter(
        (item): item is { def: ConnectionPointDefinition; index: number; port: PortLayout } =>
          item.def.type === type && item.port !== undefined
      )
      .sort((a, b) => a.port.y - b.port.y || a.index - b.index);
    const topPositions =
      type === 'receiver' && title && side.length > 0
        ? spreadAroundTitle(
            side.length,
            bodyWidth,
            title.left - bodyLeft,
            title.width,
            hitWidth,
            inset
          )
        : null;
    side.forEach(({ def }, i) => {
      const x = topPositions?.[i] ?? (bodyWidth * (i + 1)) / (side.length + 1);
      ports.set(twinPortId(def.id), {
        x: bodyLeft + x,
        y: type === 'receiver' ? 0 : height,
        relX: topPositions ? x / bodyWidth : (i + 1) / (side.length + 1),
        angle: twinAngle(type),
        type,
        twin: true,
      });
    });
  }
}

const EPSILON = 0.01;

function layoutsEqual(a: NodeLayout, b: NodeLayout): boolean {
  if (
    Math.abs(a.width - b.width) > EPSILON ||
    Math.abs(a.height - b.height) > EPSILON ||
    Math.abs(a.bodyX - b.bodyX) > EPSILON ||
    Math.abs(a.bodyY - b.bodyY) > EPSILON ||
    a.ports.size !== b.ports.size
  ) {
    return false;
  }

  for (const [id, port] of a.ports) {
    const other = b.ports.get(id);
    if (
      !other ||
      Math.abs(port.x - other.x) > EPSILON ||
      Math.abs(port.y - other.y) > EPSILON ||
      port.relX !== other.relX ||
      port.angle !== other.angle ||
      port.type !== other.type ||
      port.hidden !== other.hidden ||
      port.twin !== other.twin
    ) {
      return false;
    }
  }

  return (
    (a.bundles?.length ?? 0) === (b.bundles?.length ?? 0) &&
    (a.bundles?.every((bundle, i) => {
      const other = b.bundles?.[i];
      return (
        other &&
        bundle.id === other.id &&
        Math.abs(bundle.y - other.y) <= EPSILON &&
        bundle.ports.length === other.ports.length &&
        bundle.ports.every((port, p) => port === other.ports[p])
      );
    }) ??
      true)
  );
}
