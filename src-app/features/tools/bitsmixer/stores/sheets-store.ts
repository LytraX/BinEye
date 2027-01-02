import { nameHistoryEdit } from './history-hint';
/**
 * The document's sheets (UI.md, "Sheets"): the tabs in the manifest's order, the active
 * one, and every other sheet as it was left.
 *
 * - **The active sheet lives in `sheet-store.ts`:** the canvas, the nodes and the glue
 *   read and change it there, and nothing about them knows there are other sheets.
 * - **A sheet not shown is held here** (`held`): its nodes and edges, its viewport, its order of
 *   nodes, its next node id, and its parameters' drafts. Switching tabs puts the active sheet's
 *   state here and the chosen one's into the sheet store (its `load`), so each sheet comes back as
 *   it was left.
 * - **The engine has only the active sheet's graph:** a switch is a `load` of the chosen one
 *   (runtime.ts). A hidden sheet computes nothing.
 * - **Sources are the document's:** a source read by a node of any sheet stays. Closing a sheet
 *   drops the sources only it read, as removing their node would.
 */
import { create } from 'zustand';
import {
  flushShownSheet,
  readsSource,
  setOtherSheetsNodes,
  setOtherSheetsReader,
  useSheetStore,
  type ShownSheet,
} from './sheet-store';
import { NO_FRAMES } from '@shared/format/common/frames';
import type { DocSheet, LoadedSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { nextNodeId } from '@shared/tools/bitsmixer/edit/new-node';
import { sheetFit } from './sheet-fit';
import { EMPTY_DRAFTS, useParamDrafts, type DraftsSnapshot } from './param-drafts';
import { setSourceIdNamed, useSourceStore } from './source-store';
import { useCheckResults } from './check-results';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { WordsLink } from '@shared/format/bitsmixer/schema';
import {
  isLinkedNumber,
  linkedFileKey,
  type LinkedNumberNode,
} from '@shared/tools/bitsmixer/links/words-link';
import { secretNamesIn, type SecretForm } from '@shared/tools/bitsmixer/projection/secret';
import { secretsFollower } from './secrets';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { nextSheetId, nextSheetName } from '@shared/tools/bitsmixer/edit/sheet-names';

export interface SheetTab {
  id: string;
  displayName: string;
}

/** A sheet not shown, as it was left */
export interface HeldSheet extends Required<Omit<ShownSheet, 'chains' | 'variables'>> {
  drafts: DraftsSnapshot;
  chains?: ShownSheet['chains'];
  variables?: ShownSheet['variables'];
}

export interface SheetsState {
  /** The tabs, in the document's order */
  tabs: SheetTab[];
  /** The sheet shown (in sheet-store.ts) */
  activeId: string;
  /** Changes on every document load, even when the new document uses the same sheet IDs. */
  documentLoad: number;
  /** Every other sheet */
  held: Record<string, HeldSheet>;

  /** Shows a sheet; the one shown is held as it is */
  select(id: string): void;
  /** A new empty sheet after the others, shown; its id */
  add(): string;
  /** Closes a sheet (never the last one); its sources no other sheet reads go */
  close(id: string): void;
  rename(id: string, displayName: string): void;
  /** Moves a sheet to `index` in the order (clamped); the one shown stays shown */
  move(id: string, index: number): void;
  /** A document's sheets, the given one shown */
  loadAll(sheets: DocSheet[], activeId: string): void;
}

const EMPTY_VIEWPORT = { x: 0, y: 0, zoom: 1 };

function heldOf(sheet: LoadedSheet, drafts: DraftsSnapshot = EMPTY_DRAFTS): HeldSheet {
  return {
    chains: sheet.chains,
    variables: sheet.variables,
    nodes: sheet.nodes,
    edges: sheet.edges,
    viewport: sheet.viewport,
    hideSpeedNotes: sheet.hideSpeedNotes,
    frames: sheet.frames,
    zStack: sheet.nodes.map(n => n.id),
    nextId: nextNodeId(sheet.nodes),
    drafts,
  };
}

/**
 * A chain's definition opened over the active tab (open-chain.ts): the tab's own sheet, held while
 * the definition is shown, and how to leave it
 */
interface OpenHooks {
  /** The active tab's sheet while a definition is shown over it, else null */
  root(): HeldSheet | null;
  /** The active tab's sheet changed in place while a definition is shown over it */
  updateRoot(fn: (sheet: HeldSheet) => HeldSheet): void;
  /** Back to the tab's sheet (a tab switch leaves the definition) */
  leave(): void;
  /** Another document: what was open is forgotten */
  discard(): void;
}

let openHooks: OpenHooks = {
  root: () => null,
  updateRoot: () => undefined,
  leave: () => undefined,
  discard: () => undefined,
};

export function setOpenHooks(hooks: OpenHooks): void {
  openHooks = hooks;
}

/** The active tab's sheet, as it is now: the sheet store's, or the one a definition is open over */
export function heldActive(): HeldSheet {
  return openHooks.root() ?? heldShown();
}

/** The sheet the sheet store shows now, held as it is */
export function heldShown(): HeldSheet {
  const s = useSheetStore.getState();
  return {
    chains: s.chains,
    variables: s.variables,
    nodes: s.nodes,
    edges: s.edges,
    viewport: s.viewport,
    hideSpeedNotes: s.hideSpeedNotes,
    frames: s.frames,
    zStack: s.zStack,
    nextId: s.nextId,
    drafts: useParamDrafts.getState().snapshot(),
  };
}

/** Shows a held sheet in the sheet store, with its drafts */
export function showHeld(sheet: HeldSheet): void {
  // The drafts first: the fields drawn by the load start from them
  useParamDrafts.getState().restore(sheet.drafts);
  useSheetStore.getState().load(sheet);
  useCheckResults
    .getState()
    .keepOnly(new Set(sheet.nodes.filter(n => n.kind === 'monitor.check').map(n => n.id)));
}

/** Run before a tab switch takes the sheet shown away (the Input editors' waiting edits) */
const beforeSwitch = new Set<() => void>();

/** The Input editors' waiting edits committed, as before a switch */
export function runBeforeSwitch(): void {
  for (const fn of [...beforeSwitch]) fn();
}

export function onBeforeSwitch(fn: () => void): () => void {
  beforeSwitch.add(fn);
  return () => {
    beforeSwitch.delete(fn);
  };
}

const documentLoadListeners = new Set<() => void>();

export function onDocumentLoaded(fn: () => void): void {
  documentLoadListeners.add(fn);
}

export const useSheetsStore = create<SheetsState>()((set, get) => ({
  tabs: [{ id: 'sheet-1', displayName: 'Sheet 1' }],
  activeId: 'sheet-1',
  documentLoad: 0,
  held: {},

  select(id) {
    const { activeId, held, tabs } = get();
    const target = held[id];
    if (id === activeId || !target || !tabs.some(t => t.id === id)) return;
    // A definition shown over the tab is left first: the tab goes back as it was
    if (openHooks.root()) openHooks.leave();
    for (const fn of [...beforeSwitch]) fn();
    // The canvas's viewport goes to the sheet shown before it's held
    flushShownSheet();
    const rest = { ...held, [activeId]: heldActive() };
    delete rest[id];
    set({ activeId: id, held: rest });
    showHeld(target);
    sheetFit.show(id);
  },

  add() {
    if (openHooks.root()) openHooks.leave();
    const { tabs } = get();
    const id = nextSheetId(tabs);
    nameHistoryEdit('addTab', nextSheetName(tabs));
    const { chains, variables } = useSheetStore.getState();
    const sheet: HeldSheet = heldOf({
      chains,
      variables,
      nodes: [],
      edges: [],
      viewport: EMPTY_VIEWPORT,
      hideSpeedNotes: false,
      frames: NO_FRAMES,
    });
    set(s => ({
      tabs: [...s.tabs, { id, displayName: nextSheetName(s.tabs) }],
      held: { ...s.held, [id]: sheet },
    }));
    get().select(id);
    return id;
  },

  close(id) {
    const { tabs, activeId } = get();
    const at = tabs.findIndex(t => t.id === id);
    if (at < 0 || tabs.length <= 1) return;
    nameHistoryEdit('closeTab', tabs[at].displayName);
    if (id === activeId) {
      // The tab before it, or after it when it's the first
      get().select((tabs[at - 1] ?? tabs[at + 1]).id);
    }
    const gone = get().held[id];
    const held = { ...get().held };
    delete held[id];
    set(s => ({ tabs: s.tabs.filter(t => t.id !== id), held }));
    if (gone) dropSourcesOf(gone.nodes);
  },

  rename(id, displayName) {
    nameHistoryEdit('renameTab', get().tabs.find(t => t.id === id)?.displayName);
    set(s => ({
      tabs: s.tabs.map(t =>
        t.id === id && t.displayName !== displayName ? { ...t, displayName } : t
      ),
    }));
  },

  move(id, index) {
    const { tabs } = get();
    const from = tabs.findIndex(t => t.id === id);
    const to = Math.max(0, Math.min(index, tabs.length - 1));
    if (from < 0 || from === to) return;
    const moved = tabs.filter(t => t.id !== id);
    moved.splice(to, 0, tabs[from]);
    set({ tabs: moved });
  },

  loadAll(sheets, activeId) {
    set({ documentLoad: get().documentLoad + 1 });
    openHooks.discard();
    const list = sheets.length
      ? sheets
      : [
          {
            id: 'sheet-1',
            displayName: 'Sheet 1',
            nodes: [],
            edges: [],
            viewport: EMPTY_VIEWPORT,
            hideSpeedNotes: false,
            frames: NO_FRAMES,
          },
        ];
    const active = list.find(s => s.id === activeId) ?? list[0];
    const held: Record<string, HeldSheet> = {};
    for (const s of list) if (s !== active) held[s.id] = heldOf(s);
    set({
      tabs: list.map(s => ({ id: s.id, displayName: s.displayName })),
      activeId: active.id,
      held,
    });
    showHeld(heldOf(active));
    for (const fn of documentLoadListeners) fn();
  },
}));

/** The sources these nodes read that no sheet reads now go from the document */
function dropSourcesOf(nodes: readonly BmUiNode[]): void {
  const sources = new Set(nodes.flatMap(nodeSources));
  for (const source of sources) {
    if (readsSource(useSheetStore.getState().nodes, source) || heldRead(source)) continue;
    useSourceStore.getState().remove(source);
  }
}

function heldRead(source: string): boolean {
  const root = openHooks.root();
  if (root && readsSource(root.nodes, source)) return true;
  return Object.values(useSheetsStore.getState().held).some(h => readsSource(h.nodes, source));
}

setOtherSheetsReader(heldRead);
// A new source id never takes one a node of any sheet names
setSourceIdNamed(id => readsSource(useSheetStore.getState().nodes, id) || heldRead(id));

/** Every sheet of the document in the tabs' order, the active one as it is now */
export function allSheets(): DocSheet[] {
  const { tabs, activeId, held } = useSheetsStore.getState();
  return tabs.map(t => {
    const s = t.id === activeId ? heldActive() : held[t.id];
    return {
      id: t.id,
      displayName: t.displayName,
      nodes: s.nodes,
      edges: s.edges,
      variables: s.variables,
      viewport: s.viewport,
      hideSpeedNotes: s.hideSpeedNotes,
      frames: s.frames,
    };
  });
}

/** The nodes of the sheets that aren't shown */
function nodesOfOtherSheets(): BmUiNode[] {
  const { activeId, held } = useSheetsStore.getState();
  return Object.entries(held).flatMap(([id, { nodes }]) => (id === activeId ? [] : nodes));
}
setOtherSheetsNodes(nodesOfOtherSheets);

/** The name of each secret of the document, as its sheets and its variables have them now */
export function documentSecretNames(): ReadonlySet<string> {
  const sheets = allSheets();
  return secretNamesIn(
    sheets.flatMap(({ nodes }) => nodes),
    sheets[0]?.variables?.raw
  );
}

// A secret's value goes along with its node's name, by an edit as by an undo. One that only an
// environment names stays too, whichever is picked
const followSecrets = secretsFollower();
useSheetStore.subscribe((state, before) => {
  if (state.nodes !== before.nodes || state.variables !== before.variables)
    followSecrets(allSheets());
});
useSheetsStore.subscribe((state, before) => {
  if (state.held !== before.held || state.tabs !== before.tabs) followSecrets(allSheets());
});

/** The Numbers linked to Words, of every sheet */
export const linkedNumbers = (): LinkedNumberNode[] =>
  allSheets().flatMap(({ nodes }) => nodes.filter(isLinkedNumber));

/**
 * Changes nodes of the sheets that aren't shown: the held ones, and the active tab's own under a
 * definition shown over it. `change` gives a node back when it isn't one to change
 */
function changeHeldNodes(change: (node: BmUiNode) => BmUiNode): void {
  const changed = (sheet: HeldSheet): HeldSheet => {
    const nodes = sheet.nodes.map(change);
    return nodes.some((n, i) => n !== sheet.nodes[i]) ? { ...sheet, nodes } : sheet;
  };
  const { held } = useSheetsStore.getState();
  const next = Object.fromEntries(Object.entries(held).map(([id, h]) => [id, changed(h)]));
  if (Object.keys(held).some(id => next[id] !== held[id])) useSheetsStore.setState({ held: next });
  openHooks.updateRoot(changed);
}

/** What an edit of the document's variables changes of a sheet */
export type VariablesSheet = Pick<HeldSheet, 'nodes' | 'edges' | 'variables'>;

/**
 * Changes the sheets of the document, shown or not, in one step; a definition that is open over the
 * active tab is none of them. `change` gives the sheet back when nothing of it changes
 */
export function changeDocumentSheets(
  change: (sheet: VariablesSheet, id: string) => VariablesSheet
): void {
  const changed = <S extends VariablesSheet>(sheet: S, id: string): S => {
    const next = change(sheet, id);
    return next === sheet ? sheet : { ...sheet, ...next };
  };
  const { held, activeId } = useSheetsStore.getState();
  const next = Object.fromEntries(Object.entries(held).map(([id, h]) => [id, changed(h, id)]));
  if (Object.keys(held).some(id => next[id] !== held[id])) useSheetsStore.setState({ held: next });
  if (openHooks.root()) openHooks.updateRoot(sheet => changed(sheet, activeId));
  else {
    const { nodes, edges, variables } = useSheetStore.getState();
    const shown: VariablesSheet = { nodes, edges, variables };
    const after = change(shown, activeId);
    if (after !== shown) useSheetStore.setState(after);
  }
}

/**
 * The Inputs of every sheet that read a source become the secret `name` in their place, with their
 * wires, and the source goes. No step has it: the caller empties the history
 */
export function makeInputsSecret(source: string, name: string, form: SecretForm): void {
  const changed = (n: BmUiNode): BmUiNode =>
    n.kind === 'input' && n.source === source
      ? { id: n.id, x: n.x, y: n.y, kind: 'secret', name, form }
      : n;
  changeHeldNodes(changed);
  useSheetStore.setState(({ nodes }) => ({ nodes: nodes.map(changed) }));
  dropUnreadSource(source);
}

/** A source that no sheet reads now goes, as when its last node goes */
function dropUnreadSource(source: string): void {
  if (
    useSourceStore.getState().sources[source] &&
    !readsSource(useSheetStore.getState().nodes, source) &&
    !heldRead(source)
  ) {
    useSourceStore.getState().remove(source);
  }
}

/**
 * The file nodes of every sheet that read a source lose it (Remove the link): the held sheets'
 * here, the active one's by its store
 */
export function unsetSourceEverywhere(source: string): void {
  changeHeldNodes(n => (n.kind === 'file' && n.source === source ? { ...n, source: null } : n));
  const sheet = useSheetStore.getState();
  for (const n of sheet.nodes) {
    if (n.kind === 'file' && n.source === source) sheet.setSource(n.id, null);
  }
  dropUnreadSource(source);
}

/** Every Number linked to a value of one document is led to another file (Locate…) */
export function relinkNumbers(key: string, file: Pick<WordsLink, 'name' | 'path'>): void {
  const lead = (node: BmUiNode): BmUiNode =>
    isLinkedNumber(node) && linkedFileKey(node.link) === key
      ? { ...node, link: { ...node.link, ...file } }
      : node;
  nameHistoryEdit('relinkNumbers');
  changeHeldNodes(lead);
  useSheetStore.setState(({ nodes }) => ({ nodes: nodes.map(lead) }));
}
