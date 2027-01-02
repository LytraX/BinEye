import i18n from 'i18next';
import { canonicalJson } from '@shared/format/bitsmixer/chains';
import { isBuiltInChainId, isEmbedded, type SourceDoc } from '@shared/format/bitsmixer/schema';
import { baseSizeOf, type PatchPiece } from '@/bitsmixer/features/input-editor/patched-bytes';
import { patchOfRef } from '@shared/tools/bitsmixer/edit/input-value';
import type { TreeRow } from '@shared/tools/bitsmixer/projection/tree-rows';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  TEMPLATE_OP,
  templatePortId,
  templateRules,
} from '@shared/tools/bitsmixer/projection/template';
import type { PortRef } from '@shared/domain/edges';
import type { VariablesRead } from '@shared/format/bitsmixer/variables';
import {
  createHistory,
  type HistoryDirection,
  type HistoryOutcome,
  type HistoryStep as Step,
} from '@features/history/history';
import { isElement } from '@ui/owner-window';
import { withTemplateRule } from '@shared/tools/bitsmixer/edit/template-edits';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { selectionAfterStep } from '@features/node-canvas/canvas/selection';
import { isFrameEdit } from '@features/node-canvas/frames/frame-store';
import { catalogueOf, useChainsStore, type ChainsState } from './chains';
import { setHistoryHint } from './history-hint';
import {
  commitPendingTyping,
  isScopedSource,
  restoreHistoryLevels,
  settle,
  useOpenChain,
  type HistoryLevel,
} from './open-chain';
import { EMPTY_DRAFTS, useParamDrafts } from './param-drafts';
import { flushShownSheet, useSheetStore, type SheetAction } from './sheet-store';
import { nextNodeId } from '@shared/tools/bitsmixer/edit/new-node';
import {
  heldActive,
  onDocumentLoaded,
  showHeld,
  useSheetsStore,
  type HeldSheet,
  type SheetTab,
} from './sheets-store';
import { useSourceStore, type SourceRuntime } from './source-store';
import { setVariables, useVariables, variablesNow } from './variables';

export const HISTORY_LIMIT = 200;
/** Entries only the history refers to are kept up to this many bytes; older steps go past it */
export const HISTORY_BYTES = 1024 ** 3;

type Content = Pick<HeldSheet, 'nodes' | 'edges' | 'hideSpeedNotes' | 'frames'>;
type Chains = Pick<
  ChainsState,
  'versions' | 'bases' | 'unreadable' | 'superseded' | 'remembered' | 'edited'
>;

interface Place {
  tab: string;
  levels: HistoryLevel[];
}

export interface HistorySnapshot {
  tabs: SheetTab[];
  sheets: Record<string, Content>;
  chains: Chains;
  sources: Record<string, SourceRuntime>;
  variables: VariablesRead;
}

interface Observed {
  content: HistorySnapshot;
  place: Place;
  shown: BmUiNode[];
  wires: Content['edges'];
  sourceRefs: Record<string, SourceDoc>;
}

interface EditName {
  action: string;
  subject?: string;
}

interface Where {
  from: Place;
  to: Place;
  /** The nodes it's about, those whose wires alone changed too */
  nodes: string[];
  /** What an undo and a redo of it select */
  selects: Record<HistoryDirection, string[]>;
}

const NO_SELECTION: Where['selects'] = { undo: [], redo: [] };

export type HistoryStep = Step<HistorySnapshot, EditName, Where>;
export type { HistoryDirection, HistoryOutcome };

const sourceRewrites = new WeakMap<SourceDoc, SourceRuntime>();

let byteLimit = HISTORY_BYTES;
let keepOnLoad = false;

const core = createHistory<Observed, HistorySnapshot, EditName, Where>({
  capture,
  same: sameHistoryContent,
  limit: HISTORY_LIMIT,
  settle: () => {
    commitPendingTyping();
    settle();
  },
  describe,
  describeTyping,
  typingHint: target =>
    isElement(target) && target.closest('[data-bm-param]')
      ? { action: 'setParam', subject: target.getAttribute('aria-label') ?? undefined }
      : undefined,
  restore: (step, direction) => {
    const undoing = direction === 'undo';
    const closes = !undoing && !step.after.sheets[step.from.tab];
    return restore(
      undoing ? step.before : step.after,
      undoing ? step.from : step.to,
      closes ? [] : step.nodes,
      closes ? [] : step.selects[direction]
    );
  },
  excess: stepsOverBytes,
});

/** The steps an undo and a redo would take, for what shows them */
export const useHistoryStore = core.useStore;
export const resetHistory = core.reset;
/** The step number a step made now gets, minus one: what a save made now covers */
export const historySequence = core.sequence;
export const onHistoryChange = core.onChange;
export const onHistoryRestore = core.onRestore;
export const flushHistory = core.flush;
/** Keep the current input event and its store writes together until the field commits. */
export const historyTyping = core.startTyping;
/** The step numbers of the undo list and the redo list, each oldest first, and the skipped ones */
export const historyStepIds = core.stepIds;
/** Whether a field's typing still fills in this step */
export const isHistoryStepOpen = core.isOpen;
/** A field is typed in or an arrow is held in one: the step under way is the user's */
export const historyBusy = core.busy;
/** Keeps the step open until the function it gives is called */
export const holdHistory = core.hold;
export const isHistoryHeld = core.held;
/** Grows with every change of the document */
export const historyChanges = core.changes;
/** The field whose typing is open */
export const historyTypingTarget = core.typingTarget;
/** Drop the draft's scheduled write while keeping the edit open for its replacement. */
export const discardHistoryTypingDraft = core.discardTypingDraft;
export const finishHistoryTyping = core.finishTyping;
export const commitHistoryTyping = core.commitTyping;
/** Where the history stands now: the step it stands on and the next one a redo would make */
export const historyStanding = core.standing;
export const historySnapshot = core.snapshot;
/** The content the file holds (none: the file's is unknown, so the document is never clean) */
export const markHistorySaved = core.markSaved;
export const historyDirty = core.dirty;
export const applyHistory = core.apply;
/** Undoes or redoes the top step, which must be step `id` when given */
export const applyHistoryStep = core.applyStep;

function contentOf(sheet: Content): Content {
  const { nodes, edges, hideSpeedNotes, frames } = sheet;
  return { nodes, edges, hideSpeedNotes, frames };
}

function capture(): Observed {
  const { tabs, activeId, held } = useSheetsStore.getState();
  const { levels } = useOpenChain.getState();
  const { versions, bases, unreadable, superseded, remembered, edited } = useChainsStore.getState();
  const sheets: Record<string, Content> = {};
  for (const { id } of tabs) {
    const sheet = id === activeId ? heldActive() : held[id];
    if (sheet) sheets[id] = contentOf(sheet);
  }
  const sources: Record<string, SourceRuntime> = {};
  const runtime = useSourceStore.getState().sources;
  const { nodes: shown, edges: wires } = useSheetStore.getState();
  const sourceRefs: Record<string, SourceDoc> = {};
  for (const [id, source] of Object.entries(runtime)) if (!isScopedSource(id)) sources[id] = source;
  for (const node of shown) {
    if (
      (node.kind === 'file' || node.kind === 'input' || node.kind === 'input.list') &&
      node.source &&
      runtime[node.source]
    )
      sourceRefs[node.id] = runtime[node.source].ref;
  }
  return {
    content: {
      tabs,
      sheets,
      chains: { versions, bases, unreadable, superseded, remembered, edited },
      sources,
      variables: variablesNow(),
    },
    place: { tab: activeId, levels: levels.map(({ chain, instance }) => ({ chain, instance })) },
    shown,
    wires,
    sourceRefs,
  };
}

export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || canonicalJson(a) === canonicalJson(b);
}

function sameList<T>(
  a: readonly T[],
  b: readonly T[],
  equal: (first: T, second: T) => boolean = sameValue
): boolean {
  return a === b || (a.length === b.length && a.every((value, i) => equal(value, b[i])));
}

function sameNode(a: BmUiNode, b: BmUiNode): boolean {
  if (a === b) return true;
  if (a.kind === 'chain' && b.kind === 'chain') {
    // A definition's viewport is a view change even when its instance is refreshed.
    return sameValue(
      { ...a, definition: { ...a.definition, view: undefined } },
      { ...b, definition: { ...b.definition, view: undefined } }
    );
  }
  // Its group is the document's, and its change is none of the node's
  if (a.kind === 'variables' && b.kind === 'variables')
    return sameValue({ ...a, definition: undefined }, { ...b, definition: undefined });
  return sameValue(a, b);
}

function sourceNow(source: SourceRuntime): SourceRuntime {
  let replacement = sourceRewrites.get(source.ref);
  while (replacement) {
    source = replacement;
    replacement = sourceRewrites.get(source.ref);
  }
  return source;
}

export function sameHistoryContent(a: HistorySnapshot, b: HistorySnapshot): boolean {
  if (a === b) return true;
  return (
    sameList(a.tabs, b.tabs) &&
    a.tabs.every(({ id }) => {
      const first = a.sheets[id];
      const second = b.sheets[id];
      return (
        first &&
        second &&
        first.hideSpeedNotes === second.hideSpeedNotes &&
        sameList(first.nodes, second.nodes, sameNode) &&
        sameList(first.edges, second.edges) &&
        sameList(first.frames, second.frames)
      );
    }) &&
    sameList(
      a.chains.versions,
      b.chains.versions,
      (first, second) =>
        first === second || sameValue({ ...first, view: undefined }, { ...second, view: undefined })
    ) &&
    sameList(a.chains.unreadable, b.chains.unreadable) &&
    sameValue(a.variables.raw ?? null, b.variables.raw ?? null) &&
    Object.keys(a.sources).length === Object.keys(b.sources).length &&
    Object.entries(a.sources).every(
      ([id, source]) =>
        b.sources[id] && sameValue(sourceNow(source).ref, sourceNow(b.sources[id]).ref)
    )
  );
}

/**
 * Runs `load`, which loads a document again from its file, while the steps up to the last save
 * stay: a host that keeps its own list of them (VS Code) can still ask for each. The steps after
 * the save go. Only a load that `load` makes keeps them.
 */
export async function loadKeepingSavedSteps<T>(load: () => Promise<T>): Promise<T> {
  keepOnLoad = true;
  try {
    return await load();
  } finally {
    keepOnLoad = false;
  }
}

/** For the bytes bound: a smaller limit than the default, and the sizes it counts */
export function setHistoryByteLimit(bytes: number): void {
  byteLimit = bytes;
}

/** A file representation can change when a write folds an input into an embedded entry. */
export function rewriteHistorySource(previous: SourceDoc, next: SourceRuntime): void {
  if (previous !== next.ref) sourceRewrites.set(previous, next);
}

/**
 * The reference the document's writes made of `ref` (itself when none did): the same bytes under
 * another reference, such as typed bytes moved into an entry or a patch folded into a new one
 */
export function rewrittenRef(ref: SourceDoc): SourceDoc {
  let replacement = sourceRewrites.get(ref);
  while (replacement) {
    ref = replacement.ref;
    replacement = sourceRewrites.get(ref);
  }
  return ref;
}

/** A source's stored entry and the patch text it holds in memory, as the bound counts them */
function keptBytes(source: SourceRuntime): { entry?: string; bytes: number; pieces: PatchPiece[] } {
  const { ref } = sourceNow(source);
  if (!isEmbedded(ref)) return { bytes: 0, pieces: [] };
  const size = (ref as { size?: unknown }).size;
  const pieces = patchOfRef(ref);
  // A patched value's size is the value's; the entry holds the base the patch is over
  const stored = typeof size === 'number' ? baseSizeOf(size, pieces) : 0;
  return { entry: ref.entry, bytes: Math.max(0, stored), pieces };
}

/**
 * What the steps keep that the document's own sources don't, by the last step that refers to it:
 * `weights[k]` is what dropping every step before k+1 would release. Entries count their stored
 * bytes and patch pieces their hex, each once however many steps hold it.
 */
function keptByStep(steps: readonly HistoryStep[]): { weights: number[]; total: number } {
  const live = new Set<string>();
  const livePieces = new Set<PatchPiece>();
  for (const source of Object.values(core.seen().content.sources)) {
    const kept = keptBytes(source);
    if (kept.entry) live.add(kept.entry);
    for (const piece of kept.pieces) livePieces.add(piece);
  }
  const last = new Map<string, { at: number; bytes: number }>();
  const lastPiece = new Map<PatchPiece, number>();
  steps.forEach((step, at) => {
    for (const snapshot of [step.before, step.after]) {
      for (const source of Object.values(snapshot.sources)) {
        const kept = keptBytes(source);
        if (kept.entry && !live.has(kept.entry)) last.set(kept.entry, { at, bytes: kept.bytes });
        for (const piece of kept.pieces) if (!livePieces.has(piece)) lastPiece.set(piece, at);
      }
    }
  });
  const weights = new Array<number>(steps.length).fill(0);
  let total = 0;
  for (const { at, bytes } of last.values()) {
    weights[at] += bytes;
    total += bytes;
  }
  for (const [piece, at] of lastPiece) {
    weights[at] += piece.hex.length;
    total += piece.hex.length;
  }
  return { weights, total };
}

/** The bytes the steps keep and the document's own sources don't */
export function historyOnlyBytes(): number {
  return keptByStep(core.steps()).total;
}

/** The oldest steps that go until what the steps keep is within the limit; one pass over them */
function stepsOverBytes(past: readonly HistoryStep[], future: readonly HistoryStep[]): number {
  if (past.length < 2) return 0;
  const { weights, total } = keptByStep([...past, ...future]);
  let held = total;
  let drop = 0;
  while (drop < past.length - 1 && held > byteLimit) held -= weights[drop++];
  return drop;
}

export function historyEntries(): Set<string> {
  const entries = new Set<string>();
  for (const { before, after } of core.steps()) {
    for (const snapshot of [before, after]) {
      for (const source of Object.values(snapshot.sources)) {
        const { ref } = sourceNow(source);
        if (isEmbedded(ref)) entries.add(ref.entry);
      }
    }
  }
  return entries;
}

function nameWithSubject(name: EditName | undefined, nodes: BmUiNode[]): EditName {
  if (!name)
    return { action: 'edit', subject: nodes.length === 1 ? nodeTitle(nodes[0]) : undefined };
  if (isFrameEdit(name.action)) return name;
  const addressed = nodes.find(node => node.id === name.subject);
  return {
    ...name,
    subject: addressed
      ? nodeTitle(addressed)
      : (name.subject ??
        (nodes.length === 1 && name.action !== 'collapse' ? nodeTitle(nodes[0]) : undefined)),
  };
}

export function historyActionLabel({ action, subject }: EditName): string {
  // An agent's step says all of it in its subject
  if (action === 'agent') return subject ?? '';
  return i18n.t('tools.bitsmixer.history.action', {
    action: i18n.t('tools.bitsmixer.history.actions.' + action, {
      defaultValue: i18n.t('tools.bitsmixer.history.actions.edit'),
    }),
    subject: subject ? ' ' + subject : '',
  });
}

setHistoryHint((action, subject) =>
  core.hint(
    { action, subject },
    named =>
      ['connect', 'disconnect'].includes(named.action) &&
      ['insertParse', 'useReduce'].includes(action)
  )
);

/** The engine's first classification completes the connection on a sheet. */
export function finishTreeBytes(
  nodeId: string,
  token: string,
  bytes: NonNullable<TreeRow['bytes']>
): void {
  if (useOpenChain.getState().levels.length) return;
  const hasPending = (node: BmUiNode) =>
    node.kind === 'tree' &&
    node.id === nodeId &&
    node.rows.some(row => row.bytesPending?.token === token);
  if (!useSheetStore.getState().nodes.some(hasPending)) return;
  settleEverywhere(({ nodes }) => {
    if (!nodes.some(hasPending)) return nodes;
    return nodes.map(node =>
      node.kind === 'tree' && hasPending(node)
        ? {
            ...node,
            rows: node.rows.map(row =>
              row.bytesPending?.token === token ? { ...row, bytes, bytesPending: undefined } : row
            ),
          }
        : node
    );
  });
}

/**
 * The engine's first look at a Template slot's bytes sets its rule (text or Base64), as a Tree
 * cell's: on the sheet and in every history step where the slot still waits with the same wire
 */
export function finishTemplateBytes(
  nodeId: string,
  slot: string,
  from: PortRef,
  bytes: 'text' | 'base64'
): void {
  if (useOpenChain.getState().levels.length) return;
  const resolve = ({ nodes, edges }: { nodes: BmUiNode[]; edges: readonly BmEdge[] }) => {
    const wired = edges.some(
      e =>
        e.to.node === nodeId &&
        e.to.port === templatePortId(slot) &&
        e.from.node === from.node &&
        e.from.port === from.port
    );
    const node = nodes.find(n => n.id === nodeId);
    if (!wired || node?.kind !== 'op' || node.op !== TEMPLATE_OP) return nodes;
    if (templateRules(node.params).find(r => r.name === slot)?.bytes !== 'detect') return nodes;
    return withTemplateRule(nodes, nodeId, slot, { bytes }) ?? nodes;
  };
  const sheet = useSheetStore.getState();
  if (resolve(sheet) === sheet.nodes) return;
  settleEverywhere(resolve);
}

/**
 * A change the page makes for the user, not an edit of theirs: made on the sheet, and in every
 * history step's before and after, so no undo or redo brings back what it replaced
 */
function settleEverywhere(
  resolve: (content: { nodes: BmUiNode[]; edges: readonly BmEdge[] }) => BmUiNode[]
): void {
  flushHistory();
  const sheet = useSheetStore.getState();
  const nodes = resolve(sheet);
  if (nodes === sheet.nodes) return;
  core.rewrite(
    () => {
      useSheetStore.setState({ nodes });
      settle();
    },
    (snapshot, before, after) => {
      if (sameHistoryContent(snapshot, before)) return after;
      let sheets = snapshot.sheets;
      for (const [id, content] of Object.entries(snapshot.sheets)) {
        const nodes = resolve(content);
        if (nodes !== content.nodes) sheets = { ...sheets, [id]: { ...content, nodes } };
      }
      return sheets === snapshot.sheets ? snapshot : { ...snapshot, sheets };
    }
  );
}

const WIRE_ACTIONS: ReadonlySet<string> = new Set([
  'connect',
  'disconnect',
] satisfies SheetAction[]);

/** What a step is called, where it happened and the nodes it's about */
function describe(
  previous: Observed,
  next: Observed,
  hint: EditName | undefined
): { name: EditName } & Where {
  // If an operation opens a child definition, its edit belongs to the level above it.
  const before = previous.content;
  const after = next.content;
  const closed = before.tabs.find(tab => !after.sheets[tab.id]);
  let from = previous.place;
  let to = next.place;
  if (closed) from = { tab: closed.id, levels: [] };
  // A read-only definition that was open when a step was made isn't part of where it happened
  from = outsideBuiltIns(from);
  to = outsideBuiltIns(to);
  if (!hint && !sameList(before.tabs, after.tabs)) hint = { action: 'reorderTab' };
  let beforeNodes = previous.shown;
  let afterNodes = next.shown;
  let beforeEdges = previous.wires;
  let afterEdges = next.wires;
  if (closed) {
    beforeNodes = before.sheets[closed.id].nodes;
    beforeEdges = before.sheets[closed.id].edges;
    afterNodes = [];
    afterEdges = [];
  } else if (
    from.tab === to.tab &&
    to.levels.length > from.levels.length &&
    hint?.action !== 'newChain'
  ) {
    const depth = from.levels.length;
    const parent = useOpenChain.getState().above[depth];
    afterNodes = parent?.nodes ?? afterNodes;
    afterEdges = parent?.edges ?? afterEdges;
    to = { ...to, levels: to.levels.slice(0, depth) };
  } else if (from.tab !== to.tab) {
    beforeNodes = before.sheets[to.tab]?.nodes ?? [];
    afterNodes = after.sheets[to.tab]?.nodes ?? [];
    beforeEdges = before.sheets[to.tab]?.edges ?? [];
    afterEdges = after.sheets[to.tab]?.edges ?? [];
  }
  const previousNodes = new Map(beforeNodes.map(node => [node.id, node]));
  const nextNodes = new Map(afterNodes.map(node => [node.id, node]));
  const added = afterNodes.filter(node => !previousNodes.has(node.id));
  const removed = beforeNodes.filter(node => !nextNodes.has(node.id));
  const edited = afterNodes.filter(node => {
    const previous = previousNodes.get(node.id);
    return previous && !sameNode(node, previous);
  });
  const changed = [...added, ...edited, ...removed];
  const ids = (nodes: BmUiNode[]) => nodes.map(node => node.id);
  const affected = new Set(changed.map(node => node.id));
  const wired = new Set<string>();
  for (const [first, second] of [
    [beforeEdges, afterEdges],
    [afterEdges, beforeEdges],
  ]) {
    if (first === second) continue;
    const keys = new Set(second.map(canonicalJson));
    for (const edge of first) {
      if (keys.has(canonicalJson(edge))) continue;
      wired.add(edge.from.node).add(edge.to.node);
    }
  }
  for (const id of wired) affected.add(id);
  // A wire can change its node (a Check's inputs, a Chain input's type): the node only follows it
  const follows = !hint || added.length || removed.length || WIRE_ACTIONS.has(hint.action);
  const own = {
    added: ids(added),
    removed: ids(removed),
    edited: ids(edited).filter(id => !follows || !wired.has(id)),
  };
  if (from.tab === to.tab && from.levels.length === next.place.levels.length) {
    for (const node of afterNodes) {
      const first = previous.sourceRefs[node.id];
      const second = next.sourceRefs[node.id];
      if (!sameValue(first, second)) {
        affected.add(node.id);
        if (previousNodes.has(node.id) && !own.edited.includes(node.id)) own.edited.push(node.id);
        if (!hint) hint = { action: 'source', subject: nodeTitle(node) };
      }
    }
  }
  // Two graphs share no nodes: a new chain's definition over its sheet, or a sheet that comes or goes,
  // would count all of a sheet's nodes as added or removed
  const oneGraph =
    !closed && (from.tab === to.tab ? sameList(from.levels, to.levels) : !!before.sheets[to.tab]);
  return {
    name: nameWithSubject(hint, changed),
    from,
    to,
    nodes: [...affected],
    // The nodes a frame took along weren't what was moved
    selects:
      oneGraph && !(hint && isFrameEdit(hint.action)) ? selectionAfterStep(own) : NO_SELECTION,
  };
}

function outsideBuiltIns(place: Place): Place {
  const depth = place.levels.findIndex(level => isBuiltInChainId(level.chain.id));
  return depth < 0 ? place : { ...place, levels: place.levels.slice(0, depth) };
}

function describeTyping(
  target: EventTarget,
  { place, shown }: Observed,
  hint: EditName | undefined
): { name: EditName } & Where {
  let name = hint ? nameWithSubject(hint, shown) : undefined;
  if (!name) {
    // Typed in the node, or in the sidebar's tab that edits it
    const id =
      isElement(target) &&
      (target.closest('[data-node-canvas-node]')?.getAttribute('data-node-canvas-node') ??
        target.closest('[data-monitor-sidebar-view]')?.getAttribute('data-monitor-sidebar-view'));
    const node = shown.find(candidate => candidate.id === id);
    name = { action: 'edit', subject: node ? nodeTitle(node) : undefined };
  }
  return { name, from: place, to: place, nodes: [], selects: NO_SELECTION };
}

/** The document's content as it is now, with no step closed or made (for checks) */
export function historyContentNow(): HistorySnapshot {
  return capture().content;
}

/**
 * A document restored over its file: the step that turns the file's content into the restored
 * content, so undoing it leaves the file's content. Returns the step.
 */
export function recordRestoreStep(fileContent: HistorySnapshot): HistoryStep {
  return core.startWith(fileContent, ({ place }) => ({
    name: { action: 'restore' },
    from: place,
    to: place,
    nodes: [],
    selects: NO_SELECTION,
  }));
}

/**
 * A change an agent made, as a step of its own, with the nodes of the sheet shown it's about. Gives
 * the step's number, or null when nothing differed
 */
export function recordAgentStep(
  change: () => void,
  name: (before: HistorySnapshot, after: HistorySnapshot) => string
): number | null {
  const step = core.record(change, (before, after) => ({
    ...describe(before, after, undefined),
    from: outsideBuiltIns(before.place),
    to: outsideBuiltIns(after.place),
    name: { action: 'agent', subject: name(before.content, after.content) },
  }));
  return step?.id ?? null;
}

function heldContent(
  content: Content,
  view: HeldSheet | undefined,
  { chains, variables }: Pick<HeldSheet, 'chains' | 'variables'>
): HeldSheet {
  const existing = new Set(content.nodes.map(node => node.id));
  const order = view?.zStack.filter(id => existing.has(id)) ?? [];
  const ordered = new Set(order);
  return {
    ...content,
    chains,
    variables,
    viewport: view?.viewport ?? { x: 0, y: 0, zoom: 1 },
    zStack: [...order, ...content.nodes.filter(node => !ordered.has(node.id)).map(node => node.id)],
    nextId: nextNodeId(content.nodes),
    drafts: EMPTY_DRAFTS,
  };
}

/** The chains a step holds, with their views as they are now; gives their versions */
export function restoreChains({ chains }: HistorySnapshot): Chains['versions'] {
  const store = useChainsStore.getState();
  const views = new Map(store.versions.map(v => [v.id + ' ' + v.hash, v.view]));
  const versions = chains.versions.map(version => {
    const view = views.get(version.id + ' ' + version.hash);
    return view && view !== version.view ? { ...version, view } : version;
  });
  const kept = versions.every((version, i) => version === chains.versions[i])
    ? chains.versions
    : versions;
  useChainsStore.setState({ ...chains, versions: kept, revision: store.revision + 1 });
  return kept;
}

/** The sources a step holds: those that are still the document's stay the same objects */
export function restoredSources(snapshot: HistorySnapshot): Record<string, SourceRuntime> {
  const live = useSourceStore.getState().sources;
  return Object.fromEntries(
    Object.entries(snapshot.sources).map(([id, source]) => {
      const current = sourceNow(source);
      return [id, live[id]?.ref === current.ref ? live[id] : current];
    })
  );
}

/** Puts a step's content back and selects `selects`; gives those of `ids` the sheet then shows */
function restore(
  snapshot: HistorySnapshot,
  place: Place,
  ids: readonly string[],
  selects: readonly string[]
): string[] {
  flushShownSheet();
  const { activeId, held } = useSheetsStore.getState();
  const root = heldActive();
  const tab = snapshot.sheets[place.tab] ? place.tab : snapshot.tabs[0].id;
  const load = activeId !== tab || useOpenChain.getState().levels.length > 0;
  const sources = restoredSources(snapshot);
  restoreHistoryLevels(place.levels, () => {
    const catalogue = catalogueOf(restoreChains(snapshot));
    useSourceStore.setState({ sources });
    const { variables } = snapshot;
    setVariables(variables);
    const shared = { chains: catalogue, variables };
    const all: Record<string, HeldSheet> = {};
    for (const { id } of snapshot.tabs) {
      all[id] = heldContent(snapshot.sheets[id], id === activeId ? root : held[id], shared);
    }
    const shown = all[tab];
    delete all[tab];
    useSheetsStore.setState({ tabs: snapshot.tabs, activeId: tab, held: all });
    if (load) showHeld(shown);
    else {
      useParamDrafts.getState().restore(EMPTY_DRAFTS);
      const { drafts: _drafts, ...sheet } = shown;
      void _drafts;
      useSheetStore.setState(sheet);
    }
  });
  const sheet = useSheetStore.getState();
  const shown = sheet.nodes.map(node => node.id);
  useSheetStore.setState({
    selected: shown.filter(id => selects.includes(id)),
    connectionState: null,
    hoveredPortKey: null,
    hoveredTwin: false,
  });
  return shown.filter(id => ids.includes(id));
}

/** A new node's measured port can finish its placement after the edit has been captured. */
export function finishHistoryPlacement(id: string, place: () => void): void {
  const tab = useSheetsStore.getState().activeId;
  const amended = core.amend(
    step =>
      step.to.tab === tab &&
      step.nodes.includes(id) &&
      !step.before.sheets[tab]?.nodes.some(node => node.id === id),
    () => {
      place();
      settle();
    }
  );
  if (!amended) place();
}

/**
 * A change that takes the place of the one just made on the node (the second click of a double
 * click): in that change's step when it is the top one. False when it isn't, and nothing is changed
 */
export function againHistoryStep(id: string, action: string, change: () => void): boolean {
  const tab = useSheetsStore.getState().activeId;
  return core.amend(
    step => step.to.tab === tab && step.name.action === action && step.nodes.includes(id),
    () => {
      change();
      settle();
    }
  );
}

useSheetStore.subscribe((state, previous) => {
  if (
    state.nodes !== previous.nodes ||
    state.edges !== previous.edges ||
    state.hideSpeedNotes !== previous.hideSpeedNotes ||
    state.frames !== previous.frames ||
    state.loads !== previous.loads
  )
    core.watch();
});
useSheetsStore.subscribe(core.watch);
onDocumentLoaded(() => {
  if (keepOnLoad) {
    keepOnLoad = false;
    core.rewind();
  } else resetHistory();
});
useChainsStore.subscribe(core.watch);
useVariables.subscribe(core.watch);
useSourceStore.subscribe((state, previous) => {
  if (state.sources !== previous.sources) core.watch();
});
useOpenChain.subscribe(core.watch);
