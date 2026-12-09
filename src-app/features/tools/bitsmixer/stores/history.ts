import i18n from 'i18next';
import { create } from 'zustand';
import { canonicalJson } from '@shared/format/bitsmixer/chains';
import { isBuiltInChainId, isEmbedded, type SourceDoc } from '@shared/format/bitsmixer/schema';
import { baseSizeOf, type PatchPiece } from '@/bitsmixer/features/input-editor/patched-bytes';
import { patchOfRef } from '@/bitsmixer/features/input-editor/input-value';
import type { TreeRow } from '@shared/tools/bitsmixer/projection/tree-rows';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  TEMPLATE_OP,
  templatePortId,
  templateRules,
} from '@shared/tools/bitsmixer/projection/template';
import type { PortRef } from '@features/node-canvas/graph/edges';
import { withTemplateRule } from './template-edits';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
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
import { flushShownSheet, nextNodeId, useSheetStore } from './sheet-store';
import {
  heldActive,
  onDocumentLoaded,
  showHeld,
  useSheetsStore,
  type HeldSheet,
  type SheetTab,
} from './sheets-store';
import { useSourceStore, type SourceRuntime } from './source-store';

export const HISTORY_LIMIT = 200;
/** Entries only the history refers to are kept up to this many bytes; older steps go past it */
export const HISTORY_BYTES = 1024 ** 3;

type Content = Pick<HeldSheet, 'nodes' | 'edges' | 'hideSpeedNotes'>;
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

export interface HistoryStep {
  id: number;
  name: EditName;
  before: HistorySnapshot;
  after: HistorySnapshot;
  from: Place;
  to: Place;
  nodes: string[];
}

interface Pending {
  before: Observed;
  name?: EditName;
}

export type HistoryDirection = 'undo' | 'redo';

/** What a step request ended in: `skipped` is a step that changed nothing */
export type HistoryOutcome = 'applied' | 'skipped' | 'missing' | 'mismatch';

export const useHistoryStore = create<{
  undo: HistoryStep | undefined;
  redo: HistoryStep | undefined;
  /** The oldest step kept is the top of the undo list, after older ones went for the bytes bound */
  limited: boolean;
}>()(() => ({ undo: undefined, redo: undefined, limited: false }));

const past: HistoryStep[] = [];
const future: HistoryStep[] = [];
const listeners = new Set<(step: HistoryStep | undefined, restored: boolean) => void>();
const restoreListeners = new Set<(ids: readonly string[]) => void>();
const sourceRewrites = new WeakMap<SourceDoc, SourceRuntime>();

/** Steps that opened and ended with no change: a host that was told of them can ask for them */
const skipped = new Set<number>();

let observed: Observed | undefined;
let saved: HistorySnapshot | undefined;
/** The last step number issued when `saved` was taken: the steps after it are unsaved */
let savedSeq = 0;
let lastSnapshot: { snapshot: HistorySnapshot; seq: number } | undefined;
/** The step a field's typing has open: reported when typing starts, filled in when it commits */
let open: HistoryStep | undefined;
/** A field's typing waits to open its step until the document changes (a field that may only search) */
let waitingForChange = false;
let byteLimit = HISTORY_BYTES;
let byteLimited = false;
let keepOnLoad = false;
let pending: Pending | undefined;
let typing: EventTarget | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let typingFlush: (() => void) | undefined;
let queued = false;
let applying = 0;
let sequence = 0;

function contentOf(sheet: Content): Content {
  const { nodes, edges, hideSpeedNotes } = sheet;
  return { nodes, edges, hideSpeedNotes };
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
    },
    place: { tab: activeId, levels: levels.map(({ chain, instance }) => ({ chain, instance })) },
    shown,
    wires,
    sourceRefs,
  };
}

function sameValue(a: unknown, b: unknown): boolean {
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
        sameList(first.edges, second.edges)
      );
    }) &&
    sameList(
      a.chains.versions,
      b.chains.versions,
      (first, second) =>
        first === second || sameValue({ ...first, view: undefined }, { ...second, view: undefined })
    ) &&
    sameList(a.chains.unreadable, b.chains.unreadable) &&
    Object.keys(a.sources).length === Object.keys(b.sources).length &&
    Object.entries(a.sources).every(
      ([id, source]) =>
        b.sources[id] && sameValue(sourceNow(source).ref, sourceNow(b.sources[id]).ref)
    )
  );
}

function publish(): void {
  useHistoryStore.setState({
    undo: past.at(-1),
    redo: future.at(-1),
    limited: byteLimited && past.length === 1,
  });
}

function clearPending(): void {
  clearTimeout(timer);
  timer = undefined;
  typing = undefined;
  typingFlush = undefined;
  pending = undefined;
  open = undefined;
  waitingForChange = false;
  queued = false;
}

export function resetHistory(): void {
  clearPending();
  past.length = 0;
  future.length = 0;
  skipped.clear();
  byteLimited = false;
  observed = capture();
  saved = observed.content;
  savedSeq = sequence;
  publish();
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

function rewindHistory(): void {
  clearPending();
  // The saved state can lie below the steps undone since: those are in the redo list
  const all = [...past, ...[...future].reverse()].filter(step => step.id <= savedSeq);
  past.length = 0;
  past.push(...all);
  future.length = 0;
  observed = capture();
  saved = observed.content;
  publish();
}

/** The step number a step made now gets, minus one: what a save made now covers */
export function historySequence(): number {
  return sequence;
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
  for (const source of Object.values((observed ?? capture()).content.sources)) {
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
  return keptByStep([...past, ...future]).total;
}

/** The oldest steps go until what the steps keep is within the limit; one pass over the steps */
function boundBytes(): void {
  if (past.length < 2) return;
  const steps = [...past, ...future];
  const { weights, total } = keptByStep(steps);
  if (total <= byteLimit) return;
  let held = total;
  let drop = 0;
  while (drop < past.length - 1 && held > byteLimit) held -= weights[drop++];
  past.splice(0, drop);
  byteLimited = true;
}

export function historyEntries(): Set<string> {
  const entries = new Set<string>();
  for (const { before, after } of [...past, ...future]) {
    for (const snapshot of [before, after]) {
      for (const source of Object.values(snapshot.sources)) {
        const { ref } = sourceNow(source);
        if (isEmbedded(ref)) entries.add(ref.entry);
      }
    }
  }
  return entries;
}

export function onHistoryChange(
  fn: (step: HistoryStep | undefined, restored: boolean) => void
): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function onHistoryRestore(fn: (ids: readonly string[]) => void): () => void {
  restoreListeners.add(fn);
  return () => restoreListeners.delete(fn);
}

function publishChange(step?: HistoryStep, restored = false): void {
  publish();
  for (const fn of listeners) fn(step, restored);
}

function watch(): void {
  if (applying || queued) return;
  queued = true;
  // Subscribers can enqueue a catalogue update during the original store mutation.
  queueMicrotask(() =>
    queueMicrotask(() => {
      if (typing && waitingForChange && pending) {
        // The document changed under a field's typing: the typing is an edit from here on
        if (!sameHistoryContent(pending.before.content, capture().content)) {
          waitingForChange = false;
          openTypingStep(typing, pending);
        } else queued = false;
        return;
      }
      if (queued && !typing) flushHistory();
    })
  );
}

function nameWithSubject(name: EditName | undefined, nodes: BmUiNode[]): EditName {
  if (!name)
    return { action: 'edit', subject: nodes.length === 1 ? nodeTitle(nodes[0]) : undefined };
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
  return i18n.t('tools.bitsmixer.history.action', {
    action: i18n.t('tools.bitsmixer.history.actions.' + action, {
      defaultValue: i18n.t('tools.bitsmixer.history.actions.edit'),
    }),
    subject: subject ? ' ' + subject : '',
  });
}

export function historyLabel(direction: HistoryDirection, step?: HistoryStep): string {
  return step
    ? i18n.t('tools.bitsmixer.history.' + direction + 'Step', {
        step: historyActionLabel(step.name),
      })
    : i18n.t('tools.bitsmixer.history.' + direction);
}

setHistoryHint((action, subject) => {
  if (applying) return;
  pending ??= { before: observed ?? capture() };
  if (
    !pending.name ||
    (['connect', 'disconnect'].includes(pending.name.action) && action === 'insertParse')
  ) {
    pending.name = { action, subject };
  }
  watch();
});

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
  const before = capture();
  const sheet = useSheetStore.getState();
  const nodes = resolve(sheet);
  if (nodes === sheet.nodes) return;
  applying++;
  try {
    useSheetStore.setState({ nodes });
    settle();
  } finally {
    applying--;
  }
  const after = capture();
  const update = (snapshot: HistorySnapshot): HistorySnapshot => {
    if (sameHistoryContent(snapshot, before.content)) return after.content;
    let sheets = snapshot.sheets;
    for (const [id, content] of Object.entries(snapshot.sheets)) {
      const nodes = resolve(content);
      if (nodes !== content.nodes) sheets = { ...sheets, [id]: { ...content, nodes } };
    }
    return sheets === snapshot.sheets ? snapshot : { ...snapshot, sheets };
  };
  for (const steps of [past, future]) {
    for (const step of steps) {
      step.before = update(step.before);
      step.after = update(step.after);
    }
  }
  observed = after;
  publishChange();
}

export function flushHistory(): void {
  if (applying) return;
  if (!queued && !pending && !typing) return;
  queued = false;
  clearTimeout(timer);
  timer = undefined;
  typing = undefined;
  const opened = open;
  open = undefined;
  const flush = typingFlush;
  typingFlush = undefined;
  applying++;
  try {
    flush?.();
    commitPendingTyping();
    settle();
  } finally {
    applying--;
  }
  const next = capture();
  const previous = pending?.before ?? observed ?? next;
  let hint = pending?.name;
  pending = undefined;
  observed = next;
  if (sameHistoryContent(previous.content, next.content)) {
    if (opened) {
      const at = past.lastIndexOf(opened);
      if (at >= 0) past.splice(at, 1);
      skipped.add(opened.id);
      if (skipped.size > 4 * HISTORY_LIMIT) skipped.delete(skipped.values().next().value as number);
      publishChange();
    }
    return;
  }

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
  const changed = [
    ...afterNodes.filter(node => {
      const previous = previousNodes.get(node.id);
      return !previous || !sameNode(node, previous);
    }),
    ...beforeNodes.filter(node => !nextNodes.has(node.id)),
  ];
  const affected = new Set(changed.map(node => node.id));
  for (const [first, second] of [
    [beforeEdges, afterEdges],
    [afterEdges, beforeEdges],
  ]) {
    if (first === second) continue;
    const keys = new Set(second.map(canonicalJson));
    for (const edge of first) {
      if (keys.has(canonicalJson(edge))) continue;
      affected.add(edge.from.node);
      affected.add(edge.to.node);
    }
  }
  if (from.tab === to.tab && from.levels.length === next.place.levels.length) {
    for (const node of afterNodes) {
      const first = previous.sourceRefs[node.id];
      const second = next.sourceRefs[node.id];
      if (!sameValue(first, second)) {
        affected.add(node.id);
        if (!hint) hint = { action: 'source', subject: nodeTitle(node) };
      }
    }
  }
  if (opened && past.includes(opened)) {
    // The step keeps the name it opened with: it is also the label VS Code holds
    Object.assign(opened, { before, after, from, to, nodes: [...affected] });
    boundBytes();
    publishChange();
    return;
  }
  const step = {
    id: ++sequence,
    name: nameWithSubject(hint, changed),
    before,
    after,
    from,
    to,
    nodes: [...affected],
  };
  past.push(step);
  if (past.length > HISTORY_LIMIT) past.shift();
  future.length = 0;
  boundBytes();
  publishChange(step);
}

function outsideBuiltIns(place: Place): Place {
  const depth = place.levels.findIndex(level => isBuiltInChainId(level.chain.id));
  return depth < 0 ? place : { ...place, levels: place.levels.slice(0, depth) };
}

/** Keep the current input event and its store writes together until the field commits. */
export function historyTyping(
  target: EventTarget,
  flush?: () => void,
  opensOnChange = false
): void {
  if (applying) return;
  if (typing !== target) {
    if (typing || pending || queued) flushHistory();
    typing = target;
    waitingForChange = opensOnChange;
    pending = { before: observed ?? capture() };
    if (
      typeof Element !== 'undefined' &&
      target instanceof Element &&
      target.closest('[data-bm-param]')
    ) {
      pending.name = {
        action: 'setParam',
        subject: target.getAttribute('aria-label') ?? undefined,
      };
    }
    if (!opensOnChange) openTypingStep(target, pending);
  }
  typingFlush = flush ?? typingFlush;
  clearTimeout(timer);
  timer = setTimeout(flushHistory, 500);
}

/** The step of a field's typing exists from the first key, so a host's list has it at once */
function openTypingStep(target: EventTarget, started: Pending): void {
  const { content, place, shown } = started.before;
  let name = started.name ? nameWithSubject(started.name, shown) : undefined;
  if (!name) {
    const id =
      typeof Element !== 'undefined' && target instanceof Element
        ? target.closest('[data-node-canvas-node]')?.getAttribute('data-node-canvas-node')
        : null;
    const node = shown.find(candidate => candidate.id === id);
    name = { action: 'edit', subject: node ? nodeTitle(node) : undefined };
  }
  const step: HistoryStep = {
    id: ++sequence,
    name,
    before: content,
    after: content,
    from: place,
    to: place,
    nodes: [],
  };
  open = step;
  past.push(step);
  if (past.length > HISTORY_LIMIT) past.shift();
  future.length = 0;
  publishChange(step);
}

/** The document's content as it is now, with no step closed or made (for checks) */
export function historyContentNow(): HistorySnapshot {
  return capture().content;
}

/** The step numbers of the undo list and the redo list, each oldest first, and the skipped ones */
export function historyStepIds(): { undo: number[]; redo: number[]; skipped: ReadonlySet<number> } {
  return {
    undo: past.map(step => step.id),
    redo: [...future].reverse().map(step => step.id),
    skipped,
  };
}

/** Whether a field's typing still fills in this step */
export function isHistoryStepOpen(step: HistoryStep): boolean {
  return step === open;
}

/** The field whose typing is open */
export function historyTypingTarget(): EventTarget | undefined {
  return typing;
}

/** Drop the draft's scheduled write while keeping the edit open for its replacement. */
export function discardHistoryTypingDraft(target: EventTarget): void {
  if (typing !== target) return;
  clearTimeout(timer);
  timer = undefined;
  typingFlush = undefined;
}

export function finishHistoryTyping(target: EventTarget): void {
  if (typing === target)
    queueMicrotask(() => {
      if (typing === target) flushHistory();
    });
}

/**
 * The number of the step the page stands on: the top of the undo list, or, with every step
 * undone, the one before the first of the redo list
 */
function standingStep(): number {
  const top = past.at(-1);
  if (top) return top.id;
  const next = future.at(-1);
  return next ? next.id - 1 : sequence;
}

/** Where the history stands now: the step it stands on and the next one a redo would make */
export function historyStanding(): { standing: number; next: number | null; issued: number } {
  return { standing: standingStep(), next: future.at(-1)?.id ?? null, issued: sequence };
}

export function historySnapshot(): HistorySnapshot {
  flushHistory();
  const snapshot = (observed ?? capture()).content;
  lastSnapshot = { snapshot, seq: standingStep() };
  return snapshot;
}

/** The content the file holds (none: the file's is unknown, so the document is never clean) */
export function markHistorySaved(snapshot: HistorySnapshot | undefined): void {
  saved = snapshot;
  savedSeq = snapshot && lastSnapshot?.snapshot === snapshot ? lastSnapshot.seq : standingStep();
}

/**
 * A document restored over its file: the step that turns the file's content into the restored
 * content, so undoing it leaves the file's content. Returns the step.
 */
export function recordRestoreStep(fileContent: HistorySnapshot): HistoryStep {
  clearPending();
  observed = capture();
  const place = observed.place;
  const step: HistoryStep = {
    id: ++sequence,
    name: { action: 'restore' },
    before: fileContent,
    after: observed.content,
    from: place,
    to: place,
    nodes: [],
  };
  past.length = 0;
  future.length = 0;
  past.push(step);
  saved = fileContent;
  savedSeq = step.id - 1;
  publishChange(step);
  return step;
}

export function historyDirty(): boolean {
  return !saved || !observed || !sameHistoryContent(saved, observed.content);
}

function heldContent(
  content: Content,
  view: HeldSheet | undefined,
  chains: HeldSheet['chains']
): HeldSheet {
  const existing = new Set(content.nodes.map(node => node.id));
  const order = view?.zStack.filter(id => existing.has(id)) ?? [];
  const ordered = new Set(order);
  return {
    ...content,
    chains,
    viewport: view?.viewport ?? { x: 0, y: 0, zoom: 1 },
    zStack: [...order, ...content.nodes.filter(node => !ordered.has(node.id)).map(node => node.id)],
    nextId: nextNodeId(content.nodes),
    drafts: EMPTY_DRAFTS,
  };
}

function restore(snapshot: HistorySnapshot, place: Place, ids: string[]): void {
  flushShownSheet();
  const { activeId, held } = useSheetsStore.getState();
  const root = heldActive();
  const tab = snapshot.sheets[place.tab] ? place.tab : snapshot.tabs[0].id;
  const load = activeId !== tab || useOpenChain.getState().levels.length > 0;
  const liveSources = useSourceStore.getState().sources;
  const views = new Map(useChainsStore.getState().versions.map(v => [v.id + ' ' + v.hash, v.view]));
  const oldVersions = snapshot.chains.versions;
  const versions = oldVersions.map(version => {
    const view = views.get(version.id + ' ' + version.hash);
    return view && view !== version.view ? { ...version, view } : version;
  });
  const retainedVersions = versions.every((version, i) => version === oldVersions[i])
    ? oldVersions
    : versions;
  restoreHistoryLevels(place.levels, () => {
    useChainsStore.setState({
      ...snapshot.chains,
      versions: retainedVersions,
      revision: useChainsStore.getState().revision + 1,
    });
    const sources: Record<string, SourceRuntime> = {};
    for (const [id, source] of Object.entries(snapshot.sources)) {
      const current = sourceNow(source);
      sources[id] = liveSources[id]?.ref === current.ref ? liveSources[id] : current;
    }
    useSourceStore.setState({ sources });
    const all: Record<string, HeldSheet> = {};
    const catalogue = catalogueOf(retainedVersions);
    for (const { id } of snapshot.tabs) {
      all[id] = heldContent(snapshot.sheets[id], id === activeId ? root : held[id], catalogue);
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
  const selected = sheet.nodes.filter(node => ids.includes(node.id)).map(node => node.id);
  useSheetStore.setState({
    selected,
    connectionState: null,
    hoveredPortKey: null,
    hoveredTwin: false,
  });
  for (const fn of restoreListeners) fn(selected);
}

/** A new node's measured port can finish its placement after the edit has been captured. */
export function finishHistoryPlacement(id: string, place: () => void): void {
  if (queued || pending || typing) {
    place();
    return;
  }
  const step = past.at(-1);
  const tab = useSheetsStore.getState().activeId;
  if (
    !step ||
    future.length ||
    step.to.tab !== tab ||
    !step.nodes.includes(id) ||
    step.before.sheets[tab]?.nodes.some(node => node.id === id)
  ) {
    place();
    return;
  }
  applying++;
  try {
    place();
    settle();
    observed = capture();
    step.after = observed.content;
  } finally {
    applying--;
  }
  publishChange();
}

export function applyHistory(direction: HistoryDirection, id?: number): boolean {
  const outcome = applyHistoryStep(direction, id);
  return outcome === 'applied' || outcome === 'skipped';
}

/** Undoes or redoes the top step, which must be step `id` when given */
export function applyHistoryStep(direction: HistoryDirection, id?: number): HistoryOutcome {
  flushHistory();
  if (id !== undefined && skipped.has(id)) return 'skipped';
  const stack = direction === 'undo' ? past : future;
  const step = stack.at(-1);
  if (!step) return 'missing';
  if (id !== undefined && step.id !== id) return 'mismatch';
  const place = direction === 'undo' ? step.from : step.to;
  applying++;
  try {
    const nodes = direction === 'redo' && !step.after.sheets[step.from.tab] ? [] : step.nodes;
    restore(direction === 'undo' ? step.before : step.after, place, nodes);
    observed = capture();
    stack.pop();
    (direction === 'undo' ? future : past).push(step);
  } finally {
    applying--;
  }
  publishChange(undefined, true);
  return 'applied';
}

observed = capture();
useSheetStore.subscribe((state, previous) => {
  if (
    state.nodes !== previous.nodes ||
    state.edges !== previous.edges ||
    state.hideSpeedNotes !== previous.hideSpeedNotes ||
    state.loads !== previous.loads
  )
    watch();
});
useSheetsStore.subscribe(watch);
onDocumentLoaded(() => {
  if (keepOnLoad) {
    keepOnLoad = false;
    rewindHistory();
  } else resetHistory();
});
useChainsStore.subscribe(watch);
useSourceStore.subscribe((state, previous) => {
  if (state.sources !== previous.sources) watch();
});
useOpenChain.subscribe(watch);
