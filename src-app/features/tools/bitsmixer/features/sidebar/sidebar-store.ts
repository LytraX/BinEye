/**
 * The monitor sidebar's tabs (UI.md, "The monitor sidebar"): the tab model (tab-model.ts) of the
 * sheet shown, kept for the session per document sheet, with the pins written to this device.
 * - **The sheet shown:** a document, a sheet and the chain level shown on it. Showing another one
 *   keeps the tabs of the one left for the session; one shown for the first time starts from its
 *   stored pins (read through the backend), the first active, no temporary tab.
 * - **Pins on the device:** each change of a sheet's pins is written through the backend
 *   (pins-host.ts: Save to file's per-device map, the same owner key). Only a top-level sheet of a
 *   document with an identity (a file) has stored pins: an Untitled document's, or a chain
 *   definition's shown on a sheet, are the session's. When the document gets its identity (its
 *   first save), every sheet's pins of the session are written.
 * - **The monitors there are:** `live` says which ids are monitors the sidebar shows (Save to
 *   file isn't one); a tab whose monitor is gone is dropped.
 * - **A tab's own mode** (a Report's Edit, Split or Preview): how this place looks at the
 *   monitor, so it's the tab's and not the node's. It starts from the node's when the tab is
 *   first drawn, and stays while the tab is open; never stored.
 * The active and temporary tabs are never stored.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  chooseTab,
  closeTab,
  NO_TABS,
  pinTab,
  pruneTabs,
  restoredTabs,
  sameTabs,
  tabOrder,
  unpinTab,
  type SheetTabs,
} from './tab-model';
import type { ReportMode } from '@shared/tools/bitsmixer/projection/sheet';

/** Where pins are kept on this device: the shown document's, by its identity */
export interface PinsBackend {
  /**
   * The document's identity on this host (its file), or null while it has none (Untitled):
   * its pins are the session's then
   */
  scope(): string | null;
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

export interface SidebarState {
  shown: ShownSheet | null;
  tabs: SheetTabs;
  /** Each open tab's own mode, by its sheet and monitor (`tabKey`) */
  modes: Readonly<Record<string, ReportMode>>;
}

/** A tab's key: its sheet's, and its monitor */
export function tabKey(sheet: ShownSheet, id: string): string {
  return `${keyOf(sheet)}\n${id}`;
}

function keyOf(s: ShownSheet): string {
  return `${s.doc}\n${s.sheet}\n${s.level}`;
}

export class SidebarTabs {
  readonly store: StoreApi<SidebarState> = createStore<SidebarState>()(() => ({
    shown: null,
    tabs: NO_TABS,
    modes: {},
  }));
  /** Each document sheet's tabs this session, by `keyOf` */
  private session = new Map<string, SheetTabs>();
  /** The pins last written per scope and sheet, so a write happens only on a change */
  private written = new Map<string, string>();
  /** The writes, one after the other per scope and sheet */
  private queue = new Map<string, Promise<void>>();
  /** The stored pins being read for a sheet shown for the first time */
  private reading = new Set<string>();
  private lastScope: string | null = null;
  private live: (id: string) => boolean = () => false;

  constructor(private backend: PinsBackend) {}

  get state(): SidebarState {
    return this.store.getState();
  }

  /**
   * The sheet shown and its monitors: a sheet shown again has its session's tabs; one shown for
   * the first time reads its stored pins. Its tabs lose the monitors that are gone, from the
   * second call for the same sheet on: on a switch the sheet's own nodes may come after its id,
   * and the monitors passed with the switch can still be the sheet left's
   */
  show(sheet: ShownSheet, live: (id: string) => boolean): void {
    this.live = live;
    const { shown, tabs } = this.state;
    const key = keyOf(sheet);
    if (shown && keyOf(shown) === key) {
      this.set(pruneTabs(tabs, live));
      return;
    }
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
    this.set(pruneTabs(this.state.tabs, live));
  }

  /** One monitor chosen: a selection of exactly it, or *Show in sidebar* */
  choose(id: string): void {
    if (!this.live(id)) return;
    this.set(chooseTab(this.state.tabs, id));
  }

  /** A tab activated in the strip (a click, Enter) */
  activate(id: string): void {
    this.choose(id);
  }

  pin(id: string): void {
    this.set(pinTab(this.state.tabs, id));
  }

  unpin(id: string): void {
    this.set(unpinTab(this.state.tabs, id));
  }

  close(id: string): void {
    this.set(closeTab(this.state.tabs, id));
  }

  /** The mode the tab starts with, once: later calls leave what it has */
  startMode(key: string, mode: ReportMode): void {
    if (!(key in this.state.modes)) this.setMode(key, mode);
  }

  setMode(key: string, mode: ReportMode): void {
    if (this.state.modes[key] === mode) return;
    this.store.setState({ modes: { ...this.state.modes, [key]: mode } });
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
      if (doc === shown.doc && level === '' && !this.reading.has(key)) out[sheet] = [...t.pinned];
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
  private keptModes(next: SheetTabs): Partial<SidebarState> {
    const { shown, modes } = this.state;
    if (!shown) return {};
    const open = new Set(tabOrder(next).map(id => tabKey(shown, id)));
    const prefix = `${keyOf(shown)}\n`;
    const gone = Object.keys(modes).filter(key => key.startsWith(prefix) && !open.has(key));
    if (!gone.length) return {};
    const kept = { ...modes };
    for (const key of gone) delete kept[key];
    return { modes: kept };
  }

  /** The shown sheet's pins written, when it keeps them on the device */
  private persist(): void {
    const { shown, tabs } = this.state;
    if (!shown || shown.level !== '') return;
    // Its stored pins aren't read yet: they'd be overwritten
    if (this.reading.has(keyOf(shown))) return;
    this.write(shown.sheet, tabs.pinned);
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
    const prev = this.queue.get(wkey) ?? Promise.resolve();
    const next = prev
      .then(() => this.backend.write(scope, sheet, pins))
      .catch(error => console.warn('bitsmixer: the sidebar pins could not be stored', error));
    this.queue.set(wkey, next);
  }

  private readStored(sheet: ShownSheet): void {
    const scope = this.backend.scope();
    this.lastScope = scope;
    if (!scope || sheet.level !== '') return;
    const key = keyOf(sheet);
    this.reading.add(key);
    void this.backend
      .read(scope, sheet.sheet)
      .catch(() => null)
      .then(stored => {
        this.reading.delete(key);
        this.written.set(`${scope}\n${sheet.sheet}`, (stored ?? []).join(' '));
        const shown = this.state.shown;
        const here = shown && keyOf(shown) === key;
        const tabs = here ? this.state.tabs : (this.session.get(key) ?? NO_TABS);
        const restored = restoredTabs(stored ?? [], here ? this.live : () => true);
        // Choices made while the pins were read stay: their temporary tab, their active one
        const merged: SheetTabs = {
          pinned: [...restored.pinned, ...tabs.pinned.filter(p => !restored.pinned.includes(p))],
          temporary:
            tabs.temporary !== null && !restored.pinned.includes(tabs.temporary)
              ? tabs.temporary
              : null,
          active: tabs.active ?? restored.active,
        };
        if (here) this.set(merged);
        else this.session.set(key, merged);
        if (here) this.persist();
      });
  }
}
