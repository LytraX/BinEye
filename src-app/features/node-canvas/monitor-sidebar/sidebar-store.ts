/**
 * The monitor sidebar's tabs, for every tool on the node canvas: the tab model (tab-model.ts) of the
 * sheet shown, kept for the session per document sheet, with the pins written to this device.
 * - **The sheet shown:** a document, a sheet and the chain level shown on it. Showing another one
 *   keeps the tabs of the one left for the session; one shown for the first time starts from its
 *   stored pins (read through the tool's backend), the first active, no temporary tab.
 * - **Pins on the device:** each change of a sheet's pins is written through the backend. Only a
 *   top-level sheet of a document with an identity (the backend's `scope`) has stored pins: the
 *   others are the session's. When the document gets its identity (its first save), every sheet's
 *   pins of the session are written.
 * - **The monitors there are:** `live` says which ids are monitors the sidebar shows; a tab whose
 *   monitor is gone is dropped.
 * - **A tab's own mode** (`modes`, a tool's; BitsMixer's Report has Edit, Split and Preview): how
 *   this place looks at the monitor, so it's the tab's and not the node's. It starts from the
 *   node's when the tab is first drawn, and stays while the tab is open. A pinned tab's is stored
 *   with its pin (in the same entry, so it goes when the pin does); a temporary tab's is the
 *   session's.
 * - **The lock** on the view shown is the sheet's in this place. It's stored in the entry of the
 *   pinned tab it holds, so the sheet shown again comes back on that tab, locked.
 * - **Panes** (panes.ts), in the sidebar's own window: the tabs above and the lock are a pane's then.
 *   The layout is the window's, the same for every sheet; which pane a tab is in is the sheet's. The
 *   pins of all the panes are one list in the panes' order, as if there were one: which pane each is
 *   in is kept apart from it (`placesOf`), so what reads the list alone has every pin. Each of the two
 *   is written only when it changed, and a change of the panes makes only its own change in the pins
 *   stored: another BinEye can have changed the rest since. A pane that closes needs none in the other
 *   sheets' panes, which are right with the new layout (`paneAt`).
 * - **Editors' tabs** (tab-model.ts) are the session's: neither they nor their panes are stored, no
 *   selection opens one, and one that opens or goes changes no pin of a monitor and no lock.
 * Apart from a locked place's, the active tab is never stored; the temporary one never is.
 */
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { pinEntry, readPinEntry } from '@shared/domain/pin-entry';
import {
  allTabs,
  closedLayout,
  edgeLayout,
  edgesFor,
  heirOf,
  joinedPanes,
  mapPanes,
  mergedPanes,
  movedTab,
  ONE_PANE,
  paneAt,
  paneOf,
  PANES_MAX,
  samePanes,
  splitLayout,
  tabsIn,
  type MadePane,
  type PaneEdge,
  type PaneLayout,
  type PanePlaces,
  type SheetPanes,
} from './panes';
import {
  chooseTab,
  closeTab,
  editedNode,
  heldTab,
  lockTabs,
  NO_TABS,
  pinTab,
  placeTab,
  pruneTabs,
  restoredTabs,
  sameTabs,
  showTab,
  tabOrder,
  unlockTabs,
  unpinTab,
  type SheetTabs,
} from './tab-model';

/** Where pins are kept on this device: the shown document's, by its identity */
export interface PinsBackend {
  /**
   * The document's identity on this host (its file), or null while it has none (Untitled):
   * its pins are the session's then
   */
  scope(): string | null;
  /** A sheet's pins as stored: each a monitor's id, with its tab's mode and lock (`pinEntry`) */
  read(scope: string, sheet: string): Promise<readonly string[] | null>;
  write(scope: string, sheet: string, pins: readonly string[]): Promise<void>;
  /** The pane each pin of a sheet is in, as stored, in a place that has panes */
  placesOf?(scope: string, sheet: string): PanePlaces;
  writePlaces?(scope: string, sheet: string, places: PanePlaces): void;
  /** The sheets of the shown document: what isn't one no longer holds a pane open */
  sheets?(): readonly string[];
  /** `read` without waiting, where it can be */
  pinsNow?(scope: string, sheet: string): readonly string[];
}

/** Where the window's panes are kept on this device; read once */
export interface LayoutBackend {
  read(): PaneLayout;
  write(layout: PaneLayout): void;
}

/** The sheet the tabs are of */
export interface ShownSheet {
  doc: string;
  sheet: string;
  /** The chain level shown on the sheet ('' for the sheet itself): its tabs are the session's */
  level: string;
}

export interface SidebarState<Mode extends string = never> {
  shown: ShownSheet | null;
  layout: PaneLayout;
  /** The sheet's tabs in each pane */
  panes: SheetPanes;
  /** The pane in use, the last clicked or focused: a selection goes there first */
  inUse: number;
  /** The tabs of the pane in use: all there are in a place without panes */
  tabs: SheetTabs;
  /** Each open tab's own mode, by its sheet and monitor (`tabKey`) */
  modes: Readonly<Record<string, Mode>>;
}

/** A tab's key: its sheet's, and its monitor */
export function tabKey(sheet: ShownSheet, id: string): string {
  return `${keyOf(sheet)}\n${id}`;
}

function keyOf(s: ShownSheet): string {
  return `${s.doc}\n${s.sheet}\n${s.level}`;
}

/** What the tabs' owner draws, over one of its places' tabs */
export function useSidebar<Mode extends string, T>(
  tabs: SidebarTabs<Mode>,
  pick: (s: SidebarState<Mode>) => T
): T {
  return useStore(tabs.store, state => pick(state));
}

/** What the reader did on a sheet's panes while its stored pins were read */
interface Meanwhile {
  asked: Set<number>;
  locks: Map<number, boolean>;
}

/** A sheet's pins as read, some without their monitor, and the tabs before and after them */
interface Waiting {
  scope: string;
  stored: readonly string[];
  meanwhile: Meanwhile;
  before: SheetPanes;
  after: SheetPanes;
}

const NO_PANES: SheetPanes = {};

const isEditor = (id: string): boolean => editedNode(id) !== null;

/** A sheet's pins as they are written */
interface KeptPins {
  ids: string[];
  pins: string[];
  places: PanePlaces;
}

function samePlaces(a: PanePlaces, b: PanePlaces): boolean {
  const ids = Object.keys(a);
  return ids.length === Object.keys(b).length && ids.every(id => a[id] === b[id]);
}

/** `pins` with those of `others` that it hasn't, each after the one it followed there */
function withMissing(
  pins: readonly string[],
  others: readonly string[],
  idOf: (entry: string) => string
): string[] {
  const next = [...pins];
  let at = 0;
  for (const entry of others) {
    const found = next.findIndex(pin => idOf(pin) === idOf(entry));
    if (found < 0) next.splice(at, 0, entry);
    at = (found < 0 ? at : found) + 1;
  }
  return next;
}

export class SidebarTabs<Mode extends string = never> {
  readonly store: StoreApi<SidebarState<Mode>> = createStore<SidebarState<Mode>>()(() => ({
    shown: null,
    layout: ONE_PANE,
    panes: NO_PANES,
    inUse: ONE_PANE.panes[0].id,
    tabs: NO_TABS,
    modes: {},
  }));
  /** Each document sheet's tabs this session, by `keyOf` */
  private session = new Map<string, SheetPanes>();
  /** The modes the user picked, by `tabKey`: stored ones read later don't replace them */
  private picked = new Set<string>();
  /** What was last written per scope and sheet, so a write happens only on a change */
  private written = new Map<string, Omit<KeptPins, 'ids'>>();
  /** The pins the device has of these: a write that failed isn't among them */
  private onDevice = new Map<string, readonly string[]>();
  /** The writes, one after the other per scope and sheet */
  private queue = new Map<string, Promise<void>>();
  /**
   * The stored pins being read for a sheet shown for the first time, and what the reader did there
   * meanwhile: the panes where something was asked for by name, and the locks chosen
   */
  private reading = new Map<string, Meanwhile>();
  /** The sheets with a stored pin whose monitor isn't there, until it comes or the pins change */
  private waiting = new Map<string, Waiting>();
  private lastScope: string | null = null;
  private live: (id: string) => boolean = () => false;

  /**
   * `modes`: the ones a tab can have of its own, in a tool that has any. `layouts`: in a place with
   * panes, where they're kept
   */
  constructor(
    private backend: PinsBackend,
    private modes: readonly Mode[] = [],
    private layouts?: LayoutBackend
  ) {
    const layout = layouts?.read();
    if (layout) this.store.setState({ layout, inUse: layout.panes[0].id });
  }

  get state(): SidebarState<Mode> {
    return this.store.getState();
  }

  /**
   * The sheet shown and its monitors: a sheet shown again has its session's tabs; one shown for
   * the first time reads its stored pins. Its tabs lose the monitors that are gone, from the
   * second call for the same sheet on: on a switch the sheet's own nodes may come after its id,
   * and the monitors passed with the switch can still be the sheet left's
   */
  show(sheet: ShownSheet, live: (id: string) => boolean): void {
    const { shown, panes } = this.state;
    const key = keyOf(sheet);
    if (shown && keyOf(shown) === key) {
      this.setLive(live);
      return;
    }
    this.live = live;
    if (shown) this.session.set(keyOf(shown), panes);
    const kept = this.session.get(key);
    this.put({ shown: sheet, panes: kept ?? NO_PANES });
    if (kept) return;
    this.session.set(key, NO_PANES);
    this.readStored(sheet);
  }

  /** The document shown is left for one that is still opening: no tabs until its sheet is shown */
  leave(): void {
    const { shown, panes } = this.state;
    if (!shown) return;
    this.session.set(keyOf(shown), panes);
    this.put({ shown: null, panes: NO_PANES });
  }

  /** The monitors there are changed (a delete, an undo, a load) */
  setLive(live: (id: string) => boolean): void {
    this.live = live;
    this.showArrived();
    // The editors' apart: one that goes changes no pin of a monitor
    this.prune(id => !isEditor(id) || live(id), true);
    this.prune(live);
  }

  private prune(live: (id: string) => boolean, moved = false): void {
    this.set(
      mapPanes(this.state.panes, tabs => pruneTabs(tabs, live)),
      moved
    );
  }

  /** The panes in the order a new tab looks for one: from the one in use on, and around */
  private fromInUse(): number[] {
    const { layout, inUse } = this.state;
    const ids = layout.panes.map(pane => pane.id);
    const at = ids.indexOf(inUse);
    return [...ids.slice(at), ...ids.slice(0, at)];
  }

  /** The pane a selection of a monitor without a tab goes to; none while all are locked */
  private freePane(): number | undefined {
    const { panes } = this.state;
    return this.fromInUse().find(pane => !tabsIn(panes, pane).locked);
  }

  /** Every pane is locked: a selection goes nowhere here */
  get locked(): boolean {
    return this.freePane() === undefined;
  }

  /** The sheet shown has no tab here */
  get empty(): boolean {
    return allTabs(this.state.panes).length === 0;
  }

  /**
   * One monitor selected on the canvas: shown in the pane that has its tab, else in the one in use or
   * the next that isn't locked. A locked pane's view stays
   */
  follow(id: string): void {
    if (isEditor(id)) return;
    const { panes } = this.state;
    const pane = paneOf(panes, id) ?? this.freePane();
    if (pane === undefined || tabsIn(panes, pane).locked || !this.live(id)) return;
    this.change(pane, tabs => chooseTab(tabs, id));
  }

  /**
   * One monitor asked for by name (*Show in sidebar*, its tab), or a node to edit: shown, the view
   * locked or not
   */
  choose(id: string): void {
    if (!this.live(id)) return;
    const pane = paneOf(this.state.panes, id) ?? this.freePane() ?? this.state.inUse;
    this.asked(pane);
    this.change(pane, tabs => chooseTab(tabs, id), isEditor(id));
  }

  /** A tab activated in the strip (a click, Enter) */
  activate(id: string): void {
    this.choose(id);
  }

  /** The view shown in a pane kept whatever is selected, or not */
  setLocked(locked: boolean, pane = this.state.inUse): void {
    this.asked(pane, locked);
    this.change(pane, locked ? lockTabs : unlockTabs);
  }

  pin(id: string): void {
    this.changeOf(id, tabs => pinTab(tabs, id));
  }

  unpin(id: string): void {
    this.changeOf(id, tabs => unpinTab(tabs, id));
  }

  /** A tab closed; the last one of a pane takes the pane with it (`closeEmptied`) */
  close(id: string): void {
    if (paneOf(this.state.panes, id) === undefined) return;
    const pane = this.changeOf(id, tabs => closeTab(tabs, id));
    if (pane !== undefined) this.closeEmptied(pane);
  }

  /** The pane clicked or focused */
  use(pane: number): void {
    const { inUse, layout } = this.state;
    if (pane !== inUse && layout.panes.some(p => p.id === pane)) this.put({ inUse: pane });
  }

  /**
   * A tab taken to a new pane after its own, pinned there; all the panes in the direction asked for.
   * Its old pane stays, with no tab too, and is the one in use: the next selection goes there
   */
  split(id: string, stacked: boolean): void {
    const { layout, panes } = this.state;
    const from = paneOf(panes, id);
    if (!this.layouts || from === undefined || layout.panes.length >= PANES_MAX) return;
    this.splitOff(id, from, splitLayout(layout, from, stacked));
  }

  private splitOff(id: string, from: number, { layout, made }: MadePane): void {
    this.taken(id, from, made);
    this.arrange(layout, movedTab(this.state.panes, id, made), from, true);
  }

  /** The only tab of a pane that would go with it, taken to `to` */
  private isAlone(id: string, from: number, to: number): boolean {
    const { panes } = this.state;
    return from !== to && tabOrder(tabsIn(panes, from)).length === 1 && !this.usedElsewhere(from);
  }

  /** The edges of a pane where a tab dropped makes another */
  edgesFor(id: string, to: number): readonly PaneEdge[] {
    const { layout, panes } = this.state;
    const from = paneOf(panes, id);
    if (!this.layouts || from === undefined) return [];
    return edgesFor(layout, layout.panes.length + (this.isAlone(id, from, to) ? 0 : 1));
  }

  /** The panes with a tab dropped at a pane's edge: those there are where it changes nothing */
  atEdge(id: string, to: number, edge: PaneEdge): MadePane | null {
    const { layout, panes } = this.state;
    const from = paneOf(panes, id);
    if (!this.layouts || from === undefined || !layout.panes.some(pane => pane.id === to))
      return null;
    return edgeLayout(layout, { from, to, edge, alone: this.isAlone(id, from, to) });
  }

  /** A tab dropped at a pane's edge: in a pane of its own there (`edgeLayout`), pinned and shown */
  dropAtEdge(id: string, to: number, edge: PaneEdge): void {
    const { layout, panes } = this.state;
    const next = this.atEdge(id, to, edge);
    const from = paneOf(panes, id);
    if (!next || from === undefined || next.layout === layout) return;
    if (next.made !== from) {
      this.splitOff(id, from, next);
      return;
    }
    this.asked(from);
    const tabs = showTab(pinTab(tabsIn(panes, from), id), id);
    this.arrange(next.layout, { ...panes, [from]: tabs }, from, true);
  }

  /** A tab taken to the pane after its own, or before */
  move(id: string, step: 1 | -1): void {
    const { layout, panes } = this.state;
    const from = paneOf(panes, id);
    const to = layout.panes[layout.panes.findIndex(pane => pane.id === from) + step]?.id;
    if (from !== undefined && to !== undefined) this.place(id, to);
  }

  /**
   * A tab put in a pane, `at` a place among its other tabs or last (`placeTab`, `movedTab`); its old
   * pane goes with the last one
   */
  place(id: string, to: number, at = Infinity): void {
    const { layout, panes, inUse } = this.state;
    const from = paneOf(panes, id);
    if (from === undefined || !layout.panes.some(pane => pane.id === to)) return;
    if (from === to) {
      this.asked(from);
      this.change(from, tabs => placeTab(tabs, id, at), true);
      return;
    }
    this.taken(id, from, to);
    this.arrange(layout, movedTab(panes, id, to, at), inUse, true);
    if (this.closeEmptied(from)) this.use(to);
  }

  /** A tab taken to another pane while the sheet's stored pins are read */
  private taken(id: string, from: number, to: number): void {
    const tabs = tabsIn(this.state.panes, from);
    const held = tabs.locked && (heldTab(tabs) ?? tabs.active) === id;
    this.asked(from, held ? false : undefined);
    this.asked(to, held ? true : undefined);
  }

  /** A pane closed: the tabs it has, on every sheet, go to the pane before it, or after the first */
  closePane(pane: number): void {
    const { layout, inUse } = this.state;
    const into = heirOf(layout, pane);
    if (into === undefined) return;
    const next = closedLayout(layout, pane, into);
    const joined = (panes: SheetPanes) => joinedPanes(layout, panes, pane, into);
    for (const [key, panes] of this.session) this.session.set(key, joined(panes));
    for (const waiting of this.waiting.values()) {
      waiting.before = joined(waiting.before);
      waiting.after = joined(waiting.after);
    }
    for (const { asked, locks } of [
      ...this.reading.values(),
      ...[...this.waiting.values()].map(waiting => waiting.meanwhile),
    ]) {
      if (asked.delete(pane)) asked.add(into);
      locks.delete(pane);
    }
    this.arrange(next, joined(this.state.panes), inUse === pane ? into : inUse, true);
    for (const [sheet, panes] of this.storedSheets())
      this.write(sheet, this.kept(sheet, panes), true);
  }

  /**
   * A pane without a tab closed, unless another sheet or chain level of the document has one in it.
   * What a sheet not shown yet has stored counts as far as the backend tells it at once
   */
  private closeEmptied(pane: number): boolean {
    const { layout, panes } = this.state;
    if (layout.panes.length < 2 || tabOrder(tabsIn(panes, pane)).length || this.usedElsewhere(pane))
      return false;
    this.closePane(pane);
    return true;
  }

  private usedElsewhere(pane: number): boolean {
    const { shown, layout } = this.state;
    if (!shown) return false;
    const sheets = this.backend.sheets?.();
    for (const [key, panes] of this.session) {
      const [doc, sheet] = key.split('\n');
      if (doc !== shown.doc || key === keyOf(shown) || (sheets && !sheets.includes(sheet)))
        continue;
      if (tabOrder(tabsIn(panes, pane)).length) return true;
    }
    const scope = this.backend.scope();
    if (!scope || !sheets) return false;
    return sheets.some(sheet => {
      const key = keyOf({ doc: shown.doc, sheet, level: '' });
      if (this.session.has(key) && !this.reading.has(key)) return false;
      const places = this.backend.placesOf?.(scope, sheet) ?? {};
      const ids =
        this.backend
          .pinsNow?.(scope, sheet)
          .map(entry => readPinEntry(entry, id => id in places, this.modes).id) ??
        Object.keys(places);
      return ids.some(id => paneAt(layout, places[id]) === pane);
    });
  }

  /** The panes' sizes changed */
  resize(layout: PaneLayout): void {
    if (layout === this.state.layout) return;
    this.put({ layout });
    this.layouts?.write(layout);
  }

  /** `moved`: not what the reader has pinned changed, but the panes, or what is stored came */
  private arrange(layout: PaneLayout, panes: SheetPanes, inUse: number, moved = false): void {
    const { shown, layout: was } = this.state;
    if (layout !== was) this.layouts?.write(layout);
    this.put({ layout, inUse, panes, ...this.keptModes(panes) });
    if (shown) this.session.set(keyOf(shown), panes);
    this.persist(moved);
  }

  /** A pane's tabs changed */
  private change(pane: number, change: (tabs: SheetTabs) => SheetTabs, moved = false): void {
    const { panes } = this.state;
    this.set({ ...panes, [pane]: change(tabsIn(panes, pane)) }, moved);
  }

  /** The tabs changed in the pane that has a monitor's, as asked for by the reader; gives the pane */
  private changeOf(id: string, change: (tabs: SheetTabs) => SheetTabs): number | undefined {
    const pane = paneOf(this.state.panes, id);
    this.asked(pane ?? this.state.inUse);
    if (pane !== undefined) this.change(pane, change, isEditor(id));
    return pane;
  }

  /** Noted while the shown sheet's stored pins are read */
  private asked(pane: number, lock?: boolean): void {
    const { shown } = this.state;
    const reading = shown && this.reading.get(keyOf(shown));
    if (!reading) return;
    reading.asked.add(pane);
    if (lock !== undefined) reading.locks.set(pane, lock);
  }

  /** The mode the tab starts with, once: later calls leave what it has */
  startMode(key: string, mode: Mode): void {
    if (!(key in this.state.modes)) this.putMode(key, mode);
  }

  /** The user's choice of a tab's mode */
  setMode(key: string, mode: Mode): void {
    this.picked.add(key);
    this.putMode(key, mode);
  }

  private putMode(key: string, mode: Mode): void {
    if (this.state.modes[key] === mode) return;
    this.store.setState({ modes: { ...this.state.modes, [key]: mode } });
    this.persist();
  }

  /**
   * The document's identity may have changed (a first save, a Save As): an identity gained
   * writes every sheet's pins of the session there
   */
  identityChanged(): void {
    const scope = this.backend.scope();
    if (scope === this.lastScope) return;
    this.enter(scope);
    this.persistAll();
  }

  /**
   * The pins go to this identity from now on. What was written there before is no longer known: a
   * Save As may have replaced that file, and its pins
   */
  private enter(scope: string | null): void {
    if (scope === this.lastScope) return;
    this.lastScope = scope;
    for (const known of [this.written, this.onDevice])
      for (const key of [...known.keys()]) if (key.startsWith(`${scope}\n`)) known.delete(key);
  }

  /** The document's identity came with a document loaded: its sheets read their own pins */
  identityLoaded(): void {
    this.enter(this.backend.scope());
  }

  /**
   * A sheet's pinned tabs as stored, each with its mode where it has one, and the locks; with their
   * panes while there's more than one
   */
  private kept(sheet: ShownSheet, panes: SheetPanes): KeptPins {
    const { layout, modes } = this.state;
    const ids: string[] = [];
    const pins: string[] = [];
    const places: Record<string, number> = {};
    for (const pane of layout.panes) {
      const tabs = tabsIn(panes, pane.id);
      const held = tabs.locked ? heldTab(tabs) : undefined;
      for (const id of tabs.pinned) {
        if (isEditor(id)) continue;
        ids.push(id);
        pins.push(pinEntry(id, modes[tabKey(sheet, id)], id === held));
        if (layout.panes.length > 1) places[id] = pane.id;
      }
    }
    return { ids, pins, places };
  }

  /**
   * The sheets of the shown document this session that have pins of their own. A sheet whose stored
   * pins are still being read is left out: it writes them when they come
   */
  private storedSheets(): [ShownSheet, SheetPanes][] {
    const { shown, panes } = this.state;
    if (!shown) return [];
    this.session.set(keyOf(shown), panes);
    return [...this.session].flatMap(([key, sheetPanes]): [ShownSheet, SheetPanes][] => {
      const [doc, sheet, level] = key.split('\n');
      return doc === shown.doc && level === '' && !this.reading.has(key)
        ? [[{ doc, sheet, level }, sheetPanes]]
        : [];
    });
  }

  /** The pins of every sheet of the shown document this session, by sheet */
  sessionPins(): Record<string, string[]> {
    return Object.fromEntries(
      this.storedSheets().map(([sheet, panes]) => [sheet.sheet, this.kept(sheet, panes).pins])
    );
  }

  /** The pins of every session sheet of the shown document, written where they belong */
  private persistAll(): void {
    for (const [sheet, panes] of this.storedSheets()) this.write(sheet, this.kept(sheet, panes));
  }

  /** The state changed, with the tabs of the pane in use beside it */
  private put(next: Partial<Omit<SidebarState<Mode>, 'tabs'>>): void {
    const { panes, inUse } = { ...this.state, ...next };
    const tabs = tabsIn(panes, inUse);
    this.store.setState({ ...next, tabs } as Partial<SidebarState<Mode>>);
  }

  private set(next: SheetPanes, moved = false): void {
    const { panes, layout, inUse } = this.state;
    if (!samePanes(panes, next)) this.arrange(layout, next, inUse, moved);
  }

  /** The modes without those of the shown sheet's tabs that have closed */
  private keptModes(next: SheetPanes): Partial<Pick<SidebarState<Mode>, 'modes'>> {
    const { shown, modes } = this.state;
    if (!shown) return {};
    const open = new Set(allTabs(next).map(id => tabKey(shown, id)));
    const prefix = `${keyOf(shown)}\n`;
    const gone = Object.keys(modes).filter(key => key.startsWith(prefix) && !open.has(key));
    if (!gone.length) return {};
    const kept = { ...modes };
    for (const key of gone) {
      delete kept[key];
      this.picked.delete(key);
    }
    return { modes: kept };
  }

  /** The shown sheet's pins written, when it keeps them on the device */
  private persist(moved = false): void {
    const { shown, panes } = this.state;
    if (!shown || shown.level !== '') return;
    // Its stored pins aren't read yet: they'd be overwritten
    if (this.reading.has(keyOf(shown))) return;
    this.write(shown, this.kept(shown, panes), moved);
  }

  /**
   * `moved` (`arrange`): only what changed is made in what is stored now. The rest of that can be
   * another BinEye's, or a pin whose monitor isn't there
   */
  private write({ doc, sheet }: ShownSheet, kept: KeptPins, moved = false): void {
    const scope = this.backend.scope();
    this.enter(scope);
    if (!scope) return;
    const wkey = `${scope}\n${sheet}`;
    const stored = this.backend.placesOf?.(scope, sheet) ?? {};
    const known = this.written.get(wkey);
    const { pins } = kept;
    // No pins either is written where it isn't known what there is
    const same = pins.join(' ') === known?.pins.join(' ');
    if (same && !moved) return;
    const places = moved
      ? this.movedPlaces(kept, known?.places ?? stored, stored, same)
      : kept.places;
    this.written.set(wkey, {
      pins,
      places: Object.fromEntries(kept.ids.flatMap(id => (id in places ? [[id, places[id]]] : []))),
    });
    if (!samePlaces(places, stored)) this.backend.writePlaces?.(scope, sheet, places);
    if (same) return;
    const key = keyOf({ doc, sheet, level: '' });
    if (!moved) {
      this.waiting.delete(key);
      this.enqueue(wkey, pins, () => this.backend.write(scope, sheet, pins));
      return;
    }
    const idOf = this.idIn(kept);
    const waiting = this.waiting.get(key);
    if (waiting) waiting.stored = withMissing(pins, waiting.stored, idOf);
    this.enqueue(wkey, pins, async before => {
      const now = (await this.backend.read(scope, sheet)) ?? [];
      const had = before.map(idOf);
      const mine = pins.flatMap(pin => {
        const there = now.find(entry => idOf(entry) === idOf(pin));
        // Not there any more: another BinEye unpinned it
        if (there === undefined) return had.includes(idOf(pin)) ? [] : [pin];
        return [before.includes(pin) ? there : pin];
      });
      await this.backend.write(scope, sheet, withMissing(mine, now, idOf));
    });
  }

  /** The stored panes with those that aren't right with the layout there is, and those not stored */
  private movedPlaces(
    { places }: KeptPins,
    was: PanePlaces,
    stored: PanePlaces,
    samePins: boolean
  ): PanePlaces {
    const { layout } = this.state;
    const ids = Object.keys(places);
    const wrong = ids.filter(id => paneAt(layout, was[id]) !== places[id]);
    if (samePins && !wrong.length) return stored;
    const changed = ids.filter(id => !(id in was) || wrong.includes(id));
    return { ...stored, ...Object.fromEntries(changed.map(id => [id, places[id]])) };
  }

  /** The monitor of a stored pin, over the pins there are */
  private idIn({ ids }: KeptPins): (entry: string) => string {
    return entry => readPinEntry(entry, id => ids.includes(id), this.modes).id;
  }

  /** `write` gets what the device has of the pins by then. One that failed is made up for by the next */
  private enqueue(
    wkey: string,
    pins: readonly string[],
    write: (before: readonly string[]) => Promise<void>
  ): void {
    const next = (this.queue.get(wkey) ?? Promise.resolve())
      .then(() => write(this.onDevice.get(wkey) ?? []))
      .then(() => void this.onDevice.set(wkey, pins))
      .catch(error => {
        console.warn('The monitor sidebar’s pins could not be stored', error);
        const written = this.written.get(wkey);
        if (written)
          this.written.set(wkey, { ...written, pins: [...(this.onDevice.get(wkey) ?? [])] });
      });
    this.queue.set(wkey, next);
  }

  private readStored(sheet: ShownSheet): void {
    const scope = this.backend.scope();
    this.enter(scope);
    if (!scope || sheet.level !== '') return;
    const key = keyOf(sheet);
    const meanwhile: Meanwhile = { asked: new Set(), locks: new Map() };
    this.reading.set(key, meanwhile);
    void this.backend
      .read(scope, sheet.sheet)
      .catch(() => null)
      .then(stored => {
        this.reading.delete(key);
        const { shown } = this.state;
        const here = shown && keyOf(shown) === key;
        const made = here ? this.state.panes : (this.session.get(key) ?? NO_PANES);
        const merged = this.restore(sheet, scope, stored ?? [], made, meanwhile);
        if (here) this.persist(true);
        // The sheet left meanwhile: what was chosen on it is written all the same
        else if (shown?.doc === sheet.doc && this.backend.scope() === scope)
          this.write(sheet, this.kept(sheet, merged), true);
      });
  }

  /** A sheet's stored pins put with the tabs `made` on it */
  private restore(
    sheet: ShownSheet,
    scope: string,
    stored: readonly string[],
    made: SheetPanes,
    meanwhile: Meanwhile
  ): SheetPanes {
    const { shown, layout } = this.state;
    const key = keyOf(sheet);
    const here = shown && keyOf(shown) === key;
    const live = here ? this.live : () => false;
    const read = stored.map(entry => ({ entry, ...readPinEntry(entry, live, this.modes) }));
    const places = this.backend.placesOf?.(scope, sheet.sheet) ?? {};
    const panes = layout.panes.map(({ id: pane }) => {
      const pins = read.filter(({ id }) => paneAt(layout, places[id]) === pane);
      const there = here ? this.live : () => true;
      const tabs = restoredTabs(
        pins.map(pin => pin.id),
        there,
        pins.find(pin => pin.locked && there(pin.id))?.id
      );
      return { pane, tabs, there: pins.filter(({ id }) => tabs.pinned.includes(id)) };
    });
    // The stored modes first, so a tab is never drawn without its own
    const modes = { ...this.state.modes };
    for (const { id, mode } of panes.flatMap(pane => pane.there)) {
      const at = tabKey(sheet, id);
      if (mode && !this.picked.has(at)) modes[at] = mode;
    }
    this.store.setState({ modes });
    // A pin whose monitor isn't here counts as written: an older copy of the document that is only
    // looked at (a diff's left side) leaves the pins of the newer one
    const found = panes.flatMap(pane => pane.there.map(pin => pin.entry));
    const foundIn = panes.flatMap(pane => pane.there.map(pin => pin.id));
    this.onDevice.set(`${scope}\n${sheet.sheet}`, found);
    this.written.set(`${scope}\n${sheet.sheet}`, {
      pins: found,
      places: Object.fromEntries(foundIn.flatMap(id => (id in places ? [[id, places[id]]] : []))),
    });
    const restored = Object.fromEntries(panes.map(({ pane, tabs }) => [pane, tabs]));
    const after = mergedPanes(layout, restored, made, meanwhile);
    if (found.length < stored.length)
      this.waiting.set(key, { scope, stored, meanwhile, before: made, after });
    else this.waiting.delete(key);
    if (!here) this.session.set(key, after);
    else if (!samePanes(this.state.panes, after))
      this.arrange(layout, after, this.state.inUse, true);
    return after;
  }

  /** The stored pins whose monitors have come since they were read, shown */
  private showArrived(): void {
    const { shown, panes, layout } = this.state;
    const waiting = shown && this.waiting.get(keyOf(shown));
    if (!waiting || this.backend.scope() !== waiting.scope) return;
    const { stored, before, after, meanwhile } = waiting;
    const come = stored
      .map(entry => readPinEntry(entry, this.live, this.modes).id)
      .some(id => this.live(id) && !Object.values(after).some(tabs => tabs.pinned.includes(id)));
    if (!come) return;
    if (samePanes(panes, after)) {
      this.restore(shown, waiting.scope, stored, before, meanwhile);
      return;
    }
    const asked = new Set(meanwhile.asked);
    const locks = new Map(meanwhile.locks);
    for (const { id } of layout.panes) {
      const tabs = tabsIn(panes, id);
      if (sameTabs(tabs, tabsIn(after, id))) continue;
      asked.add(id);
      if (tabOrder(tabs).length) locks.set(id, tabs.locked);
    }
    this.restore(shown, waiting.scope, stored, panes, { asked, locks });
  }
}
