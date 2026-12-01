/**
 * A chain's definition opened in place (bitsmixer-chains.md 1.6, 5.3): the breadcrumb's levels
 * over the active tab, and every edit made there.
 *
 * - **The canvas edits the definition as a sheet:** the sheet store holds the level shown, so the
 *   canvas, the picker and every node's own edits work as on a tab. The levels above are held
 *   (`above`): `above[0]` is the tab's sheet, `above[k]` the definition shown before level k.
 * - **An edit commits** when the sheet store or one of the definition's own values changes: the
 *   definition's body goes through the shared edit step (`commitDefinition`, a new version when
 *   its hash changed), refused in words when 1.4 refuses it or a holder would break it (the sheet
 *   goes back as it was). Every instance of the version, on every sheet and inside other
 *   definitions, moves to the new one, and the document hears of each commit.
 * - **What the engine computes:** from an instance, the tab's graph, its inner nodes read under
 *   the instance's path (`n5/n3`); on its own, the definition itself, its Chain inputs holding their
 *   test values (`engineScope`).
 * - **A built-in chain is read-only:** what its hash covers is refused, the bar's line flashing once
 *   per refused action; its view (pan, zoom, a monitor's size and look) is free for the session and
 *   never committed.
 * - **What's kept:** the versions the sheets and the definitions they use name, each chain's latest
 *   versions, and the versions shown; the others leave the store whenever what the sheets use
 *   changes (the format's `keptChainEntries`, as the write keeps them).
 *
 * A tab switch, or another document, leaves every level.
 */
import { create } from 'zustand';
import i18n from 'i18next';
import type {
  ChainDoc,
  ChainInputNodeDoc,
  ChainOutputNodeDoc,
  SourceDoc,
} from '@shared/format/bitsmixer/schema';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { canonicalJson, hashChain, nestedRefs } from '@shared/format/bitsmixer/chains';
import { chainInputDefaultEnd } from '@shared/tools/bitsmixer/projection';
import {
  chainReadOf,
  chainRefOf,
  chainRefusal,
  commitDefinition,
  commitRefusal,
  keptVersions,
  newChainId,
  nextPortId,
  portWireGone,
  removedPorts,
  versionKey,
  withoutRemoved,
  type ChainMove,
  type ChainRef,
  type ChainRefusal,
  type EdgeEnds,
} from '@shared/tools/bitsmixer/chain-edit';
import type { BmEdge, BmSheet, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { inlineBytes, bytesToHex } from '@shared/tools/bitsmixer/projection/inline-data';
import { specOf } from '@/bitsmixer/engine/ops';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import {
  flushShownSheet,
  movedPositionsOnly,
  setBoundaryMaker,
  setChainBringer,
  setEditGuard,
  useSheetStore,
  type SheetAction,
  type SheetState,
} from './sheet-store';
import {
  heldShown,
  runBeforeSwitch,
  setOpenHooks,
  showHeld,
  useSheetsStore,
  type HeldSheet,
} from './sheets-store';
import { useSourceStore, type SourceRuntime } from './source-store';
import { EMPTY_DRAFTS } from './param-drafts';
import { moveVersionViews, versionViewKey } from './pin-drafts';
import { catalogueOf, useChainsStore, versionOf } from './chains';
import { definitionBody, definitionSheet } from './chain-sheet';
import { useDocStore } from './doc-store';
import { newChainCopy } from './chain-copy';
import { chainTitle } from './chain-interface';
import { builtInVersions } from './builtin-versions';

export interface OpenLevel {
  notice?: string;
  /** The version shown */
  chain: ChainRef;
  /** The instance on the sheet above it was opened from; null: opened on its own */
  instance: string | null;
  /** The definition's own sources: the store's id for each of its ids */
  sourceIds: Map<string, string>;
}

export interface OpenChainState {
  levels: OpenLevel[];
  /** The sheets above the one shown: `above[0]` the tab's, `above[k]` the level before k */
  above: HeldSheet[];
  /** The bar's words after a refused edit */
  refusal: ChainRefusal | null;
  /** Counts the refused actions: each makes the bar's line flash once */
  flash: number;
}

export const useOpenChain = create<OpenChainState>()(() => ({
  levels: [],
  above: [],
  refusal: null,
  flash: 0,
}));

/**
 * The last state of the shown definition that was committed, its own values with it: a refused
 * edit goes back to it
 */
let committed: {
  nodes: BmUiNode[];
  edges: BmSheet['edges'];
  sources: Record<string, SourceRuntime | undefined>;
} | null = null;

/**
 * The sheet store as it was before the first change not yet committed: a refused edit puts its
 * nodes, wires, selection, z order and id counter back, so nothing names a node that isn't there
 */
let before: Pick<SheetState, 'nodes' | 'edges' | 'selected' | 'zStack' | 'nextId'> | null = null;

/** Takes the sheet store's state before a change, unless an earlier uncommitted one did */
function holdBefore(state: SheetState): void {
  if (before) return;
  const { nodes, edges, selected, zStack, nextId } = state;
  before = { nodes, edges, selected, zStack, nextId };
}

/** The shown definition is committed as the stores hold it now */
function markCommitted(): void {
  committed = snapshot();
  before = null;
}

function isValueNode(n: BmUiNode): n is Extract<BmUiNode, { kind: 'input' | 'input.list' }> {
  return n.kind === 'input' || n.kind === 'input.list';
}

/** The shown definition as it is now, for a refused edit to go back to */
function snapshot(): NonNullable<typeof committed> {
  const { nodes, edges } = useSheetStore.getState();
  const all = useSourceStore.getState().sources;
  const sources: Record<string, SourceRuntime | undefined> = {};
  for (const n of nodes) if (isValueNode(n) && n.source) sources[n.source] = all[n.source];
  return { nodes, edges, sources };
}

/** Set while this module changes the stores itself: no commit of its own changes */
let applying = 0;

function quietly<T>(fn: () => T): T {
  applying++;
  try {
    return fn();
  } finally {
    applying--;
  }
}

const isEffectOp = (op: string) => specOf(op)?.purity === 'effect';

export function isOpen(): boolean {
  return useOpenChain.getState().levels.length > 0;
}

function shownLevel(): OpenLevel | undefined {
  const { levels } = useOpenChain.getState();
  return levels[levels.length - 1];
}

/** Whether the definition shown is a built-in chain's (read-only) */
export function shownReadOnly(): boolean {
  const level = shownLevel();
  return !!level && isBuiltInChainId(level.chain.id);
}

/** Set while a refused action's flash is under way: the rest of that action flashes nothing */
let flashedNow = false;

/**
 * A refused edit: the bar's words, when there are any, and its line flashing once for the action
 * (an action that tries several changes still flashes once)
 */
export function refuse(refusal: ChainRefusal | null = null): void {
  const flash = !flashedNow;
  if (flash) {
    flashedNow = true;
    setTimeout(() => (flashedNow = false), 0);
  }
  useOpenChain.setState(s => ({
    refusal: refusal ?? s.refusal,
    ...(flash ? { flash: s.flash + 1 } : {}),
  }));
}

// ---- the definition's own sources in the source store -----------------------------------------

/** The Chain inputs' value editors' own sources (a field's text while it's edited) */
const scratch = new Set<string>();

/** A source for a Chain input's value editor: never the document's, gone with `dropScratch` */
export function scratchSource(): string {
  const id = useSourceStore.getState().newId();
  scratch.add(id);
  return id;
}

export function dropScratch(id: string): void {
  const store = useSourceStore.getState();
  // Removed while still known as scoped: what watches the store never takes it for a document's
  if (store.sources[id]) quietly(() => store.remove(id));
  scratch.delete(id);
}

/** Whether a source of the store is an open definition's own (never the document's) */
export function isScopedSource(id: string): boolean {
  if (scratch.has(id)) return true;
  const { levels } = useOpenChain.getState();
  if (levels.some(l => [...l.sourceIds.values()].includes(id))) return true;
  // An Input added inside the definition shown
  return (
    levels.length > 0 && useSheetStore.getState().nodes.some(n => isValueNode(n) && n.source === id)
  );
}

function putSources(definition: ChainDoc): Map<string, string> {
  const store = useSourceStore.getState();
  const ids = new Map<string, string>();
  for (const source of definition.sources) {
    const id = store.newId();
    const bytes = inlineBytes(source) ?? new Uint8Array(0);
    store.put(id, {
      ref: { ...source, id } as SourceDoc,
      state: 'ready',
      value: { hex: bytesToHex(bytes) },
      size: bytes.length,
    });
    ids.set(source.id, id);
  }
  return ids;
}

function dropSources(level: OpenLevel, nodes: readonly BmUiNode[]): void {
  const store = useSourceStore.getState();
  const ids = new Set(level.sourceIds.values());
  // An Input added inside the definition: its source is the definition's too
  for (const n of nodes) if (isValueNode(n) && n.source) ids.add(n.source);
  // The level is left already: its sources stay scoped while they go, so what watches the store
  // never takes their removal for a change of the document's
  for (const id of ids) scratch.add(id);
  try {
    for (const id of ids) if (store.sources[id]) store.remove(id);
  } finally {
    for (const id of ids) scratch.delete(id);
  }
}

/** The store's ids as the definition's own: its sources' ids, a new one's own id kept */
function localIdsOf(level: OpenLevel, definition: ChainDoc): Map<string, string> {
  const local = new Map<string, string>();
  for (const [own, store] of level.sourceIds) local.set(store, own);
  const taken = new Set(definition.sources.map(s => s.id));
  for (const n of useSheetStore.getState().nodes) {
    if (!isValueNode(n) || !n.source || local.has(n.source)) continue;
    let id = n.source;
    for (let k = 2; taken.has(id); k++) id = `${n.source}-${k}`;
    taken.add(id);
    local.set(n.source, id);
  }
  return local;
}

// ---- the instances ------------------------------------------------------------------------------

/**
 * Every instance of a moved version follows it. Its own values are only the promoted parameters
 * the new version still has: a row taken off the chain drops its value, and the inner value stands
 */
function moveNodes(nodes: BmUiNode[], moved: Map<string, ChainDoc>): BmUiNode[] {
  let changed = false;
  const next = nodes.map(n => {
    if (n.kind !== 'chain') return n;
    const to = moved.get(versionKey(n.definition));
    if (!to || to === n.definition) return n;
    changed = true;
    const removed = new Set(Object.keys(n.params).filter(id => !to.params.some(p => p.id === id)));
    const params = withoutRemoved(n.params, removed);
    const forms = withoutRemoved(n.forms, removed);
    return {
      ...n,
      definition: to,
      params,
      ...(forms ? { forms } : {}),
      raw: {
        ...n.raw,
        chain: to.id,
        hash: to.hash,
        params: withoutRemoved(n.raw.params, removed),
        ...(n.raw.forms ? { forms: withoutRemoved(n.raw.forms, removed) } : {}),
      },
    };
  });
  return changed ? next : nodes;
}

/** Every sheet's instances of the moved versions follow them, and the levels shown */
function applyMoves(moves: readonly ChainMove[]): void {
  if (!moves.length) return;
  // A version's view (a Text view's item, its encoding) is the new version's
  moveVersionViews(moves.map(m => ({ from: m.from.hash, to: m.to.hash })));
  const moved = new Map(moves.map(m => [versionKey(m.from), m.to]));
  quietly(() => {
    const sheets = useSheetsStore.getState();
    const held: Record<string, HeldSheet> = {};
    let heldChanged = false;
    for (const [id, h] of Object.entries(sheets.held)) {
      const nodes = moveNodes(h.nodes, moved);
      heldChanged ||= nodes !== h.nodes;
      held[id] = nodes === h.nodes ? h : { ...h, nodes };
    }
    if (heldChanged) useSheetsStore.setState({ held });
    const open = useOpenChain.getState();
    const above = open.above.map(h => {
      const nodes = moveNodes(h.nodes, moved);
      return nodes === h.nodes ? h : { ...h, nodes };
    });
    const levels = open.levels.map(l => {
      const to = moved.get(versionKey(l.chain));
      return to ? { ...l, chain: { id: to.id, hash: to.hash } } : l;
    });
    useOpenChain.setState({ above, levels });
    const shown = useSheetStore.getState().nodes;
    const nodes = moveNodes(shown, moved);
    if (nodes !== shown) useSheetStore.setState({ nodes });
  });
}

/** "Hex view ← DER, on Sheet 2": a wire by its two ends and where it was */
export function wireWords(
  nodes: readonly { id: string }[],
  e: EdgeEnds,
  place: string,
  ports: ReadonlyMap<string, string> = new Map(),
  instances: ReadonlySet<string> = new Set()
): string {
  const name = (id: string) => {
    const n = nodes.find(x => x.id === id) as BmUiNode | Record<string, unknown> | undefined;
    if (n && 'kind' in n) return nodeTitle(n as BmUiNode);
    const type = (n as { type?: string } | undefined)?.type;
    return type ?? id;
  };
  const end = (x: { node: string; port: string }) =>
    instances.has(x.node) ? (ports.get(x.port) ?? x.port) : name(x.node);
  return `${end(e.to)} ← ${end(e.from)}, ${i18n.t('tools.bitsmixer.chainEdit.on', { place })}`;
}

/**
 * The wires on a version's removed ports go from its instances on every sheet. Each tab's are
 * worded for the toolbar's message; a held definition's go quietly (the commit's own `dropped`
 * words them, once)
 */
function dropPortWires(version: ChainDoc, removed: ReadonlySet<string>): string[] {
  if (!removed.size) return [];
  const words: string[] = [];
  const key = versionKey(version);
  const ports = new Map<string, string>([
    ...version.sheet.nodes.flatMap(n => {
      const r = n as { type?: string; port?: string; name?: string };
      return (r.type === 'chainInput' || r.type === 'chainOutput') && r.port
        ? [[r.port, r.name ?? r.port] as [string, string]]
        : [];
    }),
    ...version.params.map(p => [p.id, p.name] as [string, string]),
  ]);
  const drop = (sheet: { nodes: BmUiNode[]; edges: BmEdge[] }, place: string | null) => {
    const ids = new Set(
      sheet.nodes.flatMap(n =>
        n.kind === 'chain' && versionKey(n.definition) === key ? [n.id] : []
      )
    );
    if (!ids.size) return sheet.edges;
    const gone = portWireGone(node => (ids.has(node) ? removed : undefined));
    const lost = sheet.edges.filter(gone);
    if (!lost.length) return sheet.edges;
    if (place !== null)
      for (const e of lost) words.push(wireWords(sheet.nodes, e, place, ports, ids));
    return sheet.edges.filter(e => !gone(e));
  };
  const tabs = useSheetsStore.getState().tabs;
  const tabName = (id: string) => tabs.find(t => t.id === id)?.displayName ?? id;
  quietly(() => {
    const sheets = useSheetsStore.getState();
    const held: Record<string, HeldSheet> = {};
    for (const [id, h] of Object.entries(sheets.held)) {
      const edges = drop(h, tabName(id));
      held[id] = edges === h.edges ? h : { ...h, edges };
    }
    useSheetsStore.setState({ held });
    const open = useOpenChain.getState();
    const above = open.above.map((h, k) => {
      const edges = drop(h, k === 0 ? tabName(sheets.activeId) : null);
      return edges === h.edges ? h : { ...h, edges };
    });
    useOpenChain.setState({ above });
  });
  return words;
}

/** Every chain instance of every sheet: the shown one, the held tabs, the held levels */
function sheetRoots(): ChainRef[] {
  const open = useOpenChain.getState();
  const roots: ChainRef[] = [];
  for (const nodes of [
    useSheetStore.getState().nodes,
    ...Object.values(useSheetsStore.getState().held).map(h => h.nodes),
    ...open.above.map(h => h.nodes),
  ])
    for (const n of nodes) if (n.kind === 'chain') roots.push(n.definition);
  return roots;
}

/**
 * What the document keeps stays, the rest goes (from the store, so from the engine); every sheet
 * takes the catalogue of what's left when it changed
 */
export function settle(): void {
  const chains = useChainsStore.getState();
  const kept = keptVersions(
    chains.versions,
    chains.unreadable,
    sheetRoots(),
    useOpenChain.getState().levels.map(l => l.chain),
    chains.superseded
  );
  if (kept.length !== chains.versions.length) chains.keepOnly(kept);
  spreadCatalogue();
}

/** Every sheet (the shown one, the held tabs, the held levels) takes the store's catalogue */
function spreadCatalogue(): void {
  const catalogue = catalogueOf(useChainsStore.getState().versions);
  quietly(() => {
    if (useSheetStore.getState().chains !== catalogue)
      useSheetStore.setState({ chains: catalogue });
    const sheets = useSheetsStore.getState();
    if (Object.values(sheets.held).some(h => h.chains !== catalogue)) {
      const held: Record<string, HeldSheet> = {};
      for (const [id, h] of Object.entries(sheets.held)) held[id] = { ...h, chains: catalogue };
      useSheetsStore.setState({ held });
    }
    if (useOpenChain.getState().above.some(h => h.chains !== catalogue))
      useOpenChain.setState(s => ({ above: s.above.map(h => ({ ...h, chains: catalogue })) }));
  });
}

/**
 * A version and those it holds into the document (an instance added from the picker, *Edit* in the
 * library's place): the ones it lacks are added as they are, each its own base, and every sheet
 * takes the catalogue. Nothing is pruned here: the instance that keeps the version comes next.
 * Refused, with the bar's flash, inside a definition the version is or holds (a chain can't hold
 * itself)
 */
export function bringVersions(version: ChainDoc, uses: readonly ChainDoc[]): boolean {
  const ids = new Set([version, ...uses].map(v => v.id));
  if (useOpenChain.getState().levels.some(l => ids.has(l.chain.id))) {
    refuse();
    return false;
  }
  const chains = useChainsStore.getState();
  const have = new Set(chains.versions.map(versionKey));
  const missing: ChainDoc[] = [];
  for (const v of [version, ...uses]) {
    if (have.has(versionKey(v))) continue;
    have.add(versionKey(v));
    missing.push(v);
  }
  if (!missing.length) return true;
  chains.setVersions({ versions: [...chains.versions, ...missing], bases: chains.bases });
  spreadCatalogue();
  return true;
}

setChainBringer(bringVersions);

/**
 * Why a chain can't leave the document now, or null: it's built in to this BinEye (not the
 * document's to delete), its instances on the sheets and its uses inside other chains (how many
 * and where), or it's open
 */
export function deleteRefusal(
  id: string
):
  | { kind: 'builtIn' }
  | { kind: 'open' }
  | { kind: 'used'; count: number; places: string[] }
  | null {
  if (isBuiltInChainId(id) && builtInVersions().has(id)) return { kind: 'builtIn' };
  const open = useOpenChain.getState();
  const places: string[] = [];
  let count = 0;
  for (const tab of documentTabs()) {
    // An instance drawn opaque (its definition unreadable here) names the chain all the same
    const n = tab.nodes.filter(
      x =>
        (x.kind === 'chain' && x.definition.id === id) ||
        (x.kind === 'opaque' &&
          (x.raw as { type?: string; chain?: unknown }).type === 'chain' &&
          (x.raw as { chain?: unknown }).chain === id)
    ).length;
    if (n) {
      count += n;
      places.push(tab.place);
    }
  }
  for (const v of useChainsStore.getState().versions) {
    if (v.id === id) continue;
    const n = v.sheet.nodes.filter(x => chainRefOf(x)?.id === id).length;
    if (n) {
      count += n;
      places.push(chainTitle(v));
    }
  }
  // An entry this BinEye can't read keeps what it names (the write keeps its targets)
  for (const raw of useChainsStore.getState().unreadable) {
    if ((raw as { id?: unknown } | null)?.id === id) continue;
    const n = nestedRefs(raw).filter(r => r.chain === id).length;
    if (n) {
      count += n;
      places.push(i18n.t('tools.bitsmixer.picker.chains.unreadableHolder'));
    }
  }
  if (count) return { kind: 'used', count, places: [...new Set(places)] };
  return open.levels.some(l => l.chain.id === id) ? { kind: 'open' } : null;
}

/**
 * *Delete chain* (2.2): every version of the id leaves the document, through the store's one path
 * that drops versions; one change of the document, and the next write leaves them out. False
 * when it's refused (`deleteRefusal`)
 */
export function deleteChain(id: string): boolean {
  if (deleteRefusal(id)) return false;
  const chains = useChainsStore.getState();
  const kept = chains.versions.filter(v => v.id !== id);
  const unreadable = chains.unreadable.some(raw => (raw as { id?: unknown } | null)?.id === id);
  if (kept.length === chains.versions.length && !unreadable) return false;
  chains.keepOnly(kept);
  useChainsStore.getState().forgetChain(id);
  spreadCatalogue();
  chainsChanged();
  return true;
}

/** What the sheets use changed (a node gone, a tab closed): what nothing keeps goes, once per task */
let settleQueued = false;
function queueSettle(): void {
  if (settleQueued) return;
  settleQueued = true;
  queueMicrotask(() => {
    settleQueued = false;
    settle();
  });
}

/**
 * How many instances of a version the document has: on its tabs, and in the other versions'
 * definitions
 */
export function usesOf(ref: ChainRef): number {
  const key = versionKey(ref);
  const open = useOpenChain.getState();
  let count = 0;
  const tabs = [
    open.above[0]?.nodes ?? useSheetStore.getState().nodes,
    ...Object.values(useSheetsStore.getState().held).map(h => h.nodes),
  ];
  for (const nodes of tabs)
    for (const n of nodes) if (n.kind === 'chain' && versionKey(n.definition) === key) count++;
  for (const v of useChainsStore.getState().versions) {
    if (versionKey(v) === key) continue;
    for (const n of v.sheet.nodes) {
      const r = chainRefOf(n);
      if (r && versionKey(r) === key) count++;
    }
  }
  return count;
}

// ---- commit -------------------------------------------------------------------------------------

/** What the document hears after a change of its chains no sheet-store change carries */
const chainListeners = new Set<() => void>();

export function onChainsChanged(fn: () => void): () => void {
  chainListeners.add(fn);
  return () => {
    chainListeners.delete(fn);
  };
}

function chainsChanged(): void {
  for (const fn of [...chainListeners]) fn();
}

/**
 * What the document hears after only a definition's view changed (a pan, a zoom): kept with the
 * version, so the next write takes it, but no change of the document's, as on a tab
 */
const viewListeners = new Set<() => void>();

export function onChainViewChanged(fn: () => void): () => void {
  viewListeners.add(fn);
  return () => {
    viewListeners.delete(fn);
  };
}

/**
 * The shown definition back as last committed: its nodes, wires and own values, and the sheet
 * store's selection, z order and id counter as they were before the refused change
 */
function revert(): void {
  if (!committed) return;
  const back = committed;
  const state = before ?? { nodes: back.nodes, edges: back.edges };
  before = null;
  quietly(() => {
    const refused = useSheetStore.getState().nodes;
    useSheetStore.setState(state);
    const store = useSourceStore.getState();
    // A source only the refused edit named (a file loaded into a new one) goes
    for (const n of refused)
      if (isValueNode(n) && n.source && !(n.source in back.sources) && store.sources[n.source])
        store.remove(n.source);
    for (const [id, source] of Object.entries(back.sources))
      if (source && store.sources[id] !== source) store.put(id, source);
  });
  reverts++;
}

/** Counts the reverts: a field shows what the definition holds again after one */
let reverts = 0;
export function revertCount(): number {
  return reverts;
}

/** Since the last commit, only the viewport changed: the nodes, the wires and the values as they were */
function onlyViewChanged(): boolean {
  if (!committed) return false;
  const now = snapshot();
  const ids = Object.keys(now.sources);
  return (
    now.nodes === committed.nodes &&
    now.edges === committed.edges &&
    ids.length === Object.keys(committed.sources).length &&
    ids.every(id => now.sources[id]?.ref === committed?.sources[id]?.ref)
  );
}

/**
 * The shown definition as the sheet store has it now, committed: a new version, or refused. A
 * built-in chain's definition never commits: its view is the session's
 */
function commitShown(): void {
  const level = shownLevel();
  const definition = level && versionOf(level.chain);
  if (!level || !definition || isBuiltInChainId(level.chain.id)) {
    before = null;
    return;
  }
  const body = shownBody(level, definition);
  // Nothing of the definition changed (a field's own flush, a selection): nothing to commit, and
  // nothing for the document to hear
  if (JSON.stringify(body) === JSON.stringify(definition)) {
    markCommitted();
    return;
  }
  commitBody(level, definition, body, onlyViewChanged());
}

/** The shown definition's body as the sheet store and its own values have it now */
function shownBody(level: OpenLevel, definition: ChainDoc): ChainDoc {
  const sheet = useSheetStore.getState();
  const sources = useSourceStore.getState().sources;
  const localIds = localIdsOf(level, definition);
  const refs = [...localIds.keys()].flatMap(id => (sources[id] ? [sources[id].ref] : []));
  return definitionBody(definition, sheet, refs, localIds);
}

/** The ids the shown definition's own sources have in it, by the source store's ids */
export function shownLocalIds(): Map<string, string> {
  const level = shownLevel();
  const definition = level && versionOf(level.chain);
  return level && definition ? localIdsOf(level, definition) : new Map();
}

/**
 * A change of the shown definition that isn't the sheet's (a promoted parameter, the card, the
 * pair): what was typed is committed first, then the version as committed, changed by `change`,
 * goes through the same step as every edit (a sheet's own change commits as it's made, so the
 * version is the sheet). Refused (the bar's line flashing) in a built-in chain. True when it
 * stands
 */
export function editShown(change: (body: ChainDoc) => ChainDoc): boolean {
  if (!shownLevel()) return false;
  if (isBuiltInChainId((shownLevel() as OpenLevel).chain.id)) {
    refuse();
    return false;
  }
  commitPendingTyping();
  const level = shownLevel();
  const definition = level && versionOf(level.chain);
  if (!level || !definition) return false;
  const body = change(definition);
  if (JSON.stringify(body) === JSON.stringify(definition)) {
    markCommitted();
    return true;
  }
  return commitBody(level, definition, body, false);
}

/**
 * A change of the shown sheet with one of what isn't the sheet's, as one edit: `sheet` changes the
 * sheet store, then the definition as the sheet now has it, changed by `change`, goes through the
 * edit step. Refused, the sheet is back as it was
 */
export function editShownWith(
  sheet: () => void,
  change: (body: ChainDoc) => ChainDoc,
  uses: readonly ChainDoc[] = []
): boolean {
  if (!shownLevel()) return false;
  if (isBuiltInChainId((shownLevel() as OpenLevel).chain.id)) {
    refuse();
    return false;
  }
  commitPendingTyping();
  const level = shownLevel();
  const definition = level && versionOf(level.chain);
  if (!level || !definition) return false;
  applyQuietly(sheet);
  const body = change(shownBody(level, definition));
  if (!uses.length && JSON.stringify(body) === JSON.stringify(definition)) {
    markCommitted();
    return true;
  }
  return commitBody(level, definition, body, false, uses);
}

/** A body of the shown definition through the edit step: a new version, or refused */
function commitBody(
  level: OpenLevel,
  definition: ChainDoc,
  body: ChainDoc,
  viewOnly: boolean,
  uses: readonly ChainDoc[] = []
): boolean {
  const chains = withUses(uses);
  const own = chainRefusal(body, chains.versions, { isEffectOp });
  const commit = own ? null : commitDefinition(chains, level.chain, body);
  const refusal = own ?? (commit && commitRefusal(commit, chains.unreadable, { isEffectOp }));
  if (refusal || !commit) {
    revert();
    refuse(refusal);
    return false;
  }
  const dropped = dropPortWires(definition, removedPorts(definition, commit.version));
  for (const d of commit.dropped) {
    const holder = commit.state.versions.find(v => versionKey(v) === versionKey(d.definition));
    if (holder) dropped.push(wireWords(holder.sheet.nodes, d, chainTitle(holder)));
  }
  chains.setVersions(commit.state);
  chains.supersede(commit.moves);
  applyMoves(commit.moves);
  if (dropped.length) {
    useDocStore.getState().set({
      message: {
        kind: 'info',
        text: i18n.t('tools.bitsmixer.chainEdit.wiresDropped', {
          count: dropped.length,
          wires: dropped.join('; '),
        }),
      },
    });
  }
  settle();
  markCommitted();
  if (useOpenChain.getState().refusal) useOpenChain.setState({ refusal: null });
  if (viewOnly) for (const fn of [...viewListeners]) fn();
  else chainsChanged();
  return true;
}

/**
 * A version's presentation changed from outside its sheet (its name renamed in an instance's
 * title): the same step as every edit; the same hash, so no new version, and every instance shows
 * it at once. The document is changed. Refused for a built-in chain
 */
export function editVersion(
  ref: ChainRef,
  change: (version: ChainDoc) => ChainDoc,
  uses: readonly ChainDoc[] = []
): boolean {
  const level = shownLevel();
  if (level && versionKey(level.chain) === versionKey(ref)) {
    if (!uses.length) return editShown(change);
    commitPendingTyping();
    const definition = versionOf(ref);
    if (!definition || shownReadOnly()) return false;
    return commitBody(level, definition, change(shownBody(level, definition)), false, uses);
  }
  const version = versionOf(ref);
  if (!version) return false;
  if (isBuiltInChainId(ref.id)) {
    refuse();
    return false;
  }
  const body = change(version);
  if (JSON.stringify(body) === JSON.stringify(version)) return true;
  const chains = withUses(uses);
  const own = chainRefusal(body, chains.versions, { isEffectOp });
  const commit = own ? null : commitDefinition(chains, ref, body);
  const refusal = own ?? (commit && commitRefusal(commit, chains.unreadable, { isEffectOp }));
  if (refusal || !commit) {
    refuse(refusal);
    return false;
  }
  chains.setVersions(commit.state);
  chains.supersede(commit.moves);
  applyMoves(commit.moves);
  settle();
  chainsChanged();
  return true;
}

function withUses(uses: readonly ChainDoc[]) {
  const chains = useChainsStore.getState();
  if (!uses.length) return chains;
  const byKey = new Map(chains.versions.map(v => [versionKey(v), v]));
  for (const version of uses) byKey.set(versionKey(version), version);
  const versions = [...byKey.values()];
  return { ...chains, versions };
}

/** The document hears of a change of its chains no sheet-store change carries (a Collapse) */
export function tellChainsChanged(): void {
  chainsChanged();
}

/**
 * The shown definition committed now, after this module's caller changed the sheet store
 * quietly: false when it was refused (the sheet is back as it was)
 */
export function commitShownNow(): boolean {
  const before = reverts;
  commitShown();
  return reverts === before;
}

const withoutView = (chain: ChainDoc) => ({ ...chain, view: undefined });

/** A viewport commit can refresh an instance with the same definition and a different viewport. */
function sameCollapseNodes(now: BmUiNode[], then: BmUiNode[]): boolean {
  if (now === then) return true;
  return (
    now.length === then.length &&
    now.every((node, i) => {
      const previous = then[i];
      if (node === previous) return true;
      if (node.kind !== 'chain' || previous?.kind !== 'chain') return false;
      return (
        canonicalJson({ ...node, definition: withoutView(node.definition) }) ===
        canonicalJson({ ...previous, definition: withoutView(previous.definition) })
      );
    })
  );
}

/** Capture one collapse across the sheet and chain stores, including the parent of a nested collapse. */
export function collapseCheckpoint(): (instance: string) => () => boolean {
  const chainState = useChainsStore.getState();
  const sheet = heldShown();
  const { selected } = useSheetStore.getState();
  const { tabs, activeId, documentLoad, held } = useSheetsStore.getState();
  const { levels, above } = useOpenChain.getState();
  const { sources } = snapshot();
  const depth = levels.length;
  return instance => {
    const collapsed = useChainsStore.getState();
    const after = useOpenChain.getState();
    const parent = after.above[depth] ?? heldShown();
    const child = useSheetStore.getState();
    const otherTabs = useSheetsStore.getState().held;
    return () => {
      commitPendingTyping();
      const current = useSheetsStore.getState();
      const open = useOpenChain.getState();
      const inside = open.levels.length === depth + 1 && open.levels[depth]?.instance === instance;
      const here = inside ? open.above[depth] : useSheetStore.getState();
      const chains = useChainsStore.getState();
      // The inverse applies while the collapsed sheet and its versions are still current.
      if (
        current.documentLoad !== documentLoad ||
        current.tabs !== tabs ||
        current.activeId !== activeId ||
        (!inside && open.levels.length !== depth) ||
        here?.edges !== parent.edges ||
        !sameCollapseNodes(here.nodes, parent.nodes) ||
        (inside && !sameCollapseNodes(useSheetStore.getState().nodes, child.nodes))
      )
        return false;
      if (
        current.held !== otherTabs &&
        Object.entries(otherTabs).some(([id, tab]) => {
          const now = current.held[id];
          return (
            !now ||
            now.viewport !== tab.viewport ||
            now.edges !== tab.edges ||
            !sameCollapseNodes(now.nodes, tab.nodes)
          );
        })
      )
        return false;
      if (
        chains.revision !== collapsed.revision &&
        (canonicalJson(chains.versions.map(withoutView)) !==
          canonicalJson(collapsed.versions.map(withoutView)) ||
          canonicalJson(chains.bases) !== canonicalJson(collapsed.bases))
      )
        return false;
      if (inside) goTo(depth);
      quietly(() => {
        for (const [id, source] of Object.entries(sources)) {
          if (source && !useSourceStore.getState().sources[id])
            useSourceStore.getState().put(id, source);
        }
        useChainsStore.setState({
          versions: chainState.versions,
          bases: chainState.bases,
          superseded: chainState.superseded,
          remembered: chainState.remembered,
          edited: chainState.edited,
          revision: useChainsStore.getState().revision + 1,
        });
        useSheetsStore.setState({ held });
        useOpenChain.setState({ levels, above, refusal: null });
        showHeld(sheet);
        useSheetStore.setState({ selected });
      });
      settle();
      if (isOpen()) markCommitted();
      chainsChanged();
      return true;
    };
  };
}

/** The version shown, when a definition is */
export function shownChain(): ChainRef | null {
  return shownLevel()?.chain ?? null;
}

/**
 * Changes the stores without this module taking them for an edit of the shown definition; the
 * sheet store's state before is what a refusal of the commit that follows puts back
 */
export function applyQuietly<T>(fn: () => T): T {
  holdBefore(useSheetStore.getState());
  return quietly(fn);
}

/**
 * A typed constant commits once typing pauses, as a field's edit does: a version per keystroke would
 * only be hashed and sent to be dropped again. What reads the document first commits it
 * (`commitPendingTyping`, the document's input flush)
 */
const TYPING_COMMIT_MS = 500;
let typingTimer: ReturnType<typeof setTimeout> | null = null;
let committingPositions = false;

/** Definition commits for a drag refresh instance layout without changing the engine graph. */
export function positionCommitInProgress(): boolean {
  return committingPositions;
}

export function commitPendingTyping(): void {
  if (!typingTimer) return;
  clearTimeout(typingTimer);
  typingTimer = null;
  commitShown();
}

// The sheet shown and the definition's own values: each real change is an edit of the definition
useSheetStore.subscribe((s, prev) => {
  if (applying || s.loads !== prev.loads) return;
  if (!isOpen()) {
    // A tab's change of what it uses: unused versions go
    if (s.nodes !== prev.nodes) queueSettle();
    return;
  }
  if (s.nodes === prev.nodes && s.edges === prev.edges && s.viewport === prev.viewport) return;
  if (typingTimer) {
    // What was typed commits on its own first, on the sheet as it was before this change: a
    // refusal of the change then puts back the sheet, never the typing
    const now = { nodes: s.nodes, edges: s.edges, viewport: s.viewport };
    quietly(() =>
      useSheetStore.setState({ nodes: prev.nodes, edges: prev.edges, viewport: prev.viewport })
    );
    commitPendingTyping();
    quietly(() => useSheetStore.setState(now));
  }
  holdBefore(prev);
  committingPositions = s.edges === prev.edges && movedPositionsOnly(s.nodes, prev.nodes);
  try {
    commitShown();
  } finally {
    committingPositions = false;
  }
});
useSheetsStore.subscribe((s, prev) => {
  if (!applying && (s.held !== prev.held || s.tabs !== prev.tabs)) queueSettle();
});
useSourceStore.subscribe((s, prev) => {
  if (applying || !isOpen() || s.sources === prev.sources) return;
  const level = shownLevel();
  if (!level) return;
  const own = new Set(level.sourceIds.values());
  for (const n of useSheetStore.getState().nodes) if (isValueNode(n) && n.source) own.add(n.source);
  for (const id of own) {
    if (s.sources[id]?.ref === prev.sources[id]?.ref) continue;
    // A built-in chain's constant typed into: the value goes back
    if (shownReadOnly()) {
      const before = prev.sources[id];
      quietly(() => {
        if (before) useSourceStore.getState().put(id, before);
        else useSourceStore.getState().remove(id);
      });
      reverts++;
      refuse();
      return;
    }
    if (typingTimer) clearTimeout(typingTimer);
    typingTimer = setTimeout(() => {
      typingTimer = null;
      commitShown();
    }, TYPING_COMMIT_MS);
    // The document is changed now, as by typing on a sheet: its write and its prompts commit
    // what waits here first (`commitPendingTyping`, its input flush)
    chainsChanged();
    return;
  }
});

/** What a built-in chain's definition lets change: its view, never what its hash covers */
const VIEW_ACTIONS: ReadonlySet<SheetAction> = new Set<SheetAction>([
  'resizeNode',
  'setMonitorEncoding',
  'setEntropyView',
  'setAdvanced',
]);

setEditGuard(action => {
  if (applying || !shownReadOnly() || VIEW_ACTIONS.has(action)) return true;
  refuse();
  return false;
});

/** A new Chain input or output: the next port id never used in the chain, last in the order */
setBoundaryMaker((kind, nodes) => {
  const level = shownLevel();
  const definition = level && versionOf(level.chain);
  if (!definition) return null;
  const input = kind === 'chainInput';
  // Ports made since the last commit count too
  const shown = definition.sheet.nodes.concat(
    nodes.flatMap(n => (n.kind === 'chainInput' || n.kind === 'chainOutput' ? [n.raw] : []))
  );
  const port = nextPortId(
    { ...definition, sheet: { ...definition.sheet, nodes: shown } },
    input ? 'i' : 'o'
  );
  const order =
    Math.max(
      -1,
      ...nodes.flatMap(n => (n.kind === kind ? [(n.raw as { order: number }).order] : []))
    ) + 1;
  const name = input ? `Input ${port.slice(1)}` : `Output ${port.slice(1)}`;
  return {
    id: '',
    x: 0,
    y: 0,
    type: kind,
    port,
    name,
    order,
    valueType: 'bytes',
  } as ChainInputNodeDoc | ChainOutputNodeDoc;
});

// ---- levels -------------------------------------------------------------------------------------

function pushLevel(chain: ChainRef, instance: string | null, notice?: string): boolean {
  runBeforeSwitch();
  flushShownSheet();
  commitPendingTyping();
  // A commit just made may have moved the version opened
  const moved = useSheetStore.getState().nodes.find(n => n.id === instance);
  const definition = versionOf(
    moved?.kind === 'chain' ? { id: moved.definition.id, hash: moved.definition.hash } : chain
  );
  if (!definition) return false;
  chain = { id: definition.id, hash: definition.hash };
  const held = heldShown();
  const sourceIds = quietly(() => putSources(definition));
  const chains = useChainsStore.getState();
  const sheet = definitionSheet(
    definition,
    chainReadOf(chains.versions, chains.unreadable),
    sourceIds
  );
  useOpenChain.setState(s => ({
    levels: [...s.levels, { chain, instance, sourceIds, notice }],
    above: [...s.above, held],
    refusal: null,
  }));
  quietly(() =>
    showHeld({
      ...sheet,
      chains: catalogueOf(useChainsStore.getState().versions),
      zStack: sheet.nodes.map(n => n.id),
      nextId: undefined as unknown as number,
      drafts: EMPTY_DRAFTS,
    } as HeldSheet)
  );
  markCommitted();
  return true;
}

/** Back to `depth` levels (0: the tab) */
export function goTo(depth: number): void {
  while (useOpenChain.getState().levels.length > Math.max(0, depth)) popLevel();
}

function popLevel(): void {
  const open = useOpenChain.getState();
  const level = open.levels[open.levels.length - 1];
  const held = open.above[open.above.length - 1];
  if (!level || !held) return;
  runBeforeSwitch();
  // The viewport waiting to be committed goes to the definition shown first, and what was typed
  flushShownSheet();
  commitPendingTyping();
  const nodes = useSheetStore.getState().nodes;
  useOpenChain.setState({
    levels: open.levels.slice(0, -1),
    above: open.above.slice(0, -1),
    refusal: null,
  });
  // The level above is shown before the definition's own values go, so nothing in between
  // computes the definition as if it were the level above
  quietly(() => showHeld(held));
  quietly(() => dropSources(level, nodes));
  committed = isOpen() ? snapshot() : null;
  before = null;
  // A New chain left, a copy shown no more: what nothing keeps goes
  settle();
}

/** Up one level (Escape outside a field) */
export function up(): void {
  goTo(useOpenChain.getState().levels.length - 1);
}

/** Opens an instance of the sheet shown; `select`: a node inside to select */
export function openInstance(instance: string, select?: string, notice?: string): boolean {
  const node = useSheetStore.getState().nodes.find(n => n.id === instance);
  if (node?.kind !== 'chain') return false;
  if (!pushLevel({ id: node.definition.id, hash: node.definition.hash }, instance, notice))
    return false;
  if (select) useSheetStore.getState().select(select, false);
  return true;
}

/**
 * Opens a path of instances from the sheet shown (`n5/n3`, an error's target) and selects the node
 * there
 */
export function openPath(path: string, select?: string): boolean {
  const ids = path.split('/').filter(Boolean);
  for (let k = 0; k < ids.length; k++) {
    if (!openInstance(ids[k], k === ids.length - 1 ? select : undefined)) return false;
  }
  return true;
}

/** Opens a version on its own: its Chain inputs give their test values */
export function openAlone(chain: ChainRef): boolean {
  return pushLevel(chain, null);
}

/**
 * Whether *Use a copy here* is offered on the level shown: the level holding it must be editable
 * (a tab, or a document's chain). Inside a built-in chain, its outer chain is copied first
 */
export function copyOffered(): boolean {
  const { levels } = useOpenChain.getState();
  const level = levels[levels.length - 1];
  if (!level) return false;
  if (!level.instance) return true;
  const outer = levels[levels.length - 2];
  return !outer || !isBuiltInChainId(outer.chain.id);
}

/**
 * *Use a copy here*: the instance the shown level was opened from gets a copy of the chain under a
 * new id (its name with " (copy)", its lineage kept, its own base); the other instances keep the
 * old version, and editing goes on in the copy. A level opened on its own: the copy is shown in
 * its place. Never inside a built-in chain (`copyOffered`)
 */
export function copyHere(): void {
  if (!copyOffered()) return;
  const open = useOpenChain.getState();
  const depth = open.levels.length;
  const level = open.levels[depth - 1];
  const definition = level && versionOf(level.chain);
  if (!level || !definition) return;
  const copy = newChainCopy(definition);
  const chains = useChainsStore.getState();
  // A refusal puts all of it back: the versions as they were, and the levels naming the version
  const before = {
    versions: chains.versions,
    bases: chains.bases,
    edited: chains.edited,
  };
  chains.setVersions({ versions: [...chains.versions, copy], bases: chains.bases });
  const ref = { id: copy.id, hash: copy.hash };
  const above = open.above[depth - 1];
  if (level.instance && above) {
    const nodes = above.nodes.map(n =>
      n.id === level.instance && n.kind === 'chain'
        ? { ...n, definition: copy, raw: { ...n.raw, chain: copy.id, hash: copy.hash } }
        : n
    );
    useOpenChain.setState({
      above: open.above.map((h, k) => (k === depth - 1 ? { ...h, nodes } : h)),
      levels: open.levels.map((l, k) => (k === depth - 1 ? { ...l, chain: ref } : l)),
      refusal: null,
    });
    // An instance inside a definition: that definition changes too, a new version of it
    const outer = open.levels[depth - 2];
    const outerVersion = outer && versionOf(outer.chain);
    if (outer && outerVersion) {
      const body: ChainDoc = {
        ...outerVersion,
        sheet: {
          ...outerVersion.sheet,
          nodes: outerVersion.sheet.nodes.map(n =>
            n.id === level.instance ? { ...n, chain: copy.id, hash: copy.hash } : n
          ),
        },
      };
      const now = useChainsStore.getState();
      const commit = commitDefinition(now, outer.chain, body);
      const refusal = commitRefusal(commit, now.unreadable, { isEffectOp });
      if (refusal) {
        useChainsStore.setState({ ...before, revision: useChainsStore.getState().revision + 1 });
        useOpenChain.setState({ above: open.above, levels: open.levels });
        refuse(refusal);
        return;
      }
      now.setVersions(commit.state);
      now.supersede(commit.moves);
      applyMoves(commit.moves);
    }
  } else {
    useOpenChain.setState({
      levels: open.levels.map((l, k) => (k === depth - 1 ? { ...l, chain: ref } : l)),
      refusal: null,
    });
  }
  settle();
  chainsChanged();
}

/** The next "Chain N" no chain of the document is named */
function newChainName(): string {
  const names = new Set(useChainsStore.getState().versions.map(v => v.card.name));
  let n = 1;
  while (names.has(`Chain ${n}`)) n++;
  return `Chain ${n}`;
}

/**
 * *New chain*: an empty definition with one Chain input and one Chain output, opened on its own.
 * It's the chain's latest version, so the document keeps it though nothing uses it yet (2.2)
 */
export function newChain(): void {
  goTo(0);
  const body: ChainDoc = {
    id: newChainId(),
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: newChainName() },
    inputs: [{ port: 'i1', node: 'c1' }],
    outputs: [{ port: 'o1', node: 'c2' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        {
          id: 'c1',
          type: 'chainInput',
          x: 0,
          y: 80,
          port: 'i1',
          name: 'Input',
          order: 0,
          valueType: 'bytes',
        },
        {
          id: 'c2',
          type: 'chainOutput',
          x: 420,
          y: 80,
          port: 'o1',
          name: 'Output',
          order: 0,
          valueType: 'bytes',
        },
      ],
      edges: [],
    },
    sources: [],
    view: { zoom: 1, pan: { x: 80, y: 40 } },
    lastPorts: { i: 1, o: 1 },
  } as ChainDoc;
  const version = { ...body, hash: hashChain(body) };
  const chains = useChainsStore.getState();
  chains.setVersions({ versions: [...chains.versions, version], bases: chains.bases });
  openAlone({ id: version.id, hash: version.hash });
  chainsChanged();
}

// ---- the engine's view --------------------------------------------------------------------------

export interface EngineScope {
  /** The sheet the engine computes */
  sheet: BmSheet;
  /** It's a definition on its own: its Chain inputs give their test values */
  alone: boolean;
  /** The shown sheet's nodes are the engine's under this path (`n5/n3/`), or '' */
  prefix: string;
  /** The version whose inner nodes the shown sheet's are, when `prefix` isn't '' */
  inner: ChainRef | null;
  /** The version opened on its own the engine computes, when `alone` */
  base: ChainRef | null;
}

/** The deepest level opened on its own: the engine computes from it down (-1: from the tab) */
export function baseLevel(levels: readonly OpenLevel[]): number {
  for (let k = levels.length - 1; k >= 0; k--) if (levels[k].instance === null) return k;
  return -1;
}

export function engineScope(): EngineScope {
  const { levels, above } = useOpenChain.getState();
  const shown = useSheetStore.getState();
  const shownSheet: BmSheet = { nodes: shown.nodes, edges: shown.edges, chains: shown.chains };
  if (!levels.length)
    return { sheet: shownSheet, alone: false, prefix: '', inner: null, base: null };
  const base = baseLevel(levels);
  const last = levels.length - 1;
  const held = base === last ? null : above[base + 1];
  const sheet: BmSheet = held
    ? { nodes: held.nodes, edges: held.edges, chains: shown.chains }
    : shownSheet;
  const path = levels.slice(base + 1).map(l => l.instance as string);
  return {
    sheet,
    alone: base >= 0,
    prefix: path.length ? path.join('/') + '/' : '',
    inner: path.length ? levels[last].chain : null,
    base: base >= 0 ? levels[base].chain : null,
  };
}

/**
 * A shown node's own page state's key (a Text view's item, its Auto encoding, a copy's probe): its
 * id on a tab; inside a definition, the version's (`versionViewKey`), so it's never a tab node's of
 * the same id, and every instance of the version shares it as the engine does
 */
export function pageStateKey(id: string): string {
  const level = shownLevel();
  return level ? versionViewKey(level.chain.hash, id) : id;
}

/**
 * Where a wire's value comes from in the engine: its converter when one runs on it, else its start
 * through its reroutes (graph-glue.ts's rules, given by the runtime)
 */
let wireSource: (sheet: BmSheet, edge: BmEdge) => { node: string; port: string } | null = (
  _sheet,
  edge
) => edge.from;

export function setWireSource(fn: typeof wireSource): void {
  wireSource = fn;
}

/**
 * A Chain input of the definition shown, opened from an instance, as the engine reads it: the wire
 * into the instance's port on the sheet above (its converter when one runs; and above that, while
 * that's a Chain input too), else its default inside (the projection's `chainInputDefaultEnd`: a
 * list's producer, or the boundary holding a scalar), else nothing (`none`). On a definition
 * opened on its own, `none` for a Chain input with neither a test value nor a default. Null
 * otherwise: on a tab, a node that isn't a Chain input, or one that reads itself
 */
export function chainInputSource(
  id: string
): { end: { node: string; port: string } } | { none: true } | null {
  const { levels, above } = useOpenChain.getState();
  const base = baseLevel(levels);
  let level = levels.length - 1;
  let node = id;
  let nodes: readonly BmUiNode[] = useSheetStore.getState().nodes;
  while (level > base) {
    const boundary = nodes.find(n => n.id === node);
    if (boundary?.kind !== 'chainInput') return null;
    const sheet = above[level];
    if (!sheet) return null;
    const instance = levels[level].instance;
    const edge = sheet.edges.find(e => e.to.node === instance && e.to.port === boundary.raw.port);
    if (!edge) {
      const own = chainInputDefaultEnd(boundary.raw, boundary.id);
      if (!own) return { none: true };
      const path = levels.slice(base + 1, level + 1).map(l => l.instance as string);
      return { end: { node: [...path, own.node].join('/'), port: own.port } };
    }
    const end = wireSource({ nodes: sheet.nodes, edges: sheet.edges, chains: sheet.chains }, edge);
    if (!end) return { none: true };
    const from = sheet.nodes.find(n => n.id === end.node);
    if (from?.kind === 'chainInput' && level - 1 > base) {
      node = from.id;
      nodes = sheet.nodes;
      level--;
      continue;
    }
    // A Chain input of the definition opened on its own: its test value, else its default
    if (from?.kind === 'chainInput' && !aloneValue(from.raw)) return { none: true };
    const path = levels.slice(base + 1, level).map(l => l.instance as string);
    return { end: { node: [...path, end.node].join('/'), port: end.port } };
  }
  // The shown level is the definition opened on its own: a Chain input with neither value gives
  // nothing (`projectAlone`), the others are their own engine nodes
  if (base >= 0 && level === base) {
    const boundary = nodes.find(n => n.id === node);
    if (boundary?.kind === 'chainInput' && !aloneValue(boundary.raw)) return { none: true };
  }
  return null;
}

/** A Chain input's value in a definition opened on its own: its test value, else its default */
function aloneValue(raw: ChainInputNodeDoc): boolean {
  return !!(raw.test ?? raw.default);
}

/** The engine's end a Chain input of the definition shown reads (`chainInputSource`), or null */
export function chainInputEnd(id: string): { node: string; port: string } | null {
  const source = chainInputSource(id);
  return source && 'end' in source ? source.end : null;
}

/**
 * Whether a node of the sheet shown has a value as a Chain input: false inside an instance when
 * its port is unwired and it has no default, and on a definition opened on its own when it has
 * neither a test value nor a default, so it and what it feeds say "no input" as on a sheet
 */
export function chainInputHasValue(id: string): boolean {
  const source = chainInputSource(id);
  return !source || 'end' in source;
}

/**
 * The node an engine path names on the levels open: its node on the sheet that holds it, along the
 * instances opened; an instance not opened names itself. Undefined when no level holds it
 */
export function nodeOfEnginePath(path: string): BmUiNode | undefined {
  const { levels, above } = useOpenChain.getState();
  const shown = useSheetStore.getState().nodes;
  const last = levels.length - 1;
  const base = baseLevel(levels);
  const sheetAt = (k: number) => (k === last ? shown : above[k + 1]?.nodes);
  let nodes = levels.length ? (base >= 0 ? sheetAt(base) : above[0]?.nodes) : shown;
  let level = base;
  const ids = path.split('/');
  for (let k = 0; k < ids.length; k++) {
    const node = nodes?.find(n => n.id === ids[k]);
    if (!node || k === ids.length - 1) return node;
    if (levels[level + 1]?.instance !== ids[k]) return node;
    level++;
    nodes = sheetAt(level);
  }
  return undefined;
}

/**
 * The active tab's sheet while a definition is shown over it, changed in place (Remove the link):
 * the held tab, as `above[0]`
 */
function updateRoot(fn: (sheet: HeldSheet) => HeldSheet): void {
  const open = useOpenChain.getState();
  if (!open.above[0]) return;
  const next = fn(open.above[0]);
  if (next !== open.above[0]) useOpenChain.setState({ above: [next, ...open.above.slice(1)] });
}

setOpenHooks({
  root: () => (isOpen() ? (useOpenChain.getState().above[0] ?? null) : null),
  updateRoot,
  leave: () => goTo(0),
  // Another document is shown: what was typed was committed before by the way out (the document's
  // input flush), or is discarded with the document (Revert)
  discard: () => {
    if (typingTimer) clearTimeout(typingTimer);
    typingTimer = null;
    const open = useOpenChain.getState();
    quietly(() => {
      for (const level of open.levels) dropSources(level, []);
    });
    useOpenChain.setState({ levels: [], above: [], refusal: null });
    committed = null;
    before = null;
  },
});

// ---- a version taken from a source ---------------------------------------------------------------

/** One tab of the document as it is now: the active one's sheet even while a definition is shown */
export interface DocumentTab {
  id: string;
  place: string;
  nodes: readonly BmUiNode[];
  edges: readonly BmEdge[];
}

/** Every tab of the document, in its order */
export function documentTabs(): DocumentTab[] {
  const sheets = useSheetsStore.getState();
  const open = useOpenChain.getState();
  const shown = useSheetStore.getState();
  return sheets.tabs.flatMap(tab => {
    const sheet =
      tab.id === sheets.activeId
        ? (open.above[0] ?? { nodes: shown.nodes, edges: shown.edges })
        : sheets.held[tab.id];
    return sheet
      ? [{ id: tab.id, place: tab.displayName, nodes: sheet.nodes, edges: sheet.edges }]
      : [];
  });
}

/** The instances of a version on the document's tabs (never inside a definition) */
export function tabInstancesOf(ref: ChainRef): { tab: string; node: string }[] {
  const key = versionKey(ref);
  return documentTabs().flatMap(t =>
    t.nodes.flatMap(n =>
      n.kind === 'chain' && versionKey(n.definition) === key ? [{ tab: t.id, node: n.id }] : []
    )
  );
}

/** Where a node an action names is: a tab's (`tab`), or inside the definition shown */
export type InstancePlace = { tab: string } | { shown: true };

/** Names the instances an action takes, by place and node id */
export type InstancePicker = (place: InstancePlace, node: string) => boolean;

/** Whether an instance `picked` names is at `ref` inside the definition shown */
function pickedShown(ref: ChainRef, picked: InstancePicker): boolean {
  const key = versionKey(ref);
  return (
    isOpen() &&
    useSheetStore
      .getState()
      .nodes.some(
        n => n.kind === 'chain' && versionKey(n.definition) === key && picked({ shown: true }, n.id)
      )
  );
}

/** Whether an instance `picked` names is at `ref` on the document's tabs */
function pickedOnTabs(ref: ChainRef, picked: InstancePicker): boolean {
  return tabInstancesOf(ref).some(({ tab, node }) => picked({ tab }, node));
}

/** Whether an instance `picked` names is at `ref`, inside the definition shown or on a tab */
export function pickedAt(ref: ChainRef, picked: InstancePicker): boolean {
  return pickedShown(ref, picked) || pickedOnTabs(ref, picked);
}

export interface TakeResult {
  refusal: ChainRefusal | null;
  /** The instances that took it */
  moved: number;
  /** The wires that went with removed ports, in words */
  dropped: string[];
}

/**
 * A source's version taken whole (an update, *Revert*, *Keep both*, *Use that one*): it comes into
 * the document through the shared step (`commitDefinition`'s `take`), with the versions it holds,
 * and only the instances `picked` names move to it, losing their wires on removed ports and their
 * values of removed parameters. An instance inside the definition shown changes that definition (a
 * new version of it, as any edit there). One edit: the document hears once
 */
export function takeVersionFor(
  from: ChainRef,
  version: ChainDoc,
  uses: readonly ChainDoc[],
  picked: InstancePicker
): TakeResult {
  const chains = useChainsStore.getState();
  const before = chains.versions.find(v => versionKey(v) === versionKey(from));
  if (!before) return { refusal: null, moved: 0, dropped: [] };
  const inDefinition = pickedShown(from, picked);
  const level = shownLevel();
  if (inDefinition && level && shownReadOnly()) {
    const refusal: ChainRefusal = {
      key: 'tools.bitsmixer.chainEdit.refused.builtIn',
      values: { name: chainTitle(versionOf(level.chain) ?? before) },
    };
    refuse(refusal);
    return { refusal, moved: 0, dropped: [] };
  }
  if (!inDefinition && !pickedOnTabs(from, picked)) return { refusal: null, moved: 0, dropped: [] };
  const commit = commitDefinition(chains, from, version, { take: { uses } });
  const refusal = commitRefusal(commit, chains.unreadable, { isEffectOp }, builtInVersions());
  if (refusal) return { refusal, moved: 0, dropped: [] };
  const to = commit.version;
  const removed = removedPorts(before, to);
  const key = versionKey(from);
  const ports = new Map<string, string>([
    ...before.sheet.nodes.flatMap(n => {
      const r = n as { type?: string; port?: string; name?: string };
      return (r.type === 'chainInput' || r.type === 'chainOutput') && r.port
        ? [[r.port, r.name ?? r.port] as [string, string]]
        : [];
    }),
    ...before.params.map(p => [p.id, p.name] as [string, string]),
  ]);
  const dropped: string[] = [];
  let moved = 0;
  /**
   * An instance at the version taken: the read's words on its content (an edit outside BinEye)
   * were about the version it leaves, so they go with it
   */
  const taken = (n: BmUiNode): BmUiNode => {
    const next = moveNodes([n], new Map([[key, to]]))[0];
    if (next.kind !== 'chain' || !next.chainNotice) return next;
    const { chainNotice: _said, ...rest } = next;
    void _said;
    return rest;
  };
  /** A sheet's picked instances moved, their wires on removed ports gone (worded at `place`) */
  const moveIn = <S extends { nodes: BmUiNode[]; edges: BmEdge[] }>(
    sheet: S,
    place: InstancePlace,
    words: string
  ): S => {
    const ids = new Set(
      sheet.nodes.flatMap(n =>
        n.kind === 'chain' && versionKey(n.definition) === key && picked(place, n.id) ? [n.id] : []
      )
    );
    if (!ids.size) return sheet;
    moved += ids.size;
    const nodes = sheet.nodes.map(n => (ids.has(n.id) ? taken(n) : n));
    const gone = portWireGone(node => (ids.has(node) ? removed : undefined));
    const lost = sheet.edges.filter(gone);
    for (const e of lost) dropped.push(wireWords(sheet.nodes, e, words, ports, ids));
    return {
      ...sheet,
      nodes,
      edges: lost.length ? sheet.edges.filter(e => !gone(e)) : sheet.edges,
    };
  };

  const sheets = useSheetsStore.getState();
  const open = useOpenChain.getState();
  const tabName = (id: string) => sheets.tabs.find(t => t.id === id)?.displayName ?? id;
  if (inDefinition) {
    const current = useSheetStore.getState();
    const holder = level && versionOf(level.chain);
    if (!holder) return { refusal: null, moved: 0, dropped: [] };
    const next = moveIn(
      { nodes: current.nodes, edges: current.edges },
      { shown: true },
      chainTitle(holder)
    );
    if (
      !editShownWith(
        () => useSheetStore.setState(next),
        body => body,
        [to, ...commit.state.versions.filter(v => uses.some(u => versionKey(u) === versionKey(v)))]
      )
    ) {
      return { refusal: useOpenChain.getState().refusal, moved: 0, dropped: [] };
    }
    chains.supersede(commit.moves);
    settle();
  } else {
    chains.setVersions(commit.state);
    quietly(() => {
      const held: Record<string, HeldSheet> = {};
      let changed = false;
      for (const [id, h] of Object.entries(sheets.held)) {
        held[id] = moveIn(h, { tab: id }, tabName(id));
        changed ||= held[id] !== h;
      }
      if (changed) useSheetsStore.setState({ held });
      if (open.above[0]) {
        const root = moveIn(open.above[0], { tab: sheets.activeId }, tabName(sheets.activeId));
        if (root !== open.above[0])
          useOpenChain.setState({ above: [root, ...open.above.slice(1)] });
      } else {
        const shown = useSheetStore.getState();
        const next = moveIn(
          { nodes: shown.nodes, edges: shown.edges },
          { tab: sheets.activeId },
          tabName(sheets.activeId)
        );
        if (next.nodes !== shown.nodes) useSheetStore.setState(next);
      }
    });
    chains.supersede(commit.moves);
    settle();
    chainsChanged();
  }
  ownBases([to]);
  useChainsStore.getState().forgetKept(from.id, [before.hash, ...before.history]);
  // Each moved version's instances left behind keep its view; `to` keeps a view of its own
  moveVersionViews(
    commit.moves.map(m => ({ from: m.from.hash, to: m.to.hash, keep: usesOf(m.from) > 0 })),
    { keepTarget: true }
  );
  if (dropped.length) {
    useDocStore.getState().set({
      message: {
        kind: 'info',
        text: i18n.t('tools.bitsmixer.chainEdit.wiresDropped', {
          count: dropped.length,
          wires: dropped.join('; '),
        }),
      },
    });
  }
  return { refusal: null, moved, dropped };
}

/**
 * The versions the document's edits recorded a base for, now their own bases: they came from a
 * source (*Add to library* made the library's version this one), so a later edit records them
 */
export function ownBases(refs: readonly ChainRef[]): void {
  const chains = useChainsStore.getState();
  const keys = new Set(refs.map(versionKey));
  if (!Object.keys(chains.bases).some(k => keys.has(k))) return;
  const bases = { ...chains.bases };
  for (const k of keys) delete bases[k];
  useChainsStore.setState({ bases });
}
