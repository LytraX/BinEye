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
 * Apart from a locked place's, the active tab is never stored; the temporary one never is.
 */
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { pinEntry, readPinEntry } from '@shared/domain/pin-entry';
import {
  chooseTab,
  closeTab,
  lockTabs,
  mergedTabs,
  NO_TABS,
  pinTab,
  pruneTabs,
  restoredTabs,
  sameTabs,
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
  return useStore(tabs.store, pick);
}

/** What the reader did on a sheet while its stored pins were read */
interface Meanwhile {
  asked: boolean;
  lock?: boolean;
}

/** A sheet's pins as read, some without their monitor, and the tabs before and after them */
interface Waiting {
  scope: string;
  stored: readonly string[];
  meanwhile: Meanwhile;
  before: SheetTabs;
  after: SheetTabs;
}

export class SidebarTabs<Mode extends string = never> {
  readonly store: StoreApi<SidebarState<Mode>> = createStore<SidebarState<Mode>>()(() => ({
    shown: null,
    tabs: NO_TABS,
    modes: {},
  }));
  /** Each document sheet's tabs this session, by `keyOf` */
  private session = new Map<string, SheetTabs>();
  /** The modes the user picked, by `tabKey`: stored ones read later don't replace them */
  private picked = new Set<string>();
  /** The pins last written per scope and sheet, so a write happens only on a change */
  private written = new Map<string, string>();
  /** The writes, one after the other per scope and sheet */
  private queue = new Map<string, Promise<void>>();
  /**
   * The stored pins being read for a sheet shown for the first time, and what the reader did there
   * meanwhile: asked for something by name, and the lock chosen
   */
  private reading = new Map<string, Meanwhile>();
  /** The sheets with a stored pin whose monitor isn't there, until it comes or the pins change */
  private waiting = new Map<string, Waiting>();
  private lastScope: string | null = null;
  private live: (id: string) => boolean = () => false;

  /** `modes`: the ones a tab can have of its own, in a tool that has any */
  constructor(
    private backend: PinsBackend,
    private modes: readonly Mode[] = []
  ) {}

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
    const { shown, tabs } = this.state;
    const key = keyOf(sheet);
    if (shown && keyOf(shown) === key) {
      this.setLive(live);
      return;
    }
    this.live = live;
    if (shown) this.session.set(keyOf(shown), tabs);
    const kept = this.session.get(key);
    this.store.setState({ shown: sheet, tabs: kept ?? NO_TABS });
    if (kept) return;
    this.session.set(key, NO_TABS);
    this.readStored(sheet);
  }

  /** The monitors there are changed (a delete, an undo, a load) */
  setLive(live: (id: string) => boolean): void {
    this.live = live;
    this.showArrived();
    this.set(pruneTabs(this.state.tabs, live));
  }

  /** One monitor selected on the canvas: shown, unless the view is locked */
  follow(id: string): void {
    const { tabs } = this.state;
    if (!tabs.locked && this.live(id)) this.set(chooseTab(tabs, id));
  }

  /** One monitor asked for by name (*Show in sidebar*, its tab): shown, the view locked or not */
  choose(id: string): void {
    if (!this.live(id)) return;
    this.asked();
    this.set(chooseTab(this.state.tabs, id));
  }

  /** A tab activated in the strip (a click, Enter) */
  activate(id: string): void {
    this.choose(id);
  }

  /** The view shown kept whatever is selected, or not */
  setLocked(locked: boolean): void {
    this.asked(locked);
    this.set((locked ? lockTabs : unlockTabs)(this.state.tabs));
  }

  pin(id: string): void {
    this.asked();
    this.set(pinTab(this.state.tabs, id));
  }

  unpin(id: string): void {
    this.asked();
    this.set(unpinTab(this.state.tabs, id));
  }

  close(id: string): void {
    this.asked();
    this.set(closeTab(this.state.tabs, id));
  }

  /** Noted while the shown sheet's stored pins are read */
  private asked(lock?: boolean): void {
    const { shown } = this.state;
    const reading = shown && this.reading.get(keyOf(shown));
    if (!reading) return;
    reading.asked = true;
    if (lock !== undefined) reading.lock = lock;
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
    this.lastScope = scope;
    this.persistAll();
  }

  /** The document's identity came with a document loaded: its sheets read their own pins */
  identityLoaded(): void {
    this.lastScope = this.backend.scope();
  }

  /** A sheet's pinned tabs as stored, each with its mode where it has one, and the lock */
  private entries(sheet: ShownSheet, { pinned, active, locked }: SheetTabs): string[] {
    return pinned.map(id =>
      pinEntry(id, this.state.modes[tabKey(sheet, id)], locked && id === active)
    );
  }

  /**
   * The pins of every sheet of the shown document this session, by sheet. A sheet whose stored
   * pins are still being read is left out: it writes them when they come
   */
  sessionPins(): Record<string, string[]> {
    const { shown, tabs } = this.state;
    const out: Record<string, string[]> = {};
    if (!shown) return out;
    this.session.set(keyOf(shown), tabs);
    for (const [key, t] of this.session) {
      const [doc, sheet, level] = key.split('\n');
      if (doc === shown.doc && level === '' && !this.reading.has(key))
        out[sheet] = this.entries({ doc, sheet, level }, t);
    }
    return out;
  }

  /** The pins of every session sheet of the shown document, written where they belong */
  private persistAll(): void {
    for (const [sheet, pins] of Object.entries(this.sessionPins())) this.write(sheet, pins);
  }

  private set(next: SheetTabs): void {
    const { tabs, shown } = this.state;
    if (sameTabs(tabs, next)) return;
    this.store.setState({ tabs: next, ...this.keptModes(next) });
    if (shown) this.session.set(keyOf(shown), next);
    this.persist();
  }

  /** The modes without those of the shown sheet's tabs that have closed */
  private keptModes(next: SheetTabs): Partial<SidebarState<Mode>> {
    const { shown, modes } = this.state;
    if (!shown) return {};
    const open = new Set(tabOrder(next).map(id => tabKey(shown, id)));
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
  private persist(): void {
    const { shown, tabs } = this.state;
    if (!shown || shown.level !== '') return;
    // Its stored pins aren't read yet: they'd be overwritten
    if (this.reading.has(keyOf(shown))) return;
    this.write(shown.sheet, this.entries(shown, tabs));
  }

  private write(sheet: string, pins: readonly string[]): void {
    const scope = this.backend.scope();
    this.lastScope = scope;
    if (!scope) return;
    const wkey = `${scope}\n${sheet}`;
    const value = pins.join(' ');
    // Nothing stored yet and no pins: nothing to write
    if ((this.written.get(wkey) ?? '') === value) return;
    this.written.set(wkey, value);
    const { shown } = this.state;
    if (shown) this.waiting.delete(keyOf({ doc: shown.doc, sheet, level: '' }));
    const prev = this.queue.get(wkey) ?? Promise.resolve();
    const next = prev
      .then(() => this.backend.write(scope, sheet, pins))
      .catch(error => console.warn('The monitor sidebar’s pins could not be stored', error));
    this.queue.set(wkey, next);
  }

  private readStored(sheet: ShownSheet): void {
    const scope = this.backend.scope();
    this.lastScope = scope;
    if (!scope || sheet.level !== '') return;
    const key = keyOf(sheet);
    const meanwhile: { asked: boolean; lock?: boolean } = { asked: false };
    this.reading.set(key, meanwhile);
    void this.backend
      .read(scope, sheet.sheet)
      .catch(() => null)
      .then(stored => {
        this.reading.delete(key);
        const { shown } = this.state;
        const here = shown && keyOf(shown) === key;
        const made = here ? this.state.tabs : (this.session.get(key) ?? NO_TABS);
        const merged = this.restore(sheet, scope, stored ?? [], made, meanwhile);
        if (here) this.persist();
        // The sheet left meanwhile: what was chosen on it is written all the same
        else if (shown?.doc === sheet.doc && this.backend.scope() === scope)
          this.write(sheet.sheet, this.entries(sheet, merged));
      });
  }

  /** A sheet's stored pins put with the tabs `made` on it */
  private restore(
    sheet: ShownSheet,
    scope: string,
    stored: readonly string[],
    made: SheetTabs,
    meanwhile: Meanwhile
  ): SheetTabs {
    const { shown } = this.state;
    const key = keyOf(sheet);
    const here = shown && keyOf(shown) === key;
    const read = stored.map(entry =>
      readPinEntry(entry, here ? this.live : () => false, this.modes)
    );
    const restored = restoredTabs(
      read.map(pin => pin.id),
      here ? this.live : () => true,
      read.find(pin => pin.locked)?.id
    );
    // The stored modes first, so a tab is never drawn without its own
    const modes = { ...this.state.modes };
    for (const { id, mode } of read) {
      const at = tabKey(sheet, id);
      if (mode && restored.pinned.includes(id) && !this.picked.has(at)) modes[at] = mode;
    }
    this.store.setState({ modes });
    // A pin whose monitor isn't here counts as written: an older copy of the document that is only
    // looked at (a diff's left side) leaves the pins of the newer one
    const there = stored.filter((_, i) => restored.pinned.includes(read[i].id));
    this.written.set(`${scope}\n${sheet.sheet}`, there.join(' '));
    const after = mergedTabs(restored, made, meanwhile.asked, meanwhile.lock);
    if (there.length < stored.length)
      this.waiting.set(key, { scope, stored, meanwhile, before: made, after });
    else this.waiting.delete(key);
    if (here) this.set(after);
    else this.session.set(key, after);
    return after;
  }

  /** The stored pins whose monitors have come since they were read, shown */
  private showArrived(): void {
    const { shown, tabs } = this.state;
    const waiting = shown && this.waiting.get(keyOf(shown));
    if (!waiting || this.backend.scope() !== waiting.scope) return;
    const { stored, before, after, meanwhile } = waiting;
    const come = stored
      .map(entry => readPinEntry(entry, this.live, this.modes).id)
      .some(id => this.live(id) && !after.pinned.includes(id));
    if (!come) return;
    const untouched = sameTabs(tabs, after);
    this.restore(
      shown,
      waiting.scope,
      stored,
      untouched ? before : tabs,
      untouched ? meanwhile : { asked: true }
    );
  }
}
