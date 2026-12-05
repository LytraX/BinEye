/**
 * The sidebar's tabs against a small model: random sequences of what a user does (select one
 * monitor, none, several, a node that isn't a monitor or Save to file; pin, unpin, close; delete a
 * monitor and undo it; unwire and rewire; switch sheets; open another document; Save As; reopen),
 * the store's state compared with the model's after every event, with the invariants the sidebar
 * keeps:
 * - at most one temporary tab, and it's the last;
 * - the pinned tabs in pin order, none twice;
 * - no tab for a monitor that isn't there, or for Save to file;
 * - an active tab that's one of the tabs, or no tabs at all;
 * - the device's stored pins of the sheet shown equal its pinned tabs (a document with a file).
 */
import { SidebarTabs, type PinsBackend, type ShownSheet } from './sidebar-store';
import { tabOrder } from './tab-model';

/** A small seeded generator, so a failing sequence can be run again */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MONITORS = ['m1', 'm2', 'm3', 'm4', 'm5'];
const SAVE = 'save-1';
const OTHER = 'op-1';
const SHEETS = ['s1', 's2'];

/** The device's map: scope → sheet → pins, written and read as a host would */
class Device implements PinsBackend {
  stored = new Map<string, Map<string, string[]>>();
  scopeNow: () => string | null = () => null;
  scope(): string | null {
    return this.scopeNow();
  }
  read(scope: string, sheet: string): Promise<readonly string[] | null> {
    return Promise.resolve(this.stored.get(scope)?.get(sheet) ?? null);
  }
  write(scope: string, sheet: string, pins: readonly string[]): Promise<void> {
    let m = this.stored.get(scope);
    if (!m) this.stored.set(scope, (m = new Map()));
    if (pins.length) m.set(sheet, [...pins]);
    else m.delete(sheet);
    return Promise.resolve();
  }
  pins(scope: string, sheet: string): string[] {
    return this.stored.get(scope)?.get(sheet) ?? [];
  }
  /** Save As: the new file's entries a copy of the old one's */
  copy(from: string, to: string): void {
    const m = this.stored.get(from);
    this.stored.set(
      to,
      new Map([...(m ?? new Map<string, string[]>())].map(([k, v]) => [k, [...v]]))
    );
  }
}

/** The model of one sheet's tabs: the strip's tabs in order, each pinned or temporary */
interface ModelTabs {
  tabs: { id: string; temporary: boolean }[];
  active: string | null;
}

function modelClose(m: ModelTabs, id: string): ModelTabs {
  const at = m.tabs.findIndex(t => t.id === id);
  if (at < 0) return m;
  const tabs = m.tabs.filter(t => t.id !== id);
  const active = m.active !== id ? m.active : (tabs[at]?.id ?? tabs[at - 1]?.id ?? null);
  return { tabs, active };
}

function modelPrune(m: ModelTabs, live: (id: string) => boolean): ModelTabs {
  let next = m;
  for (const t of m.tabs) if (!live(t.id)) next = modelClose(next, t.id);
  return next;
}

/** A document: its file (null: Untitled) and its sheets' nodes */
interface Doc {
  name: string;
  file: string | null;
  nodes: Map<string, Set<string>>;
  wired: Map<string, Set<string>>;
}

function newDoc(name: string, file: string | null): Doc {
  const nodes = new Map<string, Set<string>>();
  const wired = new Map<string, Set<string>>();
  for (const s of SHEETS) {
    nodes.set(s, new Set([...MONITORS, SAVE, OTHER]));
    wired.set(s, new Set(MONITORS));
  }
  return { name, file, nodes, wired };
}

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing');
  return value;
}

const nodesOf = (doc: Doc, sheet: string) => must(doc.nodes.get(sheet));
const wiredOf = (doc: Doc, sheet: string) => must(doc.wired.get(sheet));

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

async function runSequence(seed: number, events: number): Promise<number> {
  const rnd = generator(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const device = new Device();
  let files = 0;
  let doc = newDoc('d0', rnd() < 0.5 ? `file-${files++}` : null);
  let sheet = SHEETS[0];
  device.scopeNow = () => (doc.file ? `scope:${doc.file}` : null);
  let tabs = new SidebarTabs(device);
  /** The model's session: each document sheet's tabs */
  let session = new Map<string, ModelTabs>();
  const undo: { sheet: string; id: string }[] = [];

  const isSidebarMonitor = (id: string) => MONITORS.includes(id);
  const live = () => {
    const there = nodesOf(doc, sheet);
    return (id: string) => there.has(id) && isSidebarMonitor(id);
  };
  const shown = (): ShownSheet => ({ doc: doc.name, sheet, level: '' });
  const key = () => `${doc.name}\n${sheet}`;
  const scope = () => device.scope();

  /** The model shows a sheet: its session tabs, else its stored pins, the first active */
  const modelShow = (): void => {
    const kept = session.get(key());
    if (kept) {
      session.set(key(), modelPrune(kept, live()));
      return;
    }
    const s = scope();
    const stored = s ? device.pins(s, sheet) : [];
    const pins = [...new Set(stored)].filter(live());
    session.set(key(), {
      tabs: pins.map(id => ({ id, temporary: false })),
      active: pins[0] ?? null,
    });
  };
  const model = () => must(session.get(key()));
  const setModel = (m: ModelTabs) => session.set(key(), m);

  /**
   * As the app does: the sheet's id comes first, with the monitors still the sheet left's, then
   * the sheet's own nodes; the document's identity settled after the load
   */
  const show = async (before: (id: string) => boolean = live()) => {
    tabs.show(shown(), before);
    await settle();
    tabs.show(shown(), live());
    tabs.identityLoaded();
    modelShow();
    await settle();
  };
  await show();

  const check = (event: string, n: number) => {
    const where = `seed ${seed}, event ${n} (${event})`;
    const state = tabs.state.tabs;
    const order = tabOrder(state);
    const m = model();
    expect({ where, order, active: state.active, temporary: state.temporary }).toEqual({
      where,
      order: m.tabs.map(t => t.id),
      active: m.active,
      temporary: m.tabs.find(t => t.temporary)?.id ?? null,
    });
    // At most one temporary tab, the last
    const temps = m.tabs.filter(t => t.temporary);
    expect(temps.length).toBeLessThanOrEqual(1);
    if (temps.length) expect(m.tabs[m.tabs.length - 1].temporary).toBe(true);
    expect(state.temporary === null || !state.pinned.includes(state.temporary)).toBe(true);
    // No tab twice, none for a monitor that isn't there or for Save to file
    expect(new Set(order).size).toBe(order.length);
    for (const id of order)
      expect({ where, id, live: live()(id) }).toEqual({ where, id, live: true });
    // The active tab is a tab, or there are none
    if (order.length) expect(order).toContain(state.active);
    else expect(state.active).toBeNull();
    // The stored pins are the pinned tabs
    const s = scope();
    if (s)
      expect({ where, stored: device.pins(s, sheet) }).toEqual({ where, stored: state.pinned });
  };

  for (let n = 0; n < events; n++) {
    const left = live();
    const roll = rnd();
    let event: string;
    if (roll < 0.25) {
      // A selection of exactly one node: a monitor opens its tab; Save to file and an op don't
      const id = pick([...MONITORS, ...MONITORS, SAVE, OTHER]);
      event = `select ${id}`;
      if (nodesOf(doc, sheet).has(id) && isSidebarMonitor(id)) {
        tabs.choose(id);
        const m = model();
        if (m.tabs.some(t => t.id === id)) setModel({ ...m, active: id });
        else
          setModel({
            tabs: [...m.tabs.filter(t => !t.temporary), { id, temporary: true }],
            active: id,
          });
      }
    } else if (roll < 0.3) {
      // None, or several: the tabs stay as they are
      event = pick(['select none', 'select several']);
    } else if (roll < 0.4) {
      // Mostly the temporary tab (a double-click, the strip's pin button), else any tab
      const m = model();
      const temporary = m.tabs.find(t => t.temporary)?.id;
      const id =
        temporary && rnd() < 0.8 ? temporary : m.tabs.length ? pick(m.tabs).id : pick(MONITORS);
      event = `pin ${id}`;
      tabs.pin(id);
      setModel({
        ...m,
        tabs: m.tabs.map(t => (t.id === id ? { ...t, temporary: false } : t)),
      });
    } else if (roll < 0.47) {
      const m = model();
      const id = m.tabs.length ? pick(m.tabs).id : pick(MONITORS);
      event = `unpin ${id}`;
      tabs.unpin(id);
      if (m.tabs.some(t => t.id === id && !t.temporary)) {
        const rest = m.tabs.filter(t => !t.temporary && t.id !== id);
        setModel({ tabs: [...rest, { id, temporary: true }], active: id });
      }
    } else if (roll < 0.57) {
      const m = model();
      const id = m.tabs.length ? pick(m.tabs).id : pick(MONITORS);
      event = `close ${id}`;
      tabs.close(id);
      setModel(modelClose(m, id));
    } else if (roll < 0.65) {
      const there = nodesOf(doc, sheet);
      const id = pick([...there]);
      event = `delete ${id}`;
      there.delete(id);
      undo.push({ sheet, id });
      tabs.setLive(live());
      setModel(modelPrune(model(), live()));
    } else if (roll < 0.7) {
      // An undo brings the node back; its tab stays closed
      const last = undo.length && undo[undo.length - 1].sheet === sheet ? undo.pop() : undefined;
      event = `undo ${last?.id ?? '(nothing)'}`;
      if (last) nodesOf(doc, sheet).add(last.id);
      tabs.setLive(live());
    } else if (roll < 0.76) {
      // A wire taken off or put back: the monitor stays, its tab too
      const id = pick(MONITORS);
      const wired = wiredOf(doc, sheet);
      event = wired.has(id) ? `unwire ${id}` : `rewire ${id}`;
      if (wired.has(id)) wired.delete(id);
      else wired.add(id);
      tabs.setLive(live());
    } else if (roll < 0.84) {
      sheet = must(SHEETS.find(s => s !== sheet));
      undo.length = 0;
      event = `switch to ${sheet}`;
    } else if (roll < 0.89) {
      // Another document opened: a new one, or one of the files on the device
      const file = rnd() < 0.5 && files > 0 ? `file-${Math.floor(rnd() * files)}` : null;
      doc = newDoc(`d${n + 1}`, file);
      sheet = SHEETS[0];
      undo.length = 0;
      event = `open ${file ?? 'Untitled'}`;
    } else if (roll < 0.95) {
      // Save As (a first save for an Untitled document): a new file, the old one's pins copied
      const to = `file-${files++}`;
      event = `save as ${to}`;
      const from = scope();
      if (from) device.copy(from, `scope:${to}`);
      doc.file = to;
      tabs.identityChanged();
      await settle();
      // Every sheet of the document this session has its pins in the new file
      for (const [k, m] of session) {
        const [d, s] = k.split('\n');
        if (d !== doc.name) continue;
        const pins = m.tabs.filter(t => !t.temporary).map(t => t.id);
        const stored = device.pins(`scope:${to}`, s);
        expect({ seed, n, s, stored }).toEqual({ seed, n, s, stored: pins });
      }
      check(event, n);
      continue;
    } else {
      // The app reopened on the same file: nothing of the session is left
      event = `reopen ${doc.file ?? 'Untitled'}`;
      if (!doc.file) doc = newDoc(`d${n + 1}`, null);
      tabs = new SidebarTabs(device);
      session = new Map();
      undo.length = 0;
      sheet = SHEETS[0];
    }
    if (event.startsWith('switch') || event.startsWith('open') || event.startsWith('reopen'))
      await show(left);
    await settle();
    check(event, n);
  }
  return events;
}

describe('the monitor sidebar tabs against a model', () => {
  it('keeps the invariants over random sequences of a user’s events', async () => {
    let total = 0;
    for (let seed = 1; seed <= 120; seed++) total += await runSequence(seed, 150);
    expect(total).toBe(18000);
  });
});
