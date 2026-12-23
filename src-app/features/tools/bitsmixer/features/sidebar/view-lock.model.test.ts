/**
 * The lock on the view shown, the panel and the sidebar's window together, against a small model
 * of its rules (UI.md, "The monitor sidebar"): random selections, tab clicks, pins, unpins,
 * closes, locks, *Show in sidebar*, *Show in the window*, sheet switches, deletes with undo, the
 * window opened and closed, and the app started again over the same device. After each event both
 * places' tabs and lock are the model's, and so is what the device holds of them.
 */
import '@i18n';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { type DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { ReportTabs as SidebarTabs } from './report-tabs';
import {
  isSidebarMonitor,
  showInSidebar,
  sidebarTabs,
  startSidebarSync,
  windowTabs,
} from './sidebar';
import { closeSidebarWindow, openSidebarWindow } from './sidebar-window';
import { hostPins, windowPins } from './pins-host';
import { tabOrder } from '@features/node-canvas/monitor-sidebar/tab-model';

jest.mock('@/bitsmixer/features/document/document', () => ({ documents: { docId: 'doc-1' } }));
/** The device: the panel's pins and the window's, each under a key of its own */
jest.mock('./pins-host', () => {
  const device = new Map<string, readonly string[]>();
  const backend = (prefix: string) => ({
    scope: () => 'file',
    read: (_file: string, sheet: string) => Promise.resolve(device.get(prefix + sheet) ?? null),
    write: (_file: string, sheet: string, pins: readonly string[]) => {
      device.set(prefix + sheet, [...pins]);
      return Promise.resolve();
    },
  });
  return { device, hostPins: backend('panel '), windowPins: backend('window ') };
});
const { device } = jest.requireMock<{ device: Map<string, readonly string[]> }>('./pins-host');

type Place = 'panel' | 'window';
const PLACES: Place[] = ['panel', 'window'];
const STORES = { panel: sidebarTabs, window: windowTabs };
const SHEETS = ['sheet-1', 'sheet-2'];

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

/** Two sheets of five monitors, a Save to file and an operation each: their ids are the same */
function loadSheets(): string[] {
  const viewport = { x: 0, y: 0, zoom: 1 };
  const empty = (id: string): DocSheet => ({
    ...{ id, displayName: id, nodes: [], edges: [], viewport, hideSpeedNotes: false },
  });
  useSheetsStore.getState().loadAll([empty(SHEETS[0])], SHEETS[0]);
  const sheet = useSheetStore.getState();
  const at = { x: 0, y: 0 };
  for (const kind of ['report', 'hex', 'text', 'tree', 'check', 'save'] as const)
    sheet.addNode({ kind: `monitor.${kind}` }, at);
  sheet.addNode({ kind: 'input' }, at);
  const { nodes, edges } = useSheetStore.getState();
  useSheetsStore.getState().loadAll(
    SHEETS.map(id => ({ ...empty(id), nodes, edges })),
    SHEETS[0]
  );
  resetHistory();
  return nodes.map(n => n.id);
}

let stop: () => void = () => undefined;
const restart = () => {
  closeSidebarWindow();
  stop();
  Object.assign(sidebarTabs, new SidebarTabs(hostPins));
  Object.assign(windowTabs, new SidebarTabs(windowPins));
  stop = startSidebarSync();
};

beforeEach(() => {
  jest.useFakeTimers();
  device.clear();
  useChainsStore.getState().reset();
  useSourceStore.getState().reset();
  useDocStore.getState().set({ path: 'a', hasFile: true, busy: null });
  jest.spyOn(window, 'open').mockImplementation(fakeWindow);
});
afterEach(() => {
  closeSidebarWindow();
  stop();
  stop = () => undefined;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function run(seed: number, events: number, seen: Set<string>): Promise<void> {
  let state = seed * 7919;
  const random = (n: number) => {
    state = (Math.imul(state, 48271) >>> 0) % 2147483647;
    return state % n;
  };
  const pick = <T>(xs: readonly T[]): T => xs[random(xs.length)];
  device.clear();
  const all = loadSheets();
  useBmSettings.getState().setSidebarSetting('open', false);
  restart();
  await settle();
  const nodes = () => useSheetStore.getState().nodes;
  const monitors = () =>
    nodes()
      .filter(isSidebarMonitor)
      .map(n => n.id);
  const model = new Model(SHEETS[0], monitors);
  let deletes = 0;
  const select = (id: string, add = false) => {
    useSheetStore.getState().select(id, add);
    const { selected } = useSheetStore.getState();
    if (selected.length === 1 && monitors().includes(selected[0]))
      for (const to of model.targets()) model.show(to, selected[0]);
  };

  for (let n = 0; n < events; n++) {
    const place = pick(PLACES);
    const store = STORES[place];
    const tabs = model.view(place).tabs;
    const tab = tabs.length ? pick(tabs).id : all[0];
    const there = monitors();
    const roll = random(100);
    let event: string;
    if (roll < 30) {
      const id = pick(nodes()).id;
      event = `select ${id}`;
      select(id);
    } else if (roll < 33) {
      event = 'select none, then add to the selection';
      useSheetStore.getState().clearSelection();
      select(pick(nodes()).id, true);
      select(pick(nodes()).id, true);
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
    } else if (roll < 78 && there.length) {
      const id = pick(there);
      event = `Show in sidebar ${id}`;
      showInSidebar(id);
      const free = model.targets();
      const to: Place[] = free.length ? free : [model.open ? 'window' : 'panel'];
      for (const p of to) model.show(p, id);
      if (!to.includes('window')) model.panelOpen = true;
    } else if (roll < 85) {
      // By the toolbar's button, or a monitor's menu: opened on it, or shown in the open window
      const id = there.length && random(2) ? pick(there) : undefined;
      event = `window ${id ?? ''}`;
      openSidebarWindow(id);
      const { shown } = model.view('panel');
      if (id) model.show('window', id);
      else if (!model.open && shown && !model.view('window').shown) model.show('window', shown);
      model.open = true;
    } else if (roll < 89) {
      event = 'window closed';
      closeSidebarWindow();
      model.open = false;
    } else if (roll < 92 && there.length) {
      const id = pick(there);
      event = `delete ${id}`;
      useSheetStore.getState().removeNode(id);
      flushHistory();
      deletes++;
    } else if (roll < 95 && deletes) {
      event = 'undo a delete';
      deletes--;
      applyHistory('undo');
    } else if (roll < 98) {
      event = 'another sheet';
      useSheetsStore.getState().select(SHEETS.find(s => s !== model.sheet) as string);
    } else {
      event = 'the app started again';
      restart();
      model.restart();
    }
    await settle();
    // Which sheet is shown and its monitors are the sheet's to say: an undo goes where it was made
    model.sheet = useSheetsStore.getState().activeId;
    model.prune();

    const where = `seed ${seed}, event ${n}: ${event}`;
    const is = { where, open: useBmSettings.getState().sidebar.open, places: [] as unknown[] };
    const wanted: typeof is = { where, open: model.panelOpen, places: [] };
    for (const p of PLACES) {
      const s = STORES[p].state.tabs;
      const v = model.view(p);
      const tabs = tabOrder(s).map(id => ({ id, pinned: s.pinned.includes(id) }));
      is.places.push([tabs, s.active, s.locked, device.get(`${p} ${model.sheet}`) ?? []]);
      wanted.places.push([v.tabs, v.shown, v.locked, model.stored(p)]);
    }
    expect(is).toEqual(wanted);
    const locks = PLACES.map(p => (model.view(p).locked ? `${p} locked` : `${p} free`));
    seen.add([event.split(' ')[0], model.open ? 'open' : 'closed', ...locks].join(', '));
  }
}

it('holds over random events', async () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 60; seed++) await run(seed, 120, seen);
  // A selection was tried with the window open and closed, and each way of locking the two
  expect([...seen].filter(s => s.startsWith('select, '))).toHaveLength(8);
}, 60_000);
