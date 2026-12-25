/**
 * The panel and the sidebar's window with its panes, together, against a small model of their rules
 * (node-canvas/README.md, "The monitor sidebar"), for each tool that has the sidebar: random
 * selections, tab clicks, pins, unpins, closes, locks, splits, moves between panes, tabs put at a place
 * of a strip or dropped at a pane's edge, panes closed, used and resized, *Show in sidebar*, *Show in the window*, sheet switches, deletes with undo, the
 * window opened and closed, another document opened whose nodes have the same ids, and the app started
 * again over the same device, which can have pins then
 * whose monitors aren't on the sheet. After each event every pane's tabs and lock are the model's, and so
 * is what the device holds of them; those other pins stay until the reader changes what is pinned; no
 * monitor is in two panes, and the window's pins are a list that a version without panes reads.
 *
 * In a tool that edits its nodes in a tab (`edits`) those tabs are opened, moved between the two
 * places and brought back among the rest: they stand among the pinned ones, aren't on the device,
 * and one is never in both places.
 */
import { isPinsValue } from '@shared/domain/pin-entry';
import { allTabs, PANE_EDGES, paneAt, paneSizes, resizedLayout, type PaneEdge } from './panes';
import type { PinsBackend, SidebarTabs } from './sidebar-store';
import type { SidebarWindow } from './sidebar-window';
import { editedNode, editorTab, NO_TABS, tabOrder } from './tab-model';

type Place = 'panel' | 'window';
const PLACES: Place[] = ['panel', 'window'];

/** A tool as the events act on it */
export interface LockedTool {
  tabs: Record<Place, SidebarTabs<string>>;
  pins: Record<Place, PinsBackend>;
  sidebarWindow: SidebarWindow;
  /** Two sheets, with nodes of the same ids */
  sheets: readonly [string, string];
  /** Another document with the sheets as they were first, the first shown, and nothing on the device */
  load: () => void;
  /**
   * Another document opened, whose nodes have the same ids and are other kinds, then the first again
   * as it was; `look` after each step in which the page can be drawn
   */
  openAnother: (look: (step: string) => void) => Promise<void>;
  /** The tabs as the app starts with them, kept in step; the returned function stops that */
  start: () => () => void;
  /** The sheet shown, its nodes and those that are monitors */
  sheet: () => string;
  showSheet: (id: string) => void;
  nodes: () => string[];
  monitors: () => string[];
  /** The user's selection; gives what is selected then */
  select: (id: string, add: boolean) => readonly string[];
  clearSelection: () => void;
  /** One step of the history */
  remove: (id: string) => void;
  undo: () => void;
  /** *Show in sidebar*, which can open the panel, in a tool that has it */
  showInSidebar?: { show: (id: string) => void; panelOpen: () => boolean };
  /** The nodes edited in a tab, in a tool that has them; `here` brings the editing back */
  edits?: {
    nodes: () => string[];
    open: Record<Place, (id: string) => void>;
    here: (id: string) => void;
  };
}

/** Not a monitor of any sheet */
const ABSENT = 'elsewhere';

/** One pane's tabs on one sheet, in the strip's order */
interface View {
  tabs: { id: string; pinned: boolean }[];
  shown: string | null;
  /** The monitor's tab shown, or the last one shown before an editor's: the lock is on it */
  own: string | null;
  locked: boolean;
}

interface ModelPane {
  share: number;
  /** By sheet; none until the sheet is shown */
  views: Map<string, View>;
}

class Model {
  panes: Record<Place, ModelPane[]> = {
    panel: [{ share: 1, views: new Map() }],
    window: [{ share: 1, views: new Map() }],
  };
  /** The window's pane in use */
  used = this.panes.window[0];
  stacked = false;
  open = false;
  panelOpen = false;
  /** The sheets shown since the app started: another one has only what is stored of it */
  visited = new Set<string>();
  /** The pins on the device whose monitors aren't there, by place and sheet: the pane of each */
  absent = new Map<string, ModelPane>();
  /** `told`: the pins of a sheet not shown yet that the tool can tell the pane of */
  constructor(
    public sheet: string,
    private there: () => string[],
    private told: (sheet: string) => readonly string[]
  ) {}

  view(pane: ModelPane, sheet = this.sheet): View {
    let view = pane.views.get(sheet);
    if (!view) pane.views.set(sheet, (view = { tabs: [], shown: null, own: null, locked: false }));
    return view;
  }
  paneWith(place: Place, id: string): ModelPane | undefined {
    return this.panes[place].find(p => this.view(p).tabs.some(t => t.id === id));
  }
  /** From the pane in use on, and around: the first that isn't locked */
  freePane(place: Place): ModelPane | undefined {
    const panes = this.panes[place];
    const at = Math.max(0, panes.indexOf(this.used));
    return [...panes.slice(at), ...panes.slice(0, at)].find(p => !this.view(p).locked);
  }
  /** A selection: where the monitor is, else where there's room; never into a locked pane */
  select(place: Place, id: string) {
    const pane = this.paneWith(place, id) ?? this.freePane(place);
    if (pane && !this.view(pane).locked) this.show(pane, id);
  }
  /** Asked for by name: a lock doesn't keep it away */
  ask(place: Place, id: string) {
    const used = place === 'window' ? this.used : this.panes.panel[0];
    this.show(this.paneWith(place, id) ?? this.freePane(place) ?? used, id);
  }
  /** A tab shown: a new one takes the temporary one's place; a lock holds it, pinned */
  show(pane: ModelPane, id: string) {
    const v = this.view(pane);
    if (v.shown === id) return;
    if (!v.tabs.some(t => t.id === id)) {
      const pinned = v.tabs.filter(t => t.pinned);
      v.tabs =
        editedNode(id) === null
          ? [...pinned, { id, pinned: false }]
          : [...pinned, { id, pinned: true }, ...v.tabs.filter(t => !t.pinned)];
    }
    this.showIn(v, id);
    if (v.locked && v.own === id) this.pin(pane, id);
  }
  showIn(v: View, id: string | null) {
    v.shown = id;
    if (id === null || editedNode(id) === null) v.own = id;
  }
  pin(pane: ModelPane, id: string | null) {
    for (const t of this.view(pane).tabs) if (t.id === id) t.pinned = true;
  }
  unpin(pane: ModelPane, id: string) {
    const v = this.view(pane);
    if (editedNode(id) !== null || !v.tabs.some(t => t.id === id && t.pinned)) return;
    const held = v.locked && v.own !== id;
    if (held) this.pin(pane, v.own);
    v.tabs = [...v.tabs.filter(t => t.pinned && t.id !== id), { id, pinned: false }];
    if (!held) this.showIn(v, id);
  }
  /** A tab taken out of its pane */
  take(pane: ModelPane, id: string) {
    const v = this.view(pane);
    const at = v.tabs.findIndex(t => t.id === id);
    if (at < 0) return;
    v.tabs.splice(at, 1);
    const { own } = v;
    if (v.shown !== id && own !== id) return;
    const near = [...v.tabs.slice(at), ...v.tabs.slice(0, at).reverse()].map(t => t.id);
    if (own === id) v.own = near.find(tab => editedNode(tab) === null) ?? null;
    if (v.shown === id) this.showIn(v, (editedNode(id) !== null ? own : null) ?? near[0] ?? null);
    // A lock on an editor alone is no monitor's
    if (v.shown === null || (own === null && v.own !== null)) v.locked = false;
    else if (v.locked && editedNode(id) === null) this.pin(pane, v.own);
  }
  close(place: Place, pane: ModelPane, id: string) {
    this.take(pane, id);
    if (!this.hasTabs(pane)) this.closePane(place, pane);
  }
  /** A tab in it, on any sheet */
  hasTabs(pane: ModelPane): boolean {
    return [...pane.views].some(([sheet, { tabs }]) => {
      if (this.visited.has(sheet)) return tabs.length > 0;
      const ids = tabs.map(t => t.id);
      if (this.absent.get(`window ${sheet}`) === pane) ids.push(ABSENT);
      return ids.some(id => this.told(sheet).includes(id));
    });
  }
  /** Taken from its pane to a place among another one's pinned tabs, and shown there, its lock with it */
  carry(from: ModelPane, pane: ModelPane, id: string, at = Infinity) {
    const old = this.view(from);
    const v = this.view(pane);
    if (old.locked && (old.own ?? old.shown) === id) {
      old.locked = false;
      v.locked = true;
    }
    this.take(from, id);
    this.insert(v, id, at);
    this.showIn(v, id);
  }
  /** Pinned, before the pinned tab that has this place */
  private insert(v: View, id: string, at: number) {
    const pinned = v.tabs.filter(t => t.pinned);
    pinned.splice(at, 0, { id, pinned: true });
    v.tabs = [...pinned, ...v.tabs.filter(t => !t.pinned)];
  }
  /** Put at a place among a strip's other tabs, as its line shows it */
  put(place: Place, from: ModelPane, to: ModelPane, id: string, at: number) {
    if (from === to) {
      const v = this.view(from);
      const tab = v.tabs.find(t => t.id === id);
      const rest = v.tabs.filter(t => t !== tab);
      if (!tab || (!tab.pinned && at >= rest.length)) return;
      v.tabs = rest;
      this.insert(v, id, at);
      return;
    }
    this.carry(from, to, id, at);
    if (this.hasTabs(from)) return;
    this.closePane(place, from);
    this.used = to;
  }
  /** Whether a drop at the edge was one that makes or moves a pane */
  dropAtEdge(from: ModelPane, to: ModelPane, id: string, edge: PaneEdge): boolean {
    const { window: panes } = this.panes;
    const stacked = edge === 'top' || edge === 'bottom';
    const after = edge === 'bottom' || edge === 'right' ? 1 : 0;
    const last = from !== to && this.hasOnly(from, id);
    const count = panes.length + (last ? 0 : 1);
    const turned = panes.length > 1 && stacked !== this.stacked;
    if (count > 4 || (turned && count > 2)) return false;
    // Already the pane at that edge
    if (last && !turned && panes[panes.indexOf(to) + (after || -1)] === from) return false;
    this.pin(from, id);
    to.share /= 2;
    const made: ModelPane = { share: to.share, views: new Map() };
    panes.splice(panes.indexOf(to) + after, 0, made);
    this.carry(from, made, id);
    this.used = from;
    if (last) {
      this.closePane('window', from);
      this.used = made;
      if (turned) for (const pane of panes) pane.share = 0.5;
    }
    this.stacked = stacked;
    return true;
  }
  /** The tab is the only one it has on any sheet */
  private hasOnly(pane: ModelPane, id: string): boolean {
    const v = this.view(pane);
    const { tabs } = v;
    if (tabs.length !== 1 || tabs[0].id !== id) return false;
    v.tabs = [];
    const none = !this.hasTabs(pane);
    v.tabs = tabs;
    return none;
  }
  split(pane: ModelPane, id: string, stacked: boolean) {
    const { window } = this.panes;
    if (window.length === 4) return;
    pane.share /= 2;
    const made: ModelPane = { share: pane.share, views: new Map() };
    window.splice(window.indexOf(pane) + 1, 0, made);
    this.stacked = stacked;
    this.carry(pane, made, id);
    this.used = pane;
  }
  move(pane: ModelPane, id: string, step: number) {
    const to = this.panes.window[this.panes.window.indexOf(pane) + step];
    if (!to) return;
    this.carry(pane, to, id);
    if (this.hasTabs(pane)) return;
    this.closePane('window', pane);
    this.used = to;
  }
  closePane(place: Place, pane: ModelPane) {
    const panes = this.panes[place];
    if (panes.length === 1) return;
    const at = panes.indexOf(pane);
    const into = panes[at - 1] ?? panes[at + 1];
    for (const sheet of new Set([...pane.views.keys(), ...into.views.keys()]))
      into.views.set(sheet, this.joined(sheet, pane, into, at === 0));
    for (const [key, where] of this.absent) if (where === pane) this.absent.set(key, into);
    into.share += pane.share;
    panes.splice(at, 1);
    if (this.used === pane) this.used = into;
    if (panes.length === 1) this.stacked = false;
  }
  private joined(sheet: string, gone: ModelPane, into: ModelPane, first: boolean): View {
    const from = this.view(gone, sheet);
    const kept = this.view(into, sheet);
    const both = first ? [from, kept] : [kept, from];
    const stored = both.flatMap(v => v.tabs);
    if (!this.visited.has(sheet)) {
      const held = both.find(v => v.locked);
      const shown = held?.shown ?? stored[0]?.id ?? null;
      return { tabs: stored, shown, own: shown, locked: !!held };
    }
    if (!kept.tabs.length || !from.tabs.length) return kept.tabs.length ? kept : from;
    // One temporary tab: the kept pane's, else the other's
    const loose = [...kept.tabs, ...from.tabs].find(t => !t.pinned);
    const tabs = stored.filter(t => t !== loose).map(t => ({ ...t, pinned: true }));
    return { ...kept, tabs: loose ? [...tabs, loose] : tabs };
  }
  toggleLock(pane: ModelPane) {
    const v = this.view(pane);
    if (v.shown === null) return;
    v.locked = !v.locked;
    if (v.locked) this.pin(pane, v.own);
  }
  /** The places a selection goes to, the window first: each that's there with a pane not locked */
  targets(): Place[] {
    return (['window', 'panel'] as const).filter(
      place => (place === 'panel' || this.open) && this.freePane(place)
    );
  }
  prune() {
    const there = this.there();
    for (const pane of PLACES.flatMap(place => this.panes[place]))
      for (const { id } of [...this.view(pane).tabs]) if (!there.includes(id)) this.take(pane, id);
  }
  stored(place: Place, sheet = this.sheet): string[] {
    return this.panes[place].flatMap(pane => {
      const v = this.view(pane, sheet);
      return v.tabs
        .filter(t => t.pinned && editedNode(t.id) === null)
        .map(t => (v.locked && v.own === t.id ? `${t.id}..lock` : t.id));
    });
  }
  /** Only what's stored is left: the panes, their pins, and a lock on a pinned tab */
  restart() {
    this.open = false;
    this.used = this.panes.window[0];
    this.reopen();
  }
  /** The document opened again, the app and its window staying */
  reopen() {
    this.visited.clear();
    for (const v of PLACES.flatMap(place => this.panes[place]).flatMap(p => [
      ...p.views.values(),
    ])) {
      v.tabs = v.tabs.filter(t => t.pinned && editedNode(t.id) === null);
      v.locked &&= v.tabs.some(t => t.id === v.own);
      this.showIn(v, v.locked ? v.own : (v.tabs[0]?.id ?? null));
    }
  }
}

/** A window as a browser opens it, as far as its owner needs one */
function fakeWindow(): Window {
  const win = {
    closed: false,
    ...{ screenX: 0, screenY: 0, outerWidth: 536, outerHeight: 833 },
    close: () => void (win.closed = true),
    focus: () => undefined,
    moveTo: () => undefined,
    resizeTo: () => undefined,
  };
  return win as unknown as Window;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

async function stored(pins: PinsBackend, sheet: string): Promise<readonly string[]> {
  return (await pins.read(pins.scope() ?? '', sheet)) ?? [];
}

/** Another pin put among a sheet's stored ones, in a pane, as the document's newer copy could have left it */
async function putAbsent(
  tool: LockedTool,
  place: Place,
  sheet: string,
  random: (n: number) => number
) {
  const backend = tool.pins[place];
  const scope = backend.scope() ?? '';
  const pins = [...(await stored(backend, sheet))];
  if (pins.some(pin => pin.startsWith(ABSENT))) return undefined;
  pins.splice(random(pins.length + 1), 0, ABSENT + (random(3) ? '' : '..lock'));
  await backend.write(scope, sheet, pins);
  const { panes } = tool.tabs[place].state.layout;
  const at = random(panes.length);
  if (panes.length > 1)
    backend.writePlaces?.(scope, sheet, {
      ...backend.placesOf?.(scope, sheet),
      [ABSENT]: panes[at].id,
    });
  return at;
}

let stop: () => void = () => undefined;
function restart(tool: LockedTool): void {
  tool.sidebarWindow.close();
  stop();
  stop = tool.start();
}

async function run(
  tool: LockedTool,
  seed: number,
  events: number,
  seen: Set<string>
): Promise<void> {
  let state = seed * 7919;
  const random = (n: number) => {
    state = (Math.imul(state, 48271) >>> 0) % 2147483647;
    return state % n;
  };
  const pick = <T>(xs: readonly T[]): T => xs[random(xs.length)];
  tool.load();
  restart(tool);
  await settle();
  const all = tool.nodes();
  const { window: windowPins } = tool.pins;
  const { edits } = tool;
  const there = () => [...tool.monitors(), ...(edits?.nodes() ?? []).map(editorTab)];
  const model = new Model(tool.sheets[0], there, sheet => {
    const scope = windowPins.scope() ?? '';
    const pins = windowPins.pinsNow?.(scope, sheet).map(pin => pin.replace('..lock', ''));
    return pins ?? Object.keys(windowPins.placesOf?.(scope, sheet) ?? {});
  });
  const everyPin = () =>
    PLACES.flatMap(place =>
      tool.sheets.map(sheet => [`${place} ${sheet}`, model.stored(place, sheet).join(' ')])
    );
  let deletes = 0;
  const select = (id: string, add = false) => {
    const selected = tool.select(id, add);
    if (selected.length === 1 && tool.monitors().includes(selected[0]))
      for (const to of model.targets()) model.select(to, selected[0]);
  };

  for (let n = 0; n < events; n++) {
    const place = pick(PLACES);
    const store = tool.tabs[place];
    const count = model.panes.window.length;
    const at = random(model.panes[place].length);
    const pane = model.panes[place][at];
    const paneId = store.state.layout.panes[at].id;
    const { tabs } = model.view(pane);
    const tab = tabs.length ? pick(tabs).id : all[0];
    const where = `${place} ${at + 1}`;
    const there = tool.monitors();
    const roll = random(edits ? 150 : 130);
    const pinned = new Map(everyPin() as [string, string][]);
    let byPin = true;
    let event: string;
    if (roll >= 130 && edits?.nodes().length) {
      byPin = false;
      event = editEvent(edits, model, pick(edits.nodes()), random(6));
      if (event.startsWith('delete')) {
        tool.remove(event.split(' ')[1]);
        deletes++;
      }
    } else if (roll >= 100) {
      byPin = false;
      event = paneEvent(tool, model, random);
    } else if (roll < 4) {
      const index = random(tabs.length + 1);
      byPin = false;
      event = `order ${where} ${tab} at ${index}`;
      if (tabs.length) {
        store.place(tab, paneId, index);
        model.put(place, pane, pane, tab, index);
      }
    } else if (roll < 30) {
      const id = pick(tool.nodes());
      event = `select ${id}`;
      select(id);
    } else if (roll < 33) {
      event = 'select none, then add to the selection';
      tool.clearSelection();
      select(pick(tool.nodes()), true);
      select(pick(tool.nodes()), true);
    } else if (roll < 41) {
      event = `click ${where} ${tab}`;
      if (tabs.length) {
        store.activate(tab);
        model.show(pane, tab);
      }
    } else if (roll < 49) {
      event = `pin ${where} ${tab}`;
      if (tabs.length) store.pin(tab);
      model.pin(pane, tab);
    } else if (roll < 54) {
      event = `unpin ${where} ${tab}`;
      if (tabs.length) store.unpin(tab);
      model.unpin(pane, tab);
    } else if (roll < 62) {
      event = `close ${where} ${tab}`;
      if (tabs.length) {
        store.close(tab);
        model.close(place, pane, tab);
      }
    } else if (roll < 74) {
      event = `lock or unlock ${where}`;
      store.setLocked(!(store.state.panes[paneId] ?? NO_TABS).locked, paneId);
      model.toggleLock(pane);
    } else if (roll < 78 && there.length && tool.showInSidebar) {
      const id = pick(there);
      event = `Show in sidebar ${id}`;
      tool.showInSidebar.show(id);
      const free = model.targets();
      const [to = model.open ? 'window' : 'panel', ...others] = free;
      model.ask(to, id);
      for (const p of others) model.select(p, id);
      if (to === 'panel') model.panelOpen = true;
    } else if (roll < 85) {
      // By the toolbar's button, or a monitor's menu: opened on it, or shown in the open window
      const id = there.length && random(2) ? pick(there) : undefined;
      event = `window ${id ?? ''}`;
      tool.sidebarWindow.open(id);
      const { shown: tab } = model.view(model.panes.panel[0]);
      const shown = tab !== null && editedNode(tab) === null ? tab : null;
      if (id) model.ask('window', id);
      else if (!model.open && shown && model.panes.window.every(p => !model.view(p).shown))
        model.select('window', shown);
      model.open = true;
    } else if (roll < 89) {
      event = 'window closed';
      tool.sidebarWindow.close();
      model.open = false;
    } else if (roll < 92 && there.length) {
      const id = pick(there);
      event = `delete ${id}`;
      tool.remove(id);
      deletes++;
    } else if (roll < 95 && deletes) {
      event = 'undo a delete';
      deletes--;
      tool.undo();
    } else if (roll < 98) {
      event = 'another sheet';
      tool.showSheet(tool.sheets.find(s => s !== model.sheet) as string);
    } else if (roll < 99) {
      event = 'open another document, and this one again';
      byPin = false;
      const wrong: string[] = [];
      await tool.openAnother(when => {
        const drawable = [...tool.monitors(), ...(edits?.nodes() ?? []).map(editorTab)];
        for (const p of PLACES)
          for (const id of allTabs(tool.tabs[p].state.panes))
            if (!drawable.includes(id)) wrong.push(`${when}: ${p} ${id}`);
      });
      expect({ event: `seed ${seed}, event ${n}: ${event}`, wrong }).toEqual({
        event: `seed ${seed}, event ${n}: ${event}`,
        wrong: [],
      });
      deletes = 0;
      model.reopen();
    } else {
      event = 'the app started again';
      if (random(2)) {
        const sheet = pick(tool.sheets);
        event += `, another pin on ${sheet} in the ${place}`;
        const put = await putAbsent(tool, place, sheet, random);
        if (put !== undefined) model.absent.set(`${place} ${sheet}`, model.panes[place][put]);
      }
      byPin = false;
      restart(tool);
      model.restart();
    }
    await settle();
    // Which sheet is shown and its monitors are the sheet's to say: an undo goes where it was made
    model.sheet = tool.sheet();
    model.prune();

    model.visited.add(model.sheet);
    if (byPin && !(editedNode(tab) !== null && event.endsWith(tab)))
      for (const [key, pins] of everyPin()) if (pinned.get(key) !== pins) model.absent.delete(key);

    const step = `seed ${seed}, event ${n}: ${event}`;
    const is = { step, open: tool.showInSidebar?.panelOpen(), places: [] as unknown[] };
    const wanted: typeof is = { step, open: tool.showInSidebar && model.panelOpen, places: [] };
    for (const p of PLACES) {
      const { layout, panes, inUse } = tool.tabs[p].state;
      const drawn = layout.panes.map(({ id: paneIs, share }) => {
        const s = panes[paneIs] ?? NO_TABS;
        const strip = tabOrder(s).map(id => ({ id, pinned: s.pinned.includes(id) }));
        return [strip, s.active, s.locked, share.toFixed(6), p === 'window' && paneIs === inUse];
      });
      const all = await stored(tool.pins[p], model.sheet);
      const pins = all.filter(pin => !pin.startsWith(ABSENT));
      expect({ step, absent: all.length - pins.length }).toEqual({
        step,
        absent: model.absent.has(`${p} ${model.sheet}`) ? 1 : 0,
      });
      is.places.push([layout.stacked, drawn, pins, byPane(tool, p, model.sheet, pins)]);
      wanted.places.push([
        p === 'window' && model.stacked,
        model.panes[p].map(pane => {
          const v = model.view(pane);
          return [v.tabs, v.shown, v.locked, pane.share.toFixed(6), pane === model.used];
        }),
        model.stored(p),
        model.panes[p].map(pane =>
          model
            .view(pane)
            .tabs.filter(t => t.pinned && editedNode(t.id) === null)
            .map(t => t.id)
        ),
      ]);
      const strips = layout.panes.flatMap(({ id }) => tabOrder(panes[id] ?? NO_TABS));
      expect({ step, twice: strips.filter((id, i) => strips.indexOf(id) !== i) }).toEqual({
        step,
        twice: [],
      });
      expect({ step, valid: !pins.length || isPinsValue(pins.join(' ')) }).toEqual({
        step,
        valid: true,
      });
    }
    expect(is).toEqual(wanted);
    const open = PLACES.flatMap(p => Object.values(tool.tabs[p].state.panes).flatMap(tabOrder));
    const editors = open.filter(id => editedNode(id) !== null);
    expect({ step, editors: new Set(editors).size }).toEqual({ step, editors: editors.length });
    const kept = (pane: ModelPane) => (model.view(pane).locked ? 'locked' : 'free');
    const locks = [
      `panel ${kept(model.panes.panel[0])}`,
      `window ${[...new Set(model.panes.window.map(kept))].sort().join(' and ')}`,
    ];
    seen.add([event.split(' ')[0], model.open ? 'open' : 'closed', ...locks].join(', '));
    seen.add(`${event.split(' ')[0]} with ${count}`);
  }
}

/** A sheet's stored pins by the pane each comes back in */
function byPane(tool: LockedTool, place: Place, sheet: string, pins: readonly string[]) {
  const backend = tool.pins[place];
  const places = backend.placesOf?.(backend.scope() ?? '', sheet) ?? {};
  const ids = pins.map(pin => pin.replace(/\.\.lock$/, ''));
  const { layout } = tool.tabs[place].state;
  return layout.panes.map(({ id: pane }) => ids.filter(id => paneAt(layout, places[id]) === pane));
}

/** A node edited in a tab of the panel or the window, or in the node again; or deleted, by the caller */
function editEvent(
  edits: NonNullable<LockedTool['edits']>,
  model: Model,
  node: string,
  roll: number
): string {
  const id = editorTab(node);
  const leave = (places: Place[]) => {
    for (const place of places) {
      const pane = model.paneWith(place, id);
      if (pane) model.close(place, pane, id);
    }
  };
  if (roll === 0) return `delete ${node}`;
  if (roll === 1) {
    edits.here(node);
    leave(PLACES);
    return `edithere ${node}`;
  }
  const place = roll < 4 ? 'panel' : 'window';
  edits.open[place](node);
  leave(PLACES.filter(p => p !== place));
  model.ask(place, id);
  if (place === 'panel') model.panelOpen = true;
  else model.open = true;
  return `edit ${node} in the ${place}`;
}

/** Something done to the window's panes */
function paneEvent(tool: LockedTool, model: Model, random: (n: number) => number): string {
  const { window: store } = tool.tabs;
  const { layout } = store.state;
  const { window: panes } = model.panes;
  const at = random(panes.length);
  const pane = panes[at];
  const { tabs } = model.view(pane);
  const roll = random(16);
  if (roll < 3) {
    store.use(layout.panes[at].id);
    model.used = pane;
    return `use pane ${at + 1}`;
  }
  if (roll < 4) {
    store.closePane(layout.panes[at].id);
    model.closePane('window', pane);
    return `closepane ${at + 1}`;
  }
  if (roll < 5) {
    if (panes.length === 1) return 'resize nothing';
    const left = random(panes.length - 1);
    const sizes = paneSizes(layout, 1000);
    const size = Math.round(sizes[left] / 2 + sizes[left + 1] / 3);
    store.resize(resizedLayout(layout, sizes, left, size));
    // Where it is already: each keeps its share, which can be another one than its size
    if (size === Math.round(sizes[left])) return `resize ${left + 1} to its own size`;
    panes.forEach((p, i) => {
      const both = sizes[left] + sizes[left + 1];
      const px = i === left ? size : i === left + 1 ? both - size : sizes[i];
      p.share = px / 1000;
    });
    return `resize ${left + 1} to ${size}`;
  }
  if (!tabs.length) return 'nothing to move';
  const { id } = tabs[random(tabs.length)];
  const other = random(panes.length);
  if (roll < 8) {
    const target = other === at ? 'its own pane' : `pane ${other + 1}`;
    const edge = PANE_EDGES[random(4)];
    // Given up, or let go where it can't be: the same state, to the object
    const before = store.state;
    const next = store.atEdge(id, layout.panes[other].id, edge);
    expect(store.state).toBe(before);
    if (random(4) === 0) return `giveup ${id} at the ${edge} of ${target}`;
    store.dropAtEdge(id, layout.panes[other].id, edge);
    const done = model.dropAtEdge(pane, panes[other], id, edge);
    if (!done) expect(store.state).toBe(before);
    else expect(store.state.layout).toEqual(next?.layout);
    return `${done ? 'drop' : 'nodrop'} ${id} of pane ${at + 1} at the ${edge} of ${target}`;
  }
  if (roll < 11) {
    const place = random(tabs.length + 2);
    store.place(id, layout.panes[other].id, place);
    model.put('window', pane, panes[other], id, place);
    return `put ${id} of pane ${at + 1} in ${other + 1} at ${place}`;
  }
  if (roll < 14) {
    const stacked = random(2) === 1;
    store.split(id, stacked);
    model.split(pane, id, stacked);
    return `split ${id} of pane ${at + 1} ${stacked ? 'down' : 'right'}`;
  }
  const step = random(2) ? 1 : -1;
  store.move(id, step);
  model.move(pane, id, step);
  return `move ${id} of pane ${at + 1} by ${step}`;
}

/** 90 seeded sequences of 120 events; takes some seconds */
export async function holdsOverRandomEvents(tool: LockedTool): Promise<void> {
  jest.useFakeTimers();
  const open = jest.spyOn(window, 'open').mockImplementation(fakeWindow);
  try {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 90; seed++) await run(tool, seed, 120, seen);
    // A selection was tried with the window open and closed, and each way of locking the panel and
    // the window's panes: none, some or all of them
    expect([...seen].filter(s => s.startsWith('select, '))).toHaveLength(12);
    // And each thing done to the panes with one to four of them
    const done = ['select', 'split', 'move', 'closepane', 'use', 'close', 'another', 'the'];
    for (const event of [...done, 'order', 'put', 'drop', 'giveup'])
      expect([...seen].filter(s => s.startsWith(`${event} with `)).sort()).toEqual(
        [1, 2, 3, 4].map(n => `${event} with ${n}`)
      );
    // One pane takes a drop at any edge
    expect([...seen].filter(s => s.startsWith('nodrop with ')).sort()).toEqual(
      [2, 3, 4].map(n => `nodrop with ${n}`)
    );
  } finally {
    tool.sidebarWindow.close();
    stop();
    stop = () => undefined;
    open.mockRestore();
    jest.useRealTimers();
  }
}
