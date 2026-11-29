/**
 * A chain's definition opened in place (bitsmixer-chains.md 1.6, 5.3): the breadcrumb's levels
 * over the active tab, and every edit made there.
 *
 * - **The canvas edits the definition as a sheet:** the sheet store holds the level shown, so the
 *   canvas, the picker and every node's own edits work as on a tab. The levels above are held
 *   (`above`): `above[0]` is the tab's sheet, `above[k]` the definition shown before level k.
 * - **An edit commits** when the sheet store or one of the definition's own values changes: the
 *   definition's body goes through the shared edit step (`commitDefinition`, a new version when
 *   its hash changed), refused in words when 1.4 refuses it (the sheet goes back as it was). Every
 *   instance of the version, on every sheet and inside other definitions, moves to the new one.
 * - **What the engine computes:** from an instance, the tab's graph, its inner nodes read under
 *   the instance's path (`n5/n3`); on its own, the definition itself, its Chain inputs holding their
 *   test values (`engineScope`).
 * - **A built-in chain is read-only:** an edit is refused and the bar's line flashes once.
 *
 * A tab switch, or another document, leaves every level.
 */
import { create } from 'zustand';
import type {
  ChainDoc,
  ChainInputNodeDoc,
  ChainOutputNodeDoc,
  SourceDoc,
} from '@shared/format/bitsmixer/schema';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { hashChain } from '@shared/format/bitsmixer/chains';
import {
  chainReadOf,
  chainRefusal,
  commitDefinition,
  copyChain,
  newChainId,
  nextPortId,
  removedPorts,
  versionKey,
  type ChainMove,
  type ChainRef,
  type ChainRefusal,
} from '@shared/tools/bitsmixer/chain-edit';
import type { BmSheet, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { inlineBytes, bytesToHex } from '@shared/tools/bitsmixer/projection/inline-data';
import { specOf } from '@/bitsmixer/engine/ops';
import { flushShownSheet, setBoundaryMaker, setEditGuard, useSheetStore } from './sheet-store';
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
import { catalogueOf, useChainsStore, versionOf } from './chains';
import { definitionBody, definitionSheet } from './chain-sheet';
import { useDocStore } from './doc-store';
import i18n from 'i18next';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { chainTitle } from './chain-interface';

export interface OpenLevel {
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
  /** The bar's words after a refused edit, and a count that makes its line flash */
  refusal: ChainRefusal | null;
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

/** The shown definition as it is now, for a refused edit to go back to */
function snapshot(): NonNullable<typeof committed> {
  const { nodes, edges } = useSheetStore.getState();
  const all = useSourceStore.getState().sources;
  const sources: Record<string, SourceRuntime | undefined> = {};
  for (const n of nodes)
    if ((n.kind === 'input' || n.kind === 'input.list') && n.source)
      sources[n.source] = all[n.source];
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

/** A refused edit: the bar's words, its line flashing once */
export function refuse(refusal: ChainRefusal | null = null): void {
  useOpenChain.setState(s => ({ refusal, flash: s.flash + 1 }));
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
  scratch.delete(id);
  const store = useSourceStore.getState();
  if (store.sources[id]) quietly(() => store.remove(id));
}

/** Whether a source of the store is an open definition's own (never the document's) */
export function isScopedSource(id: string): boolean {
  if (scratch.has(id)) return true;
  const { levels } = useOpenChain.getState();
  if (levels.some(l => [...l.sourceIds.values()].includes(id))) return true;
  // An Input added inside the definition shown
  return (
    levels.length > 0 &&
    useSheetStore
      .getState()
      .nodes.some(n => (n.kind === 'input' || n.kind === 'input.list') && n.source === id)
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
  for (const n of nodes)
    if ((n.kind === 'input' || n.kind === 'input.list') && n.source) ids.add(n.source);
  for (const id of ids) if (store.sources[id]) store.remove(id);
}

/** The store's ids as the definition's own: its sources' ids, a new one's own id kept */
function localIdsOf(level: OpenLevel, definition: ChainDoc): Map<string, string> {
  const local = new Map<string, string>();
  for (const [own, store] of level.sourceIds) local.set(store, own);
  const taken = new Set(definition.sources.map(s => s.id));
  for (const n of useSheetStore.getState().nodes) {
    if ((n.kind !== 'input' && n.kind !== 'input.list') || !n.source || local.has(n.source))
      continue;
    let id = n.source;
    for (let k = 2; taken.has(id); k++) id = `${n.source}-${k}`;
    taken.add(id);
    local.set(n.source, id);
  }
  return local;
}

// ---- the instances ------------------------------------------------------------------------------

function moveNodes(nodes: BmUiNode[], moved: Map<string, ChainDoc>): BmUiNode[] {
  let changed = false;
  const next = nodes.map(n => {
    if (n.kind !== 'chain') return n;
    const to = moved.get(versionKey(n.definition));
    if (!to || to === n.definition) return n;
    changed = true;
    return { ...n, definition: to, raw: { ...n.raw, chain: to.id, hash: to.hash } };
  });
  return changed ? next : nodes;
}

/** Every sheet's instances of the moved versions follow them, and the levels shown */
function applyMoves(moves: readonly ChainMove[]): void {
  if (!moves.length) return;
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
function wireWords(
  nodes: readonly { id: string }[],
  e: { from: { node: string; port: string }; to: { node: string; port: string } },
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
 * The wires on a version's removed ports go from its instances on every sheet: the words for
 * each, for the toolbar's message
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
  const drop = (sheet: { nodes: BmUiNode[]; edges: BmSheet['edges'] }, place: string) => {
    const ids = new Set(
      sheet.nodes.flatMap(n =>
        n.kind === 'chain' && versionKey(n.definition) === key ? [n.id] : []
      )
    );
    if (!ids.size) return sheet.edges;
    const gone = (e: BmSheet['edges'][number]) =>
      (ids.has(e.to.node) && removed.has(e.to.port)) ||
      (ids.has(e.from.node) && removed.has(e.from.port));
    for (const e of sheet.edges)
      if (gone(e)) words.push(wireWords(sheet.nodes, e, place, ports, ids));
    return sheet.edges.some(gone) ? sheet.edges.filter(e => !gone(e)) : sheet.edges;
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
      const place =
        k === 0
          ? tabName(sheets.activeId)
          : chainTitle(versionOf(open.levels[k - 1].chain) ?? { id: '', card: { name: '' } });
      const edges = drop(h, place);
      return edges === h.edges ? h : { ...h, edges };
    });
    useOpenChain.setState({ above });
  });
  return words;
}

function allSheetNodes(): BmUiNode[][] {
  const open = useOpenChain.getState();
  return [
    useSheetStore.getState().nodes,
    ...Object.values(useSheetsStore.getState().held).map(h => h.nodes),
    ...open.above.map(h => h.nodes),
  ];
}

/** The versions nothing names go; every sheet takes the catalogue of what's left */
function settle(): void {
  const roots: ChainRef[] = [];
  for (const nodes of allSheetNodes())
    for (const n of nodes) if (n.kind === 'chain') roots.push(n.definition);
  useChainsStore.getState().prune(
    roots,
    useOpenChain.getState().levels.map(l => l.chain)
  );
  const chains = catalogueOf(useChainsStore.getState().versions);
  quietly(() => {
    useSheetStore.setState({ chains });
    const sheets = useSheetsStore.getState();
    const held: Record<string, HeldSheet> = {};
    for (const [id, h] of Object.entries(sheets.held)) held[id] = { ...h, chains };
    useSheetsStore.setState({ held });
    useOpenChain.setState(s => ({ above: s.above.map(h => ({ ...h, chains })) }));
  });
}

/**
 * How many instances of a version the document has: on its sheets, and in the other versions'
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
      const r = n as { type?: string; chain?: string; hash?: string };
      if (r.type === 'chain' && r.chain === ref.id && r.hash === ref.hash) count++;
    }
  }
  return count;
}

// ---- commit -------------------------------------------------------------------------------------

/** The shown definition as the sheet store has it now, committed: a new version, or refused */
function commitShown(): void {
  const level = shownLevel();
  const definition = level && versionOf(level.chain);
  if (!level || !definition) return;
  const sheet = useSheetStore.getState();
  const sources = useSourceStore.getState().sources;
  const localIds = localIdsOf(level, definition);
  const refs = [...localIds.keys()].flatMap(id => (sources[id] ? [sources[id].ref] : []));
  const body = definitionBody(definition, sheet, refs, localIds);
  const { versions, bases } = useChainsStore.getState();
  const refusal = chainRefusal(body, versions, { isEffectOp });
  if (refusal) {
    if (committed) {
      const back = committed;
      quietly(() => {
        const refused = useSheetStore.getState().nodes;
        useSheetStore.setState({ nodes: back.nodes, edges: back.edges });
        const store = useSourceStore.getState();
        // A source only the refused edit named (a file loaded into a new one) goes
        for (const n of refused)
          if (
            (n.kind === 'input' || n.kind === 'input.list') &&
            n.source &&
            !(n.source in back.sources) &&
            store.sources[n.source]
          )
            store.remove(n.source);
        for (const [id, source] of Object.entries(back.sources))
          if (source && store.sources[id] !== source) store.put(id, source);
      });
    }
    refuse(refusal);
    return;
  }
  const commit = commitDefinition({ versions, bases }, level.chain, body);
  const dropped = dropPortWires(definition, removedPorts(definition, commit.version));
  for (const d of commit.dropped) {
    const holder = commit.state.versions.find(v => versionKey(v) === versionKey(d.definition));
    if (holder) dropped.push(wireWords(holder.sheet.nodes, d, chainTitle(holder)));
  }
  useChainsStore.getState().setVersions(commit.state);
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
  committed = snapshot();
  if (useOpenChain.getState().refusal) useOpenChain.setState({ refusal: null });
}

/**
 * A typed constant commits once typing pauses, as a field's edit does: a version per keystroke would
 * only be hashed and sent to be dropped again
 */
const TYPING_COMMIT_MS = 500;
let typingTimer: ReturnType<typeof setTimeout> | null = null;

function commitTyping(): void {
  if (!typingTimer) return;
  clearTimeout(typingTimer);
  typingTimer = null;
  commitShown();
}

// The sheet shown and the definition's own values: each real change is an edit of the definition
useSheetStore.subscribe((s, prev) => {
  if (applying || !isOpen() || s.loads !== prev.loads) return;
  if (s.nodes === prev.nodes && s.edges === prev.edges && s.viewport === prev.viewport) return;
  if (typingTimer) {
    clearTimeout(typingTimer);
    typingTimer = null;
  }
  commitShown();
});
useSourceStore.subscribe((s, prev) => {
  if (applying || !isOpen() || s.sources === prev.sources) return;
  const level = shownLevel();
  if (!level) return;
  const nodes = useSheetStore.getState().nodes;
  const own = new Set(level.sourceIds.values());
  for (const n of nodes)
    if ((n.kind === 'input' || n.kind === 'input.list') && n.source) own.add(n.source);
  for (const id of own) {
    if (s.sources[id]?.ref !== prev.sources[id]?.ref) {
      // A built-in chain's constant typed into: the value goes back
      if (shownReadOnly()) {
        const before = prev.sources[id];
        quietly(() => {
          if (before) useSourceStore.getState().put(id, before);
          else useSourceStore.getState().remove(id);
        });
        refuse();
        return;
      }
      if (typingTimer) clearTimeout(typingTimer);
      typingTimer = setTimeout(() => {
        typingTimer = null;
        commitShown();
      }, TYPING_COMMIT_MS);
      return;
    }
  }
});

setEditGuard(() => {
  if (applying || !shownReadOnly()) return true;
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

function pushLevel(chain: ChainRef, instance: string | null): boolean {
  runBeforeSwitch();
  flushShownSheet();
  commitTyping();
  // A commit just made may have moved the version opened
  const moved = useSheetStore.getState().nodes.find(n => n.id === instance);
  const definition = versionOf(
    moved?.kind === 'chain' ? { id: moved.definition.id, hash: moved.definition.hash } : chain
  );
  if (!definition) return false;
  chain = { id: definition.id, hash: definition.hash };
  const held = heldShown();
  const sourceIds = quietly(() => putSources(definition));
  const read = chainReadOf(useChainsStore.getState().versions);
  const sheet = definitionSheet(definition, read, sourceIds);
  useOpenChain.setState(s => ({
    levels: [...s.levels, { chain, instance, sourceIds }],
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
  committed = snapshot();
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
  commitTyping();
  const nodes = useSheetStore.getState().nodes;
  useOpenChain.setState({
    levels: open.levels.slice(0, -1),
    above: open.above.slice(0, -1),
    refusal: null,
  });
  quietly(() => {
    dropSources(level, nodes);
    showHeld(held);
  });
  committed = isOpen() ? snapshot() : null;
}

/** Up one level (Escape outside a field) */
export function up(): void {
  goTo(useOpenChain.getState().levels.length - 1);
}

/** Opens an instance of the sheet shown; `select`: a node inside to select */
export function openInstance(instance: string, select?: string): boolean {
  const node = useSheetStore.getState().nodes.find(n => n.id === instance);
  if (node?.kind !== 'chain') return false;
  if (!pushLevel({ id: node.definition.id, hash: node.definition.hash }, instance)) return false;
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
 * *Use a copy here*: the instance the shown level was opened from gets a copy of the chain under a
 * new id (its name with " (copy)", its lineage kept, its own base); the other instances keep the
 * old version, and editing goes on in the copy. A level opened on its own: the copy is shown in
 * its place
 */
export function copyHere(): void {
  const open = useOpenChain.getState();
  const depth = open.levels.length;
  const level = open.levels[depth - 1];
  const definition = level && versionOf(level.chain);
  if (!level || !definition) return;
  const copy = copyChain(definition, newChainId());
  const chains = useChainsStore.getState();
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
      now.setVersions(commit.state);
      applyMoves(commit.moves);
    }
  } else {
    useOpenChain.setState({
      levels: open.levels.map((l, k) => (k === depth - 1 ? { ...l, chain: ref } : l)),
      refusal: null,
    });
  }
  settle();
  // The tab changed without the sheet store: the document hears of it
  copied();
}

/** The document writes after a change no sheet store change carries (document.ts listens) */
const copyListeners = new Set<() => void>();
export function onChainsChanged(fn: () => void): () => void {
  copyListeners.add(fn);
  return () => {
    copyListeners.delete(fn);
  };
}
function copied(): void {
  for (const fn of [...copyListeners]) fn();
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
 * Nothing uses it yet: a version no instance names isn't written (2.2)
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
}

export function engineScope(): EngineScope {
  const { levels, above } = useOpenChain.getState();
  const shown = useSheetStore.getState();
  const shownSheet: BmSheet = { nodes: shown.nodes, edges: shown.edges, chains: shown.chains };
  if (!levels.length) return { sheet: shownSheet, alone: false, prefix: '', inner: null };
  let base = -1;
  for (let k = levels.length - 1; k >= 0; k--)
    if (levels[k].instance === null) {
      base = k;
      break;
    }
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
  };
}

/** Where a wire's value comes from on a sheet, through its reroutes (graph-glue.ts's rule) */
let endOf: (
  sheet: BmSheet,
  from: { node: string; port: string }
) => { node: string; port: string } | null = (_sheet, from) => from;

export function setEngineEndOf(fn: typeof endOf): void {
  endOf = fn;
}

/**
 * A Chain input of the definition shown, opened from an instance: the engine's end that feeds it,
 * the wire into the instance's port on the sheet above (and above that, while that's a Chain
 * input too). Null when no wire does (the port's default gives the value inside)
 */
export function chainInputEnd(id: string): { node: string; port: string } | null {
  const { levels, above } = useOpenChain.getState();
  let base = -1;
  for (let k = levels.length - 1; k >= 0; k--)
    if (levels[k].instance === null) {
      base = k;
      break;
    }
  let level = levels.length - 1;
  let node = id;
  let nodes: readonly BmUiNode[] = useSheetStore.getState().nodes;
  while (level > base) {
    const boundary = nodes.find(n => n.id === node);
    if (boundary?.kind !== 'chainInput') return null;
    const sheet = above[level];
    const instance = levels[level].instance;
    const edge = sheet?.edges.find(e => e.to.node === instance && e.to.port === boundary.raw.port);
    if (!sheet || !edge) return null;
    const end = endOf({ nodes: sheet.nodes, edges: sheet.edges, chains: sheet.chains }, edge.from);
    if (!end) return null;
    const from = sheet.nodes.find(n => n.id === end.node);
    if (from?.kind === 'chainInput' && level - 1 > base) {
      node = from.id;
      nodes = sheet.nodes;
      level--;
      continue;
    }
    const path = levels.slice(base + 1, level).map(l => l.instance as string);
    return { node: [...path, end.node].join('/'), port: end.port };
  }
  return null;
}

setOpenHooks({
  root: () => (isOpen() ? (useOpenChain.getState().above[0] ?? null) : null),
  leave: () => goTo(0),
  discard: () => {
    if (typingTimer) clearTimeout(typingTimer);
    typingTimer = null;
    const open = useOpenChain.getState();
    quietly(() => {
      for (const level of open.levels) dropSources(level, []);
    });
    useOpenChain.setState({ levels: [], above: [], refusal: null });
    committed = null;
  },
});
