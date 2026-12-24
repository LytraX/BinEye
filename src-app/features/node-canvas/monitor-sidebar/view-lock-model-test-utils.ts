/**
 * The lock on the view shown, the panel and the sidebar's window together, against a small model
 * of its rules (node-canvas/README.md, "The monitor sidebar"), for each tool that has the sidebar:
 * random selections, tab clicks, pins, unpins, closes, locks, *Show in sidebar*, *Show in the
 * window*, sheet switches, deletes with undo, the window opened and closed, and the app started
 * again over the same device. After each event both places' tabs and lock are the model's, and so is
 * what the device holds of them.
 */
import type { PinsBackend, SidebarTabs } from './sidebar-store';
import type { SidebarWindow } from './sidebar-window';
import { tabOrder } from './tab-model';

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
}

/** One place's tabs on one sheet, in the strip's order */
interface View {
  tabs: { id: string; pinned: boolean }[];
  shown: string | null;
  locked: boolean;
}

class Model {
  /** By place and sheet; none until the sheet is shown */
  views = new Map<string, View>();
  open = false;
  panelOpen = false;
  constructor(
    public sheet: string,
    private there: () => string[]
  ) {}

  view(place: Place): View {
    const key = `${place} ${this.sheet}`;
    let view = this.views.get(key);
    if (!view) this.views.set(key, (view = { tabs: [], shown: null, locked: false }));
    return view;
  }
  /** A tab shown: a new one takes the temporary one's place; a lock holds it, pinned */
  show(place: Place, id: string) {
    const v = this.view(place);
    if (v.shown === id) return;
    if (!v.tabs.some(t => t.id === id))
      v.tabs = [...v.tabs.filter(t => t.pinned), { id, pinned: false }];
    v.shown = id;
    if (v.locked) this.pin(place, id);
  }
  pin(place: Place, id: string) {
    for (const t of this.view(place).tabs) if (t.id === id) t.pinned = true;
  }
  unpin(place: Place, id: string) {
    const v = this.view(place);
    if (!v.tabs.some(t => t.id === id && t.pinned)) return;
    const held = v.locked && v.shown !== id;
    if (held && v.shown !== null) this.pin(place, v.shown);
    v.tabs = [...v.tabs.filter(t => t.pinned && t.id !== id), { id, pinned: false }];
    if (!held) v.shown = id;
  }
  close(place: Place, id: string) {
    const v = this.view(place);
    const at = v.tabs.findIndex(t => t.id === id);
    if (at < 0) return;
    v.tabs.splice(at, 1);
    if (v.shown !== id) return;
    v.shown = (v.tabs[at] ?? v.tabs[at - 1])?.id ?? null;
    if (v.shown === null) v.locked = false;
    else if (v.locked) this.pin(place, v.shown);
  }
  toggleLock(place: Place) {
    const v = this.view(place);
    if (v.shown === null) return;
    v.locked = !v.locked;
    if (v.locked) this.pin(place, v.shown);
  }
  /** The places a selection goes to: each that's there and not locked */
  targets(): Place[] {
    return PLACES.filter(p => (p === 'panel' || this.open) && !this.view(p).locked);
  }
  prune() {
    const there = this.there();
    for (const place of PLACES)
      for (const { id } of [...this.view(place).tabs])
        if (!there.includes(id)) this.close(place, id);
  }
  stored(place: Place): string[] {
    const v = this.view(place);
    return v.tabs
      .filter(t => t.pinned)
      .map(t => (v.locked && v.shown === t.id ? `${t.id}..lock` : t.id));
  }
  /** Only what's stored is left: the pins, and the lock on a pinned tab */
  restart() {
    this.open = false;
    for (const v of this.views.values()) {
      v.tabs = v.tabs.filter(t => t.pinned);
      v.locked &&= v.tabs.some(t => t.id === v.shown);
      if (!v.locked) v.shown = v.tabs[0]?.id ?? null;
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
  const model = new Model(tool.sheets[0], tool.monitors);
  let deletes = 0;
  const select = (id: string, add = false) => {
    const selected = tool.select(id, add);
    if (selected.length === 1 && tool.monitors().includes(selected[0]))
      for (const to of model.targets()) model.show(to, selected[0]);
  };

  for (let n = 0; n < events; n++) {
    const place = pick(PLACES);
    const store = tool.tabs[place];
    const tabs = model.view(place).tabs;
    const tab = tabs.length ? pick(tabs).id : all[0];
    const there = tool.monitors();
    const roll = random(100);
    let event: string;
    if (roll < 30) {
      const id = pick(tool.nodes());
      event = `select ${id}`;
      select(id);
    } else if (roll < 33) {
      event = 'select none, then add to the selection';
      tool.clearSelection();
      select(pick(tool.nodes()), true);
      select(pick(tool.nodes()), true);
    } else if (roll < 41) {
      event = `click ${place} ${tab}`;
      if (tabs.length) {
        store.activate(tab);
        model.show(place, tab);
      }
    } else if (roll < 49) {
      event = `pin ${place} ${tab}`;
      store.pin(tab);
      model.pin(place, tab);
    } else if (roll < 54) {
      event = `unpin ${place} ${tab}`;
      store.unpin(tab);
      model.unpin(place, tab);
    } else if (roll < 62) {
      event = `close ${place} ${tab}`;
      store.close(tab);
      model.close(place, tab);
    } else if (roll < 74) {
      event = `lock or unlock ${place}`;
      store.setLocked(!store.state.tabs.locked);
      model.toggleLock(place);
    } else if (roll < 78 && there.length && tool.showInSidebar) {
      const id = pick(there);
      event = `Show in sidebar ${id}`;
      tool.showInSidebar.show(id);
      const free = model.targets();
      const to: Place[] = free.length ? free : [model.open ? 'window' : 'panel'];
      for (const p of to) model.show(p, id);
      if (!to.includes('window')) model.panelOpen = true;
    } else if (roll < 85) {
      // By the toolbar's button, or a monitor's menu: opened on it, or shown in the open window
      const id = there.length && random(2) ? pick(there) : undefined;
      event = `window ${id ?? ''}`;
      tool.sidebarWindow.open(id);
      const { shown } = model.view('panel');
      if (id) model.show('window', id);
      else if (!model.open && shown && !model.view('window').shown) model.show('window', shown);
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
    } else {
      event = 'the app started again';
      restart(tool);
      model.restart();
    }
    await settle();
    // Which sheet is shown and its monitors are the sheet's to say: an undo goes where it was made
    model.sheet = tool.sheet();
    model.prune();

    const where = `seed ${seed}, event ${n}: ${event}`;
    const is = { where, open: tool.showInSidebar?.panelOpen(), places: [] as unknown[] };
    const wanted: typeof is = { where, open: tool.showInSidebar && model.panelOpen, places: [] };
    for (const p of PLACES) {
      const s = tool.tabs[p].state.tabs;
      const v = model.view(p);
      const tabs = tabOrder(s).map(id => ({ id, pinned: s.pinned.includes(id) }));
      is.places.push([tabs, s.active, s.locked, await stored(tool.pins[p], model.sheet)]);
      wanted.places.push([v.tabs, v.shown, v.locked, model.stored(p)]);
    }
    expect(is).toEqual(wanted);
    const locks = PLACES.map(p => (model.view(p).locked ? `${p} locked` : `${p} free`));
    seen.add([event.split(' ')[0], model.open ? 'open' : 'closed', ...locks].join(', '));
  }
}

/** 60 seeded sequences of 120 events; takes some seconds */
export async function holdsOverRandomEvents(tool: LockedTool): Promise<void> {
  jest.useFakeTimers();
  const open = jest.spyOn(window, 'open').mockImplementation(fakeWindow);
  try {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) await run(tool, seed, 120, seen);
    // A selection was tried with the window open and closed, and each way of locking the two
    expect([...seen].filter(s => s.startsWith('select, '))).toHaveLength(8);
  } finally {
    tool.sidebarWindow.close();
    stop();
    stop = () => undefined;
    open.mockRestore();
    jest.useRealTimers();
  }
}
