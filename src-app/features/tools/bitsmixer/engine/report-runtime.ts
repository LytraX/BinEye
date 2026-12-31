import { create } from 'zustand';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmChain, BmGraph, BmInputValue, BmNode } from '@shared/tools/bitsmixer/client/types';
import { definitionOfProjection } from '@shared/tools/bitsmixer/projection';
import { reportMarkdown, reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import {
  readReportView,
  reportViewId,
} from '@shared/tools/bitsmixer/projection/report-view-options';
import type { BmSheet, ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { InlineDataDoc } from '@shared/format/bitsmixer/schema';
import { liftedPorts, wiredSource, wireEmpty } from '@shared/tools/bitsmixer/edit/wires';
import { edgeTo } from '@shared/tools/bitsmixer/projection/lookup';
import type { ValueFacts } from '@shared/tools/bitsmixer/projection/ports';
import { walkDeep, type DeepWalk } from '@shared/utils/deep-walk';
import { isRuntimeSource, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { colouredReportParts, reportHtml } from '@shared/tools/bitsmixer/report/export';
import { readReportViewExport } from '@shared/tools/bitsmixer/report/view-export';
// Loads the Tree view's styles with the engine, before the nodes' components, as their cascade needs
import '../features/tree/tree-view/row-text';
import {
  renderReport,
  type ReportValue,
  type ReportValues,
} from '@shared/tools/bitsmixer/report/render';
import {
  readReportSlot,
  reportNoValue,
  reportReadError,
  type ReportSlotSource,
} from '@shared/tools/bitsmixer/report/values';
import { canvasPictures } from '../features/report/report-pictures';
import { formatText, readReportImage } from '../features/report/report-probe';
import { graphValueHash } from './value-keys';

type Ref = Extract<BmInputValue, { content: unknown }>;
interface Scope {
  path: string;
  sheet: BmSheet;
  nodes: BmChain['nodes'];
  wires: NonNullable<BmGraph['wires']>;
  sources: ReadonlyMap<string, SourceRuntime | InlineDataDoc>;
  parent?: { scope: Scope; id: string; instance: Extract<BmNode, { type: 'chain' }> };
  children: Map<
    string,
    { scope: Scope; chain: BmChain; instance: Extract<BmNode, { type: 'chain' }> }
  >;
  reports: Map<string, Entry>;
  incoming: Map<string, NonNullable<BmGraph['wires']>>;
  grouped?: boolean;
}

type Waiting = Extract<ReportValue, { kind: 'waiting' }>;

interface Cell {
  key: string;
  value: ReportValue;
  read: (client: BmClient, signal: AbortSignal) => Promise<ReportValue>;
  source?: string;
  pendingValue?: Waiting;
  /** What stands in the value's place while what it reads is cancelled */
  stoppedValue?: Waiting;
  cancelled?: boolean;
  firstMissing?: number;
  controller?: AbortController;
}

interface Entry {
  node: ReportNode;
  path: string;
  key: string;
  cells: Map<string, Cell>;
  images: Map<string, Cell>;
  views: Map<string, Cell>;
  pending: string;
  deadline: number;
  ref?: Ref;
  previousRef?: Ref;
  timer?: ReturnType<typeof setTimeout>;
  publishing?: string;
  groupSlots?: boolean;
}

interface ReportSnapshot {
  values: ReportValues;
  images: ReportValues;
  views: ReportValues;
}

const waiting: Waiting = { kind: 'waiting' };
const empty: ReportSnapshot = { values: new Map(), images: new Map(), views: new Map() };
const utf8 = new TextEncoder();
const IDLE = 150;
const MAX_DEPTH = 16;

const snapshots = create<{
  viewLoad: number;
  reports: ReadonlyMap<string, ReportSnapshot>;
  /** The view occurrences (`viewSignature`) each Report's `views` answer */
  signatures: ReadonlyMap<string, string>;
}>(() => ({ viewLoad: -1, reports: new Map(), signatures: new Map() }));

/** What a Report's view values depend on in its text: its occurrences that set a view */
export function viewSignature(node: ReportNode): string {
  const views = reportMarkdown(node).occurrences.filter(slot => readReportView(slot.options));
  return views.length
    ? JSON.stringify(views.map(slot => [slot.name, slot.occurrence ?? 0, slot.options]))
    : '';
}

/** Whether the runtime's views are still those of an older text than `signature`'s */
export function useStaleViews(id: string, viewLoad: number, signature: string): boolean {
  return snapshots(
    state => !!signature && (state.viewLoad !== viewLoad || state.signatures.get(id) !== signature)
  );
}

export function useRuntimeReport(id: string, viewLoad: number): ReportSnapshot {
  return snapshots(
    state => (state.viewLoad === viewLoad ? state.reports.get(id) : undefined) ?? empty
  );
}

const split = (end: string) => {
  const at = end.lastIndexOf('.');
  return { node: end.slice(0, at), port: end.slice(at + 1) };
};

function scopeOf(
  path: string,
  sheet: BmSheet,
  nodes: Scope['nodes'],
  wires: Scope['wires'],
  sources: Scope['sources']
): Scope {
  const incoming: Scope['incoming'] = new Map();
  for (const wire of wires) {
    const id = split(wire.to).node;
    const found = incoming.get(id);
    if (found) found.push(wire);
    else incoming.set(id, [wire]);
  }
  return { path, sheet, nodes, wires, sources, incoming, children: new Map(), reports: new Map() };
}

function boundary(scope: Scope, id: string) {
  const node = scope.nodes[id];
  if (!scope.parent || node?.type !== 'chainInput') return null;
  const { scope: outer, id: caller } = scope.parent;
  const wire = outer.incoming.get(caller)?.find(wire => wire.to === caller + '.' + node.port);
  if (wire) return { scope: outer, ...split(wire.from) };
  if (node.defaultFrom) return { scope, ...split(node.defaultFrom) };
  return null;
}

interface End {
  scope: Scope;
  node: string;
  port: string;
}

function address(scope: Scope, node: string, port: string): End {
  const start = boundary(scope, node);
  return start ? address(start.scope, start.node, start.port) : { scope, node, port };
}

type Shown = (cell: Cell) => ReportValue;

const pendingOrValue: Shown = cell =>
  cell.value === waiting ? (cell.pendingValue ?? waiting) : cell.value;

function pictureMap(entry: Entry, bySource = false, shown = pendingOrValue): ReportValues {
  return new Map(
    entry.node.images.flatMap(image => {
      const read = entry.images.get(image.url);
      return read ? [[bySource ? image.source : image.url, shown(read)] as const] : [];
    })
  );
}

function valueMap(cells: Map<string, Cell>, shown = pendingOrValue): ReportValues {
  return new Map([...cells].map(([name, cell]) => [name, shown(cell)]));
}

function allCells(entry: Pick<Entry, 'cells' | 'images' | 'views'>): Cell[] {
  return [...entry.cells.values(), ...entry.images.values(), ...entry.views.values()];
}

/** Evaluates page-owned Report values for every instance of the active projection. */
export class ReportRuntime {
  private entries = new Map<string, Entry>();
  private active = new Map<string, Entry>();
  private sequence = 0;
  private sourceIds = new WeakMap<object, number>();
  private context = '';
  private shownPrefix = '';
  private queued = false;
  private load = -1;
  private viewLoad = -1;
  private stops = new Map<string, Set<string>>();

  constructor(
    private readonly client: () => Promise<BmClient>,
    private readonly changed: () => void,
    private readonly headless = false,
    /** Whether the engine has the graph that was projected last */
    private readonly settled: () => boolean = () => true
  ) {}

  private sourceKey(source: object | undefined) {
    if (!source) return 0;
    let id = this.sourceIds.get(source);
    if (id === undefined) {
      id = ++this.sequence;
      this.sourceIds.set(source, id);
    }
    return id;
  }

  project(
    graph: BmGraph,
    sheet: BmSheet,
    sources: Readonly<Record<string, SourceRuntime | InlineDataDoc>>,
    context: string,
    shownPrefix: string,
    load: number,
    viewLoad = load,
    draft?: { hash: string; nodes: BmSheet['nodes'] },
    rootPrefix = ''
  ): BmGraph {
    if (load !== this.load) {
      for (const entry of this.entries.values()) this.retire(entry);
      this.entries.clear();
      this.stops.clear();
      this.load = load;
    }
    this.context = context;
    this.shownPrefix = shownPrefix;
    this.viewLoad = viewLoad;
    const root = scopeOf(
      rootPrefix,
      sheet,
      graph.nodes,
      graph.wires ?? [],
      new Map(Object.entries(sources))
    );
    const active = new Map<string, Entry>();
    const levels = new Set<Scope>();
    const populate = (scope: Scope, depth: number) => {
      for (const node of scope.sheet.nodes) if (node.kind === 'monitor.report') levels.add(scope);
      if (depth >= MAX_DEPTH) return;
      for (const [id, instance] of Object.entries(scope.nodes)) {
        if (instance.type !== 'chain') continue;
        const chain = graph.chains?.[instance.chain];
        const projection = chain && definitionOfProjection(chain);
        if (!chain || !projection) continue;
        const draftNodes =
          instance.chain === draft?.hash
            ? new Map(
                draft.nodes.flatMap(node =>
                  node.kind === 'monitor.report' ? [[node.id, node] as const] : []
                )
              )
            : undefined;
        const childSheet = draftNodes
          ? {
              ...projection.sheet,
              nodes: projection.sheet.nodes.map(node => {
                const edit = draftNodes.get(node.id);
                return edit &&
                  node.kind === 'monitor.report' &&
                  edit.syntax === node.syntax &&
                  reportMarkdown(edit).names.join('\0') === reportMarkdown(node).names.join('\0')
                  ? { ...node, text: edit.text }
                  : node;
              }),
            }
          : projection.sheet;
        const child = scopeOf(
          scope.path + id + '/',
          childSheet,
          chain.nodes,
          chain.wires,
          new Map(projection.definition.sources.map(source => [source.id, source]))
        );
        child.parent = { scope, id, instance };
        child.grouped =
          !instance.bypass &&
          (!!scope.grouped || !!instance.repeat || liftedPorts(scope.sheet, id).length > 0);
        scope.children.set(id, { scope: child, chain, instance });
        populate(child, depth + 1);
      }
    };
    populate(root, 0);
    const dependencies = new Map<string, string>();
    const locating = new Map<string, Entry | null>();
    const pathOf = (end: End) => end.scope.path + end.node + '.' + end.port;
    function* nodeKey(end: End): DeepWalk<End, string> {
      const path = pathOf(end);
      dependencies.set(path, 'cycle');
      const candidate = end.scope.sheet.nodes.find(node => node.id === end.node);
      const projected = end.scope.nodes[end.node];
      let key: string;
      if (candidate?.kind === 'monitor.report') {
        const entry = yield* plan(end.scope, candidate);
        key = entry?.groupSlots
          ? 'reportGrouped'
          : (entry?.ref?.content.hash ?? entry?.pending ?? 'cycle');
      } else {
        const child = end.scope.children.get(end.node);
        const out = child?.chain.outputs.find(output => output.port === end.port)?.from;
        const inner = out && child ? split(out) : undefined;
        const outside: unknown[] = [];
        for (const wire of end.scope.incoming.get(end.node) ?? []) {
          const from = split(wire.from);
          const key = yield address(end.scope, from.node, from.port);
          outside.push([wire.to, key, wire.chip]);
        }
        const context = end.scope.parent?.instance;
        const local = projected?.type === 'chain' ? { ...projected, chain: '' } : projected;
        key = graphValueHash(
          JSON.stringify([
            local,
            outside,
            context?.params,
            context?.limits,
            inner && child ? yield address(child.scope, inner.node, inner.port) : null,
          ])
        );
      }
      dependencies.set(path, key);
      return key;
    }
    const plan = function* (
      this: ReportRuntime,
      scope: Scope,
      node: ReportNode
    ): Generator<End, Entry | null, string> {
      const path = scope.path + node.id;
      if (locating.has(path)) return locating.get(path) ?? null;
      locating.set(path, null);
      const storageKey = context + '\0' + path;
      const previous = this.entries.get(storageKey);
      const cells = new Map<string, Cell>();
      const images = new Map<string, Cell>();
      const views = new Map<string, Cell>();
      const sources = new Map<string, ReportSlotSource>();
      const markdown = reportMarkdown(node);
      const given = new Set(
        scope.sheet.nodes.flatMap(n =>
          'source' in n && n.source && scope.nodes[n.id] ? [n.source] : []
        )
      );
      const facts: ValueFacts = { source: id => id !== null && given.has(id) };
      for (const name of markdown.names) {
        const port = reportPortId(name);
        const edge = edgeTo(scope.sheet.edges, { node: node.id, port });
        if (!edge) continue;
        if (!scope.grouped && wireEmpty(scope.sheet, edge, facts)) {
          const value = reportNoValue(name);
          cells.set(name, { key: 'empty', value, read: () => Promise.resolve(value) });
          continue;
        }
        const wired = wiredSource(scope.sheet, { node: node.id, port });
        if (!wired) continue;
        const end = address(scope, wired.resultId, wired.port);
        const from = end.scope.sheet.nodes.find(candidate => candidate.id === end.node);
        const projected = end.scope.nodes[end.node];
        if (
          !scope.grouped &&
          from?.kind === 'chainInput' &&
          (!projected ||
            (projected.type === 'chainInput' && !projected.default && !projected.defaultFrom))
        )
          continue;
        const source =
          from?.kind === 'file' && from.source ? end.scope.sources.get(from.source) : undefined;
        const sourceName = source && (isRuntimeSource(source) ? source.ref.name : source.name);
        const reading: ReportSlotSource = {
          ...wired,
          resultId: end.scope.path + end.node,
          port: end.port,
          name: typeof sourceName === 'string' ? sourceName : undefined,
        };
        const key = JSON.stringify([reading, yield end]);
        sources.set(name, reading);
        const old = previous?.groupSlots === !!scope.grouped ? previous.cells.get(name) : undefined;
        const cell: Cell =
          old?.key === key
            ? old
            : {
                key,
                value: scope.grouped
                  ? reportReadError(
                      new BmError('op-error', '', { key: 'engine.errors.reportGrouped' })
                    )
                  : waiting,
                source: reading.resultId,
                pendingValue: { kind: 'waiting', sourceType: reading.type },
                read: async (client, signal) => ({
                  ...(await readReportSlot(client, path, port, reading, signal, formatText)),
                  sourceType: reading.type,
                }),
              };
        cells.set(name, cell);
      }
      if (!scope.grouped)
        for (const slot of markdown.occurrences) {
          const source = sources.get(slot.name);
          const settings = source && readReportView(slot.options, source.type);
          if (!source || !settings) continue;
          const port = reportPortId(slot.name);
          const id = reportViewId(node.id, slot.name, slot.occurrence ?? 0);
          const key = JSON.stringify([cells.get(slot.name)?.key, settings]);
          const old = previous?.views.get(id);
          views.set(
            id,
            old?.key === key
              ? old
              : {
                  key,
                  value: waiting,
                  source: source.resultId,
                  read: (client, signal) =>
                    readReportViewExport(
                      client,
                      path,
                      port,
                      scope.path + id,
                      source,
                      settings,
                      canvasPictures,
                      signal
                    ),
                }
          );
        }
      for (const image of node.images) {
        const source = scope.sources.get(image.source);
        const key = `${this.sourceKey(source)}:${image.size}`;
        const old = previous?.images.get(image.url);
        images.set(
          image.url,
          old?.key === key
            ? old
            : {
                key,
                value: waiting,
                read: (client, signal) => readReportImage(client, source, image.size, signal),
              }
        );
      }
      const groupSlots = !!(scope.grouped && cells.size);
      const key = JSON.stringify([
        node.text,
        node.syntax,
        groupSlots,
        [...cells].map(([name, cell]) => [name, cell.key]),
        [...images].map(([url, cell]) => [url, cell.key]),
      ]);
      const updated = !previous || previous.key !== key;
      const entry: Entry = updated
        ? {
            node,
            path,
            cells,
            images,
            views,
            key,
            groupSlots,
            pending: previous && !previous.ref ? previous.pending : 'report-' + ++this.sequence,
            deadline:
              !previous || node.text !== previous.node.text
                ? performance.now() + IDLE
                : previous.deadline,
            previousRef: previous?.ref ?? previous?.previousRef,
          }
        : previous;
      if (updated && previous) this.retire(previous, new Set(allCells({ cells, images, views })));
      this.entries.set(storageKey, entry);
      locating.set(path, entry);
      active.set(path, entry);
      scope.reports.set(node.id, entry);
      return entry;
    }.bind(this);
    const planAll = function* (): DeepWalk<End, string> {
      for (const level of levels)
        for (const node of level.sheet.nodes)
          if (node.kind === 'monitor.report') yield* plan(level, node);
      return '';
    };
    walkDeep(planAll(), nodeKey, end => dependencies.get(pathOf(end)));
    for (const [path, entry] of this.active) {
      const current = active.get(path);
      if (current === entry) continue;
      if (this.entries.get(context + '\0' + path) !== entry || !current)
        this.retire(entry, new Set(current ? allCells(current) : []));
    }
    if (context === this.runningContext) {
      for (const storageKey of this.entries.keys()) {
        if (
          storageKey.startsWith(context + '\0') &&
          !active.has(storageKey.slice(context.length + 1))
        )
          this.entries.delete(storageKey);
      }
    }
    this.runningContext = context;
    this.active = active;
    this.publishSnapshots();
    if (!active.size) return graph;

    const chains = { ...graph.chains };
    const instantiate = (scope: Scope): Scope['nodes'] => {
      let nodes = scope.nodes;
      const assign = (id: string, value: Scope['nodes'][string]) => {
        if (nodes === scope.nodes) nodes = { ...scope.nodes };
        nodes[id] = value;
      };
      for (const [id, entry] of scope.reports) {
        assign(id, {
          type: 'input',
          value: entry.groupSlots
            ? { error: 'reportGrouped', valueType: 'text' }
            : (entry.ref ?? { pending: entry.pending, valueType: 'text' }),
        });
      }
      for (const [id, child] of scope.children) {
        const computed = instantiate(child.scope);
        if (computed === child.scope.nodes) continue;
        const { instance } = child;
        const alias = instance.chain + '~report~' + child.scope.path;
        assign(id, { ...instance, chain: alias });
        chains[alias] = { ...child.chain, nodes: computed };
      }
      return nodes;
    };
    return { ...graph, nodes: instantiate(root) as BmGraph['nodes'], chains };
  }

  private runningContext = '';

  /** After the engine accepts this projection, its upstream values can be read. */
  synced(): void {
    for (const entry of this.active.values()) {
      for (const cell of allCells(entry)) this.read(entry, cell);
      this.schedule(entry);
    }
  }

  private matches(entry: Entry, cell: Cell, path: string): boolean {
    const within = (node: string) => node === path || node.startsWith(path + '/');
    return within(entry.path) || (!!cell.source && within(cell.source));
  }

  private stopped(entry: Entry, cell: Cell): boolean {
    if (cell.cancelled) return true;
    // A chain that's open has cancellations of its own: its nodes work though its instance, or what
    // that one reads, is cancelled outside
    const inside = entry.path.startsWith(this.shownPrefix) ? this.shownPrefix : '';
    return [...(this.stops.get(this.context) ?? [])].some(
      path => path.startsWith(inside) && this.matches(entry, cell, path)
    );
  }

  cancel(paths: readonly string[]): void {
    const stops = this.stops.get(this.context) ?? new Set<string>();
    this.stops.set(this.context, stops);
    for (const path of paths) stops.add(path);
    for (const entry of this.active.values()) {
      for (const cell of allCells(entry)) {
        if (!paths.some(path => this.matches(entry, cell, path))) continue;
        cell.controller?.abort();
        cell.controller = undefined;
      }
    }
    this.publishSnapshots();
  }

  run(paths?: readonly string[]): void {
    const stops = this.stops.get(this.context);
    if (paths) for (const path of paths) stops?.delete(path);
    else stops?.clear();
    for (const entry of this.active.values()) {
      for (const cell of allCells(entry)) {
        if (!paths || paths.some(path => this.matches(entry, cell, path))) cell.cancelled = false;
      }
    }
    this.publishSnapshots();
    this.synced();
  }

  forgetStops(): void {
    this.stops.clear();
    for (const entry of this.entries.values()) {
      for (const cell of allCells(entry)) cell.cancelled = false;
    }
  }

  dispose(): void {
    for (const entry of this.entries.values()) this.retire(entry);
    this.entries.clear();
    this.active.clear();
  }

  contentInUse(): Set<string> {
    return new Set(
      [...this.entries.values()].flatMap(entry =>
        [entry.ref?.content.id, entry.previousRef?.content.id].filter((id): id is string => !!id)
      )
    );
  }

  private retire(entry: Entry, keep?: ReadonlySet<Cell>) {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    for (const cell of allCells(entry)) {
      if (keep?.has(cell)) continue;
      cell.controller?.abort();
      cell.controller = undefined;
    }
  }

  private read(entry: Entry, cell: Cell) {
    // A cell is of the graph as it's wanted: before the engine has that one, what it gives can be
    // of the graph before. `synced` reads it then
    if (!this.settled()) return;
    if (cell.value !== waiting || cell.controller || this.stopped(entry, cell)) return;
    const controller = new AbortController();
    const { signal } = controller;
    cell.controller = controller;
    const finish = (value: ReportValue) => {
      if (signal.aborted) return;
      cell.controller = undefined;
      cell.firstMissing = undefined;
      cell.value =
        cell.pendingValue?.sourceType && value.kind === 'error'
          ? { ...value, sourceType: cell.pendingValue.sourceType }
          : value;
      const live = this.active.get(entry.path);
      if (!live || !allCells(live).includes(cell)) return;
      this.publishSnapshots();
      this.schedule(live);
    };
    void this.client()
      .then(client => cell.read(client, signal))
      .then(finish, (error: unknown) => {
        if (signal.aborted) return;
        if (error instanceof BmError && error.code === 'stale' && error.key) {
          cell.firstMissing ??= performance.now();
          if (performance.now() - cell.firstMissing >= 2000) {
            finish(reportReadError(error));
            return;
          }
        }
        if (error instanceof BmError && error.code === 'cancelled') {
          cell.controller = undefined;
          cell.cancelled = true;
          this.publishSnapshots();
        } else if (
          error instanceof BmError &&
          (error.code === 'stale' || error.code === 'engine-gone')
        ) {
          cell.controller = undefined;
          setTimeout(() => {
            const live = this.active.get(entry.path);
            if (live && allCells(live).includes(cell)) this.read(live, cell);
          }, 100);
        } else finish(reportReadError(error));
      });
  }

  private schedule(entry: Entry) {
    if (
      entry.groupSlots ||
      entry.ref ||
      entry.timer ||
      entry.publishing ||
      allCells(entry).some(cell => cell.value === waiting)
    )
      return;
    const context = this.context;
    entry.timer = setTimeout(
      () => {
        entry.timer = undefined;
        if (context !== this.context || this.active.get(entry.path) !== entry) return;
        const shot = entry.key;
        entry.publishing = shot;
        const render = () =>
          renderReport(
            entry.node,
            valueMap(entry.cells),
            pictureMap(entry, true),
            undefined,
            valueMap(entry.views)
          );
        void Promise.all([this.client(), colouredReportParts(render)])
          .then(([client, parts]) => client.stageText(utf8.encode(reportHtml(parts))))
          .then(
            ref => {
              if (this.entries.get(context + '\0' + entry.path) !== entry) return;
              entry.ref = ref;
              entry.publishing = undefined;
              entry.previousRef = undefined;
              if (this.context === context) this.changed();
            },
            () => {
              entry.publishing = undefined;
              if (this.active.get(entry.path) === entry) {
                entry.deadline = performance.now() + 1000;
                this.schedule(entry);
              }
            }
          );
      },
      Math.max(0, entry.deadline - performance.now())
    );
  }

  private publishSnapshots() {
    if (this.headless || this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      const { viewLoad, reports: previous, signatures } = snapshots.getState();
      const reports = new Map<string, ReportSnapshot>();
      const next = new Map<string, string>();
      for (const [path, entry] of this.active) {
        if (!path.startsWith(this.shownPrefix)) continue;
        const id = path.slice(this.shownPrefix.length);
        if (id.includes('/')) continue;
        const shown: Shown = cell =>
          cell.value === waiting && this.stopped(entry, cell)
            ? (cell.stoppedValue ??= { ...waiting, ...cell.pendingValue, cancelled: true })
            : pendingOrValue(cell);
        const values = valueMap(entry.cells, shown);
        const images = pictureMap(entry, false, shown);
        const views = valueMap(entry.views, shown);
        const old = previous.get(id);
        const same = (left: ReportValues, right: ReportValues) =>
          left.size === right.size && [...left].every(([key, value]) => right.get(key) === value);
        reports.set(
          id,
          old && same(old.values, values) && same(old.images, images) && same(old.views, views)
            ? old
            : { values, images, views }
        );
        next.set(id, viewSignature(entry.node));
      }
      if (
        viewLoad !== this.viewLoad ||
        reports.size !== previous.size ||
        [...reports].some(([id, value]) => previous.get(id) !== value) ||
        [...next].some(([id, value]) => signatures.get(id) !== value)
      )
        snapshots.setState({ viewLoad: this.viewLoad, reports, signatures: next });
    });
  }
}
