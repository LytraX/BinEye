import i18n from 'i18next';
import { create } from 'zustand';
import { useDocStore } from './doc-store';
import { canonicalJson } from '@shared/format/bitsmixer/chains';
import { isBuiltInChainId, isEmbedded, type SourceDoc } from '@shared/format/bitsmixer/schema';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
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

export const useHistoryStore = create<{
  undo: HistoryStep | undefined;
  redo: HistoryStep | undefined;
}>()(() => ({ undo: undefined, redo: undefined }));

const past: HistoryStep[] = [];
const future: HistoryStep[] = [];
const listeners = new Set<(step: HistoryStep | undefined, restored: boolean) => void>();
const restoreListeners = new Set<(ids: readonly string[]) => void>();
const sourceRewrites = new WeakMap<SourceDoc, SourceRuntime>();

let observed: Observed | undefined;
let saved: HistorySnapshot | undefined;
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
  useHistoryStore.setState({ undo: past.at(-1), redo: future.at(-1) });
}

export function resetHistory(): void {
  clearTimeout(timer);
  timer = undefined;
  typing = undefined;
  typingFlush = undefined;
  pending = undefined;
  queued = false;
  past.length = 0;
  future.length = 0;
  observed = capture();
  saved = observed.content;
  publish();
}

/** A file representation can change when a write folds an input into an embedded entry. */
export function rewriteHistorySource(previous: SourceDoc, next: SourceRuntime): void {
  if (previous !== next.ref) sourceRewrites.set(previous, next);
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

export function flushHistory(): void {
  if (applying) return;
  if (!queued && !pending && !typing) return;
  queued = false;
  clearTimeout(timer);
  timer = undefined;
  typing = undefined;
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
  if (sameHistoryContent(previous.content, next.content)) return;

  // If an operation opens a child definition, its edit belongs to the level above it.
  const before = previous.content;
  const after = next.content;
  const closed = before.tabs.find(tab => !after.sheets[tab.id]);
  let from = previous.place;
  let to = next.place;
  if (closed) from = { tab: closed.id, levels: [] };
  if (hint?.action === 'copyHere' && from.levels.some(level => isBuiltInChainId(level.chain.id))) {
    const depth = from.levels.findIndex(level => isBuiltInChainId(level.chain.id));
    from = { ...from, levels: from.levels.slice(0, depth) };
  }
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
  publishChange(step);
}

/** Keep the current input event and its store writes together until the field commits. */
export function historyTyping(target: EventTarget, flush?: () => void): void {
  if (applying) return;
  if (typing !== target) {
    if (typing || pending || queued) flushHistory();
    typing = target;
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
  }
  typingFlush = flush ?? typingFlush;
  clearTimeout(timer);
  timer = setTimeout(flushHistory, 500);
}

export function finishHistoryTyping(target: EventTarget): void {
  if (typing === target)
    queueMicrotask(() => {
      if (typing === target) flushHistory();
    });
}

export function historySnapshot(): HistorySnapshot {
  flushHistory();
  return (observed ?? capture()).content;
}

export function markHistorySaved(snapshot: HistorySnapshot | undefined): void {
  saved = snapshot;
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
  flushHistory();
  const stack = direction === 'undo' ? past : future;
  const step = stack.at(-1);
  if (!step || (id !== undefined && step.id !== id)) return false;
  const place = direction === 'undo' ? step.from : step.to;
  if (place.levels.some(level => isBuiltInChainId(level.chain.id))) {
    useDocStore.getState().set({
      message: { kind: 'error', text: i18n.t('tools.bitsmixer.history.readOnly') },
    });
    return false;
  }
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
  return true;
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
onDocumentLoaded(resetHistory);
useChainsStore.subscribe(watch);
useSourceStore.subscribe((state, previous) => {
  if (state.sources !== previous.sources) watch();
});
useOpenChain.subscribe(watch);
