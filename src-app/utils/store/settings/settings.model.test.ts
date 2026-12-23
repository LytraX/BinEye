/**
 * The settings kept in step (docs/en/architecture/SETTINGS.md, "Kept in step"): seeded random
 * sequences of changes on several sides, checked against a plain model of what each side should
 * read.
 *
 * - **The web:** tabs sharing one `localStorage`, each with the real Words and BitsMixer stores;
 *   another tab's write arrives as a queued `storage` event. Changes in a tab, reloads, values
 *   written from outside (unreadable, 4.2.x shapes, out of range).
 * - **VS Code:** webviews with the real stores on the real page host, the real extension sync,
 *   and fakes of the configuration (`get`/`inspect`/`update`, its change event), `globalState`
 *   and `postMessage` (a queue per direction and webview). Changes in a page, user edits of
 *   `settings.json` (valid, of the wrong type, out of range, removed), reloads, and the migration
 *   of a seeded webview `localStorage`.
 *
 * - **The desktop:** windows sharing one storage file, each with the real desktop storage and
 *   host, and only the stores of the tools it has opened; a window's write is the whole file.
 *   Changes are made in the window with the focus; focusing a window, opening a tool in it,
 *   reloading it. After each step, the file and the focused window's stores read the last change
 *   of each leaf, whichever window made it and whatever the others hold.
 * - **The web, at the same moment:** tabs in processes of their own, each reading a copy of the storage
 *   that is behind the others' writes; they change different leaves of one key together.
 * - **The desktop, at the same moment:** several windows change different leaves of one key together,
 *   their writes slow and refused when another's came first. Each change is in the file, an entry
 *   added or removed by its id too.
 *
 * Two modes each (the web and VS Code): **sequential** (everything delivered after each step: every side reads the last
 * change of each leaf) and **interleaved** (deliveries at random between the steps: once all is
 * delivered, every side reads what is stored, and nothing more is written).
 *
 * The plain model knows each leaf's type, default and limits, and reads a stored value leaf by
 * leaf; it shares no code with the readers it checks.
 */
import {
  VSCODE_SETTINGS,
  type SettingsChangedMessage,
  type VsCodeSettingName,
} from '@shared/settings/vscode-settings';
import { createWordsSettingsStore } from '@/words/stores/words-settings';
import { createBmSettingsStore } from '@/bitsmixer/stores/bm-settings';
import {
  APP_STATE_KEY,
  MIGRATED_KEY,
  SettingsSync,
} from '../../../../src-vscode/src/settings/settings-sync';
import type { KeyValueStorage } from '../host-storage';
import { createDesktopStorage } from '../desktop-storage';
import { createSettingsStore } from './settings-store';
import { desktopSettingsHost } from './desktop-host';
import type { SettingsDefinition } from './schema';
import { storageSettingsHost, type SettingsHost } from './host';
import { vscodeSettingsHost } from './vscode-host';
import { webSettingsHost } from './web-host';

// ---- the plain model ---------------------------------------------------------------------------

const MIB = 1024 * 1024;
type Kind = 'boolean' | 'number' | 'strings';

interface LeafSpec {
  path: string[];
  kind: Kind;
  default: unknown;
  /** A number clamped to these and rounded */
  clamp?: [number, number];
  /** A number that must be one of these, else the default */
  oneOf?: number[];
  /** The VS Code setting that keeps it, and the bytes-per-unit of its value there */
  config?: VsCodeSettingName;
  unit?: number;
}

interface KeySpec {
  key: string;
  /** The objects on the leaves' paths: present and not an object, the value is unreadable */
  objects: string[][];
  leaves: LeafSpec[];
}

/** An operations sidebar's settings, at `path` */
const sidebarLeaves = (path: string[]): LeafSpec[] => [
  { path: [...path, 'width'], kind: 'number', default: 232, clamp: [200, 420] },
  { path: [...path, 'open'], kind: 'boolean', default: true },
  { path: [...path, 'folded'], kind: 'strings', default: [] },
  { path: [...path, 'pinned'], kind: 'strings', default: [] },
];

/** A monitor sidebar's settings, at `path` */
const monitorsLeaves = (path: string[]): LeafSpec[] => [
  { path: [...path, 'width'], kind: 'number', default: 480, clamp: [280, 1200] },
  { path: [...path, 'open'], kind: 'boolean', default: false },
];

const WORDS: KeySpec = {
  key: 'tool-words-settings',
  objects: [
    ['sheets'],
    ['sheets', 'calculator'],
    ['sheets', 'calculator', 'picker'],
    ['sheets', 'calculator', 'sidebar'],
  ],
  leaves: [
    {
      path: ['sheets', 'calculator', 'dragLock'],
      kind: 'boolean',
      default: true,
      config: 'words.calculator.dragLock',
    },
    {
      path: ['sheets', 'calculator', 'exportPngScale'],
      kind: 'number',
      default: 2,
      oneOf: [1, 2, 3, 4],
      config: 'words.calculator.exportPngScale',
    },
    ...sidebarLeaves(['sheets', 'calculator', 'picker']),
    ...monitorsLeaves(['sheets', 'calculator', 'sidebar']),
  ],
};

const BM: KeySpec = {
  key: 'tool-bitsmixer-settings',
  objects: [['sheet'], ['picker'], ['sidebar']],
  leaves: [
    {
      path: ['embedAddedMaxBytes'],
      kind: 'number',
      default: 16 * MIB,
      clamp: [0, 256 * MIB],
      config: 'bitsmixer.embedAddedFilesUpTo',
      unit: MIB,
    },
    {
      path: ['sheet', 'dragLock'],
      kind: 'boolean',
      default: true,
      config: 'bitsmixer.sheet.dragLock',
    },
    {
      path: ['sheet', 'insertConverters'],
      kind: 'boolean',
      default: true,
      config: 'bitsmixer.sheet.converters',
    },
    {
      path: ['sheet', 'exportPngScale'],
      kind: 'number',
      default: 2,
      oneOf: [1, 2, 3, 4],
      config: 'bitsmixer.sheet.exportPngScale',
    },
    ...sidebarLeaves(['picker']),
    ...monitorsLeaves(['sidebar']),
  ],
};

const KEYS = [WORDS, BM];

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function at(v: unknown, path: readonly string[]): unknown {
  let x = v;
  for (const p of path) {
    if (!isObj(x)) return undefined;
    x = x[p];
  }
  return x;
}

/** A leaf's stored value read: its default when absent or of another type, else within limits */
function modelLeaf(spec: LeafSpec, v: unknown): unknown {
  if (spec.kind === 'boolean') return typeof v === 'boolean' ? v : spec.default;
  if (spec.kind === 'strings') {
    if (!Array.isArray(v)) return spec.default;
    return [...new Set(v.filter(s => typeof s === 'string'))];
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) return spec.default;
  if (spec.oneOf) return spec.oneOf.includes(v) ? v : spec.default;
  if (spec.clamp) return Math.min(spec.clamp[1], Math.max(spec.clamp[0], Math.round(v)));
  return v;
}

/** What a stored value should read as, leaf by leaf, as a list in the spec's order */
function modelRead(spec: KeySpec, stored: unknown): unknown[] {
  const unreadable =
    !isObj(stored) || spec.objects.some(p => at(stored, p) !== undefined && !isObj(at(stored, p)));
  return spec.leaves.map(l => (unreadable ? l.default : modelLeaf(l, at(stored, l.path))));
}

/** A store's value as the same list */
function leavesOf(spec: KeySpec, value: unknown): unknown[] {
  return spec.leaves.map(l => at(value, l.path));
}

/** A value of the leaf's type within its limits: every side must always read one */
function validLeaf(spec: LeafSpec, v: unknown): boolean {
  if (spec.kind === 'boolean') return typeof v === 'boolean';
  if (spec.kind === 'strings') return Array.isArray(v) && v.every(s => typeof s === 'string');
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  if (spec.oneOf) return spec.oneOf.includes(v);
  if (spec.clamp) return v >= spec.clamp[0] && v <= spec.clamp[1];
  return true;
}

// ---- random --------------------------------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;
const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

/** A value a user sets with the app's controls (the action clamps it) */
function appValue(r: Rand, spec: LeafSpec): unknown {
  if (spec.kind === 'boolean') return r() < 0.5;
  if (spec.kind === 'strings') return ['a', 'b', 'c'].filter(() => r() < 0.4);
  if (spec.oneOf) return pick(r, spec.oneOf);
  if (spec.unit) return pick(r, [0, 1, 4, 16, 64, 256]) * spec.unit;
  const [lo, hi] = spec.clamp ?? [0, 100];
  return Math.round(lo - 50 + r() * (hi - lo + 100));
}

/** 4.2.x values (as the 4.2 tests stored them), unreadable ones, and values out of range */
const RAW_WORDS = [
  '{"sheets":{"calculator":{"dragLock":false}}}',
  '{"sheets":{"calculator":{"dragLock":true,"exportPngScale":3}}}',
  '{"sheets":{"calculator":{}}}',
  '{"sheets":{"calculator":{"dragLock":true,"exportPngScale":5}}}',
  '{"sheets":5}',
  'not json',
  '[]',
];
const RAW_BM = [
  '{"sheet":{"dragLock":false}}',
  '{"sheet":{"insertConverters":false}}',
  '{"sheet":{"exportPngScale":4}}',
  '{"sheet":{"exportPngScale":5}}',
  '{"picker":{"width":300,"open":false,"folded":["encode","hash"]}}',
  '{"picker":{"width":50,"folded":["a",3,"a"]}}',
  '{"sidebar":{"width":9000,"open":true}}',
  '{"embedAddedMaxBytes":268435457}',
  '{"embedAddedMaxBytes":-1,"sheet":{"dragLock":"no"}}',
  '{"sheet":{"dragLock":false},"picker":[]}',
  '{"sidebar":3}',
  '42',
];
const rawFor = (spec: KeySpec) => (spec === WORDS ? RAW_WORDS : RAW_BM);

// ---- the sides' stores -----------------------------------------------------------------------

interface Side {
  name: string;
  alive: boolean;
  words: ReturnType<typeof createWordsSettingsStore>;
  bm: ReturnType<typeof createBmSettingsStore>;
}

function stores(host: SettingsHost) {
  return { words: createWordsSettingsStore(host), bm: createBmSettingsStore(host) };
}

function valueOf(side: Side, spec: KeySpec): unknown {
  return spec === WORDS ? side.words.getState() : side.bm.getState();
}

/** A user's change in a side, through its store's actions */
function change(side: Side, spec: KeySpec, leaf: LeafSpec, value: unknown): void {
  const [a, b, c, d] = leaf.path;
  if (spec === WORDS) {
    const s = side.words.getState();
    if (c === 'picker') s.setSidebarSetting(d as 'width', value as number);
    else if (c === 'sidebar') s.setMonitorsSetting(d as 'width', value as number);
    else s.setCalculatorSetting(c as 'dragLock', value as boolean);
    return;
  }
  const s = side.bm.getState();
  if (a === 'embedAddedMaxBytes') s.setEmbedAddedMaxBytes(value as number);
  else if (a === 'sheet') s.setSheetSetting(b as 'dragLock', value as boolean);
  else if (a === 'picker') s.setPickerSetting(b as 'width', value as number);
  else s.setSidebarSetting(b as 'width', value as number);
}

function checkValid(side: Side, where: string): void {
  for (const spec of KEYS) {
    const value = valueOf(side, spec);
    spec.leaves.forEach(l => {
      if (!validLeaf(l, at(value, l.path))) {
        throw new Error(
          `${where}: ${side.name} reads ${spec.key} ${l.path.join('.')} = ${JSON.stringify(at(value, l.path))}`
        );
      }
    });
  }
}

// ---- the web -------------------------------------------------------------------------------

class WebWorld {
  readonly data = new Map<string, string>();
  readonly sides: Side[] = [];
  private readonly listeners = new Map<Side, (keys: string[] | null) => void>();
  /** The `storage` events not delivered yet, per tab, in order */
  readonly events = new Map<Side, string[]>();
  writes = 0;
  private next = 0;

  storage(owner: () => Side | undefined): KeyValueStorage {
    return {
      getItem: k => this.data.get(k) ?? null,
      setItem: (k, v) => this.set(k, v, owner()),
      removeItem: k => void this.data.delete(k),
      keys: () => [...this.data.keys()],
    };
  }

  /** A write: every other live tab gets its `storage` event */
  set(key: string, value: string, from?: Side): void {
    if (this.data.get(key) === value) return;
    this.data.set(key, value);
    this.writes++;
    for (const s of this.sides) {
      if (s.alive && s !== from) this.events.get(s)?.push(key);
    }
  }

  open(): Side {
    const at: { side?: Side } = {};
    let changed: (keys: string[] | null) => void = () => undefined;
    const host = storageSettingsHost(
      this.storage(() => at.side),
      fn => (changed = keys => fn(keys))
    );
    const s: Side = { name: `tab${this.next++}`, alive: true, ...stores(host) };
    at.side = s;
    this.listeners.set(s, keys => changed(keys));
    this.events.set(s, []);
    this.sides.push(s);
    return s;
  }

  deliverOne(r: Rand): boolean {
    const waiting = this.sides.filter(s => s.alive && (this.events.get(s)?.length ?? 0) > 0);
    if (!waiting.length) return false;
    const s = pick(r, waiting);
    const key = this.events.get(s)?.shift() as string;
    this.listeners.get(s)?.([key]);
    return true;
  }

  /** Every timer run and every event delivered, until nothing is left */
  drain(r: Rand): void {
    for (let guard = 0; guard < 1000; guard++) {
      jest.advanceTimersByTime(1000);
      if (!this.deliverOne(r)) {
        jest.advanceTimersByTime(1000);
        if (![...this.events.values()].some(q => q.length)) return;
      }
    }
    throw new Error('the web never settled');
  }

  reload(side: Side): Side {
    // The page hidden first: its pending write is flushed
    side.words.flush();
    side.bm.flush();
    side.alive = false;
    // Its events are gone with it
    this.events.delete(side);
    const at = this.sides.indexOf(side);
    const fresh = this.open();
    this.sides.splice(this.sides.indexOf(fresh), 1);
    this.sides[at] = fresh;
    return fresh;
  }

  stored(spec: KeySpec): unknown {
    const raw = this.data.get(spec.key);
    if (raw === undefined) return {};
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
}

/** The last change made to each leaf (sequential mode): what every side reads afterwards */
type Expected = Map<string, unknown[]>;

function webRun(seed: number, sequential: boolean, steps = 60): string[] {
  const r = mulberry32(seed);
  const world = new WebWorld();
  const log: string[] = [];
  for (let i = 0; i < 3; i++) world.open();
  const expected: Expected = new Map(KEYS.map(k => [k.key, modelRead(k, {})]));

  for (let step = 0; step < steps; step++) {
    const live = world.sides.filter(s => s.alive);
    const roll = r();
    if (roll < 0.5) {
      const side = pick(r, live);
      const spec = pick(r, KEYS);
      const leaf = pick(r, spec.leaves);
      const value = appValue(r, leaf);
      log.push(`${side.name} sets ${spec.key} ${leaf.path.join('.')} ${JSON.stringify(value)}`);
      change(side, spec, leaf, value);
      // The model: the leaf's value as the action leaves it (clamped)
      const list = expected.get(spec.key) as unknown[];
      list[spec.leaves.indexOf(leaf)] = modelLeaf(leaf, value);
    } else if (roll < 0.65) {
      const spec = pick(r, KEYS);
      const raw = pick(r, rawFor(spec));
      log.push(`outside writes ${spec.key} ${raw}`);
      world.set(spec.key, raw);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = undefined;
      }
      expected.set(spec.key, modelRead(spec, parsed));
    } else if (roll < 0.75) {
      const side = pick(r, live);
      log.push(`${side.name} reloads`);
      world.reload(side);
    } else if (roll < 0.9) {
      const ms = Math.floor(r() * 150);
      log.push(`${ms} ms pass`);
      jest.advanceTimersByTime(ms);
    } else {
      log.push('a storage event is delivered');
      world.deliverOne(r);
    }
    for (const s of world.sides.filter(x => x.alive)) checkValid(s, log.join('\n'));
    if (sequential) {
      world.drain(r);
      checkSettled(
        world.sides.filter(x => x.alive),
        expected,
        log,
        s => world.stored(s)
      );
    }
  }
  world.drain(r);
  // Settled: what is stored is what every tab reads, and a fresh tab reads it too
  const stored: Expected = new Map(KEYS.map(k => [k.key, modelRead(k, world.stored(k))]));
  if (sequential) checkSame(stored, expected, log, 'stored');
  const fresh = world.open();
  checkSettled(
    world.sides.filter(x => x.alive),
    stored,
    [...log, `${fresh.name} opens`],
    s => world.stored(s)
  );
  // No loops: once settled, nothing more is written
  const writes = world.writes;
  world.drain(r);
  if (world.writes !== writes) throw new Error(`${log.join('\n')}\nwrites after settling`);
  // An unreadable value read by a tab is kept aside, unchanged
  for (const spec of KEYS) {
    const raw = world.data.get(spec.key);
    if (raw !== undefined && modelUnreadable(spec, raw)) {
      const kept = [...world.data.keys()].filter(k => k.startsWith(`${spec.key}.unreadable.`));
      if (!kept.some(k => world.data.get(k) === raw)) {
        throw new Error(`${log.join('\n')}\n${spec.key}: the unreadable value was not kept`);
      }
    }
  }
  return log;
}

function modelUnreadable(spec: KeySpec, raw: string): boolean {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return true;
  }
  return !isObj(v) || spec.objects.some(p => at(v, p) !== undefined && !isObj(at(v, p)));
}

function checkSame(actual: Expected, expected: Expected, log: string[], what: string): void {
  for (const spec of KEYS) {
    const a = JSON.stringify(actual.get(spec.key));
    const e = JSON.stringify(expected.get(spec.key));
    if (a !== e) {
      throw new Error(`${log.join('\n')}\n${what} ${spec.key}: ${a}, expected ${e}`);
    }
  }
}

function checkSettled(
  sides: Side[],
  expected: Expected,
  log: string[],
  stored: (spec: KeySpec) => unknown
): void {
  for (const side of sides) {
    checkValid(side, log.join('\n'));
    const reads: Expected = new Map(KEYS.map(k => [k.key, leavesOf(k, valueOf(side, k))]));
    checkSame(reads, expected, log, side.name);
  }
  void stored;
}

/**
 * Tabs in processes of their own, as Chrome keeps `localStorage`: each has a copy, its writes reach
 * the others in one order for all, and until a tab's own write of a key is in that order the others'
 * writes of it don't change its copy
 */
class BehindWorld {
  private readonly copies: Map<string, string>[] = [];
  private readonly inboxes: { key: string; value: string; from: number }[][] = [];
  private readonly own: Map<string, number>[] = [];
  private readonly heard: ((keys: string[]) => void)[] = [];

  open(): SettingsHost {
    const i = this.copies.length;
    const copy = new Map<string, string>();
    const own = new Map<string, number>();
    this.copies.push(copy);
    this.inboxes.push([]);
    this.own.push(own);
    const storage: KeyValueStorage = {
      getItem: k => copy.get(k) ?? null,
      setItem: (key, value) => {
        copy.set(key, value);
        own.set(key, (own.get(key) ?? 0) + 1);
        this.inboxes.forEach(inbox => inbox.push({ key, value, from: i }));
      },
      removeItem: () => undefined,
      keys: () => [...copy.keys()],
    };
    return webSettingsHost(
      storage,
      fn => void (this.heard[i] = fn),
      () => Date.now()
    );
  }

  /** The writes arrive, in an order of the tabs' own */
  drain(r: Rand): void {
    for (;;) {
      const waiting = this.inboxes.flatMap((inbox, i) => (inbox.length ? [i] : []));
      if (!waiting.length) return;
      const i = pick(r, waiting);
      const { key, value, from } = this.inboxes[i].shift() as (typeof this.inboxes)[0][0];
      const own = this.own[i].get(key) ?? 0;
      if (from === i) this.own[i].set(key, own - 1);
      else {
        if (!own) this.copies[i].set(key, value);
        this.heard[i]([key]);
      }
    }
  }

  stored(i: number, spec: KeySpec): unknown {
    return JSON.parse(this.copies[i].get(spec.key) ?? '{}');
  }
}

/** Two tabs change different leaves of one key together, once their writes before are everywhere */
function behindRun(seed: number, steps = 60): void {
  const r = mulberry32(seed);
  const world = new BehindWorld();
  const log: string[] = [];
  const sides = [0, 1].map(i => ({ name: `tab${i}`, alive: true, ...stores(world.open()) }));
  const expected: Expected = new Map(KEYS.map(k => [k.key, modelRead(k, {})]));
  for (let step = 0; step < steps; step++) {
    const spec = pick(r, KEYS);
    const used = new Set<LeafSpec>();
    for (const side of sides) {
      const leaf = pick(r, spec.leaves);
      if (used.has(leaf)) continue;
      used.add(leaf);
      const value = appValue(r, leaf);
      log.push(`${side.name} sets ${spec.key} ${leaf.path.join('.')} ${JSON.stringify(value)}`);
      change(side, spec, leaf, value);
      (expected.get(spec.key) as unknown[])[spec.leaves.indexOf(leaf)] = modelLeaf(leaf, value);
    }
    jest.advanceTimersByTime(100);
    world.drain(r);
    // A user takes longer than a copy is behind
    jest.advanceTimersByTime(1000);
    world.drain(r);
    checkSettled(sides, expected, log, () => ({}));
    sides.forEach((side, i) =>
      checkSame(
        new Map(KEYS.map(k => [k.key, modelRead(k, world.stored(i, k))])),
        expected,
        log,
        `${side.name}'s storage`
      )
    );
  }
}

// ---- the desktop -------------------------------------------------------------------------------

interface DesktopWindow {
  name: string;
  storage: ReturnType<typeof createDesktopStorage>;
  host: SettingsHost;
  /** The stores of the tools opened in it */
  words?: ReturnType<typeof createWordsSettingsStore>;
  bm?: ReturnType<typeof createBmSettingsStore>;
  /** The window got the focus: what its host does then */
  shown: () => void;
  flush: () => Promise<void>;
}

class DesktopWorld {
  /** The storage file; null: there is none (deleted, or unreadable and kept aside) */
  file: Record<string, string> | null = {};
  /** Its change stamp: moves at each write */
  private stamp = 1;
  /** How long the next write takes, in milliseconds */
  writeTime: () => number = () => 0;
  /** The file's reads that read it (not answered "unchanged") */
  reads = 0;
  readonly windows: DesktopWindow[] = [];
  focused: DesktopWindow | undefined;
  private next = 0;

  open(tools: readonly KeySpec[]): DesktopWindow {
    let shown: () => void = () => undefined;
    const storage = createDesktopStorage(
      { ...(this.file ?? {}) },
      async (json, since) => {
        const ms = this.writeTime();
        if (ms > 0) await new Promise(done => setTimeout(done, ms));
        if (since !== undefined && since !== String(this.stamp))
          return { success: false, error: 'file-changed' };
        // The host writes the whole file, as the window holds it
        this.file = JSON.parse(json) as Record<string, string>;
        return { success: true, data: String(++this.stamp) };
      },
      {
        stamp: String(this.stamp),
        read: since => {
          if (this.file === null) return { status: 'none' };
          if (since === String(this.stamp)) return { status: 'unchanged' };
          this.reads++;
          return { status: 'changed', storage: { ...this.file }, stamp: String(this.stamp) };
        },
      }
    );
    // Each focus is its own: the focus and visibility events of one are tested apart
    let clock = 0;
    const host = desktopSettingsHost(
      storage,
      reread => (shown = reread),
      () => (clock += 1000)
    );
    const w: DesktopWindow = {
      storage,
      name: `window${this.next++}`,
      host,
      shown: () => shown(),
      flush: () => storage.flush(),
    };
    for (const spec of tools) this.load(w, spec);
    this.windows.push(w);
    return w;
  }

  load(w: DesktopWindow, spec: KeySpec): void {
    if (spec === WORDS) w.words ??= createWordsSettingsStore(w.host);
    else w.bm ??= createBmSettingsStore(w.host);
  }

  focus(w: DesktopWindow): void {
    this.focused = w;
    w.shown();
  }

  async reload(w: DesktopWindow): Promise<DesktopWindow> {
    w.words?.flush();
    w.bm?.flush();
    await w.flush();
    const tools = KEYS.filter(k => (k === WORDS ? w.words : w.bm));
    const fresh = this.open(tools);
    this.windows.splice(this.windows.indexOf(fresh), 1);
    this.windows[this.windows.indexOf(w)] = fresh;
    if (this.focused === w) this.focused = fresh;
    return fresh;
  }

  remove(): void {
    this.file = null;
    this.stamp++;
  }

  stored(spec: KeySpec): unknown {
    const raw = this.file?.[spec.key];
    return raw === undefined ? {} : (JSON.parse(raw) as unknown);
  }
}

async function desktopRun(seed: number, steps = 60): Promise<string[]> {
  const r = mulberry32(seed);
  const world = new DesktopWorld();
  const log: string[] = [];
  // Each window has opened some of the tools: a store not loaded doesn't watch its key
  for (let i = 0; i < 3; i++) {
    const tools = KEYS.filter(() => r() < 0.5);
    const w = world.open(tools);
    log.push(`${w.name} opens with ${tools.map(k => k.key).join(', ') || 'no tool'}`);
  }
  world.focus(world.windows[0]);
  const expected: Expected = new Map(KEYS.map(k => [k.key, modelRead(k, {})]));
  // Between two actions a user takes some time: mostly long enough for the timers of the last
  // one to run, sometimes not (a change, then at once another window and a change there)
  const pass = async () => {
    const ms = r() < 0.3 ? Math.floor(r() * 150) : 1000;
    await jest.advanceTimersByTimeAsync(ms);
    return ms === 1000;
  };

  // The writes before the last pass have all landed; the focused window got the focus after them
  // (a write landing while another window has the focus shows there at its next focus)
  let settled = true;
  let seen = true;
  for (let step = 0; step < steps; step++) {
    const w = world.focused as DesktopWindow;
    const roll = r();
    if (roll < 0.55) {
      const spec = pick(r, KEYS);
      world.load(w, spec);
      const leaf = pick(r, spec.leaves);
      const value = appValue(r, leaf);
      log.push(`${w.name} sets ${spec.key} ${leaf.path.join('.')} ${JSON.stringify(value)}`);
      const side = { name: w.name, alive: true, words: w.words, bm: w.bm } as Side;
      // The value the window shows already: no change, nothing written (a window that hasn't seen
      // another's later write since its focus shows the older value)
      const shown = at(valueOf(side, spec), leaf.path);
      change(side, spec, leaf, value);
      if (JSON.stringify(shown) === JSON.stringify(modelLeaf(leaf, value))) {
        log.push('(no change there)');
      } else {
        const list = expected.get(spec.key) as unknown[];
        list[spec.leaves.indexOf(leaf)] = modelLeaf(leaf, value);
      }
    } else if (roll < 0.85) {
      const other = pick(r, world.windows);
      log.push(`${other.name} gets the focus`);
      world.focus(other);
      seen = settled;
    } else if (roll < 0.93) {
      const spec = pick(r, KEYS);
      log.push(`${w.name} opens ${spec.key}`);
      world.load(w, spec);
    } else {
      log.push(`${w.name} reloads`);
      world.focus(await world.reload(w));
      seen = settled;
    }
    settled = await pass();
    if (!settled) {
      log.push('(a moment)');
      continue;
    }
    // The file holds the last change of each leaf, whichever window made it
    const stored: Expected = new Map(KEYS.map(k => [k.key, modelRead(k, world.stored(k))]));
    checkSame(stored, expected, log, 'the file:');
    // The focused window shows it in every store it has loaded
    const f = world.focused as DesktopWindow;
    for (const spec of seen ? KEYS : []) {
      const store = spec === WORDS ? f.words : f.bm;
      if (!store) continue;
      const reads = leavesOf(spec, store.getState());
      checkSame(
        new Map([[spec.key, reads]]),
        new Map([[spec.key, expected.get(spec.key) as unknown[]]]),
        log,
        `${f.name} reads`
      );
    }
  }
  return log;
}

/** A key whose entries are by id */
interface ById {
  on: boolean;
  byId: Record<string, { n: number; more?: string }>;
}
const BY_ID: SettingsDefinition<ById> = {
  key: 'test-by-id',
  version: 1,
  defaults: () => ({ on: false, byId: {} }),
  entries: [['byId']],
};
const byIdStore = (host: SettingsHost) =>
  createSettingsStore(BY_ID, host, update => ({
    put: (id: string, n: number | null) =>
      update(s => {
        const { [id]: _, ...byId } = s.byId;
        return { ...s, byId: n === null ? byId : { ...byId, [id]: { n } } };
      }),
  }));

/** Several windows change different leaves together: every change is in the file, and is shown */
async function togetherRun(seed: number, steps = 12): Promise<void> {
  const r = mulberry32(seed);
  const world = new DesktopWorld();
  world.writeTime = () => Math.floor(r() * 20);
  const log: string[] = [];
  const windows = [0, 1, 2].map(() => world.open(KEYS));
  const byId = windows.map(w => byIdStore(w.host));
  const expected: Expected = new Map(KEYS.map(k => [k.key, modelRead(k, {})]));
  const entries = new Map<string, number>();
  for (let step = 0; step < steps; step++) {
    // As their users would: each window has read the file before
    for (const w of windows) w.shown();
    const used = new Set<unknown>();
    const spec = pick(r, KEYS);
    windows.forEach((w, i) => {
      const leaf = pick(r, spec.leaves);
      if (!used.has(leaf)) {
        used.add(leaf);
        const value = appValue(r, leaf);
        log.push(`${w.name} sets ${spec.key} ${leaf.path.join('.')} ${JSON.stringify(value)}`);
        change({ name: w.name, alive: true, words: w.words, bm: w.bm } as Side, spec, leaf, value);
        (expected.get(spec.key) as unknown[])[spec.leaves.indexOf(leaf)] = modelLeaf(leaf, value);
      }
      const id = pick(r, ['a', 'b', 'c', 'd', 'e']);
      if (!used.has(id)) {
        used.add(id);
        const n = r() < 0.4 ? null : Math.floor(r() * 100);
        log.push(`${w.name} puts ${id} ${n}`);
        byId[i].getState().put(id, n);
        if (n === null) entries.delete(id);
        else entries.set(id, n);
      }
    });
    await jest.advanceTimersByTimeAsync(1000);
    const stored: Expected = new Map(KEYS.map(k => [k.key, modelRead(k, world.stored(k))]));
    checkSame(stored, expected, log, 'the file:');
    windows.forEach((w, i) => {
      w.shown();
      const shown = Object.entries(byId[i].getState().byId).map(([id, { n }]) => [id, n]);
      const wanted = [...entries].sort();
      if (JSON.stringify(shown.sort()) !== JSON.stringify(wanted))
        throw new Error(
          `${log.join('\n')}\n${w.name}: ${JSON.stringify(shown)}, expected ${JSON.stringify(wanted)}`
        );
    });
  }
}

// ---- VS Code ---------------------------------------------------------------------------------

type Step = () => void;

class VsCodeWorld {
  /** The user's settings.json values */
  readonly user = new Map<VsCodeSettingName, unknown>();
  readonly memento = new Map<string, unknown>();
  /** The queues of async steps: the configuration's writes and events, each page's messages */
  readonly queues = new Map<string, Step[]>();
  readonly sides: Side[] = [];
  readonly sync: SettingsSync;
  /** Each origin's webview localStorage (the migration's source) */
  readonly legacy = new Map<string, Map<string, string>>();
  updates = 0;
  readonly badWrites: string[] = [];
  /** The value each write in flight will leave, by name */
  private readonly inFlight = new Map<VsCodeSettingName, unknown[]>();
  private next = 0;

  constructor() {
    this.sync = new SettingsSync(
      {
        get: name => (this.user.has(name) ? this.user.get(name) : VSCODE_SETTINGS[name].default),
        userValue: name => this.user.get(name),
        update: (name, value) => {
          this.updates++;
          const flying = this.inFlight.get(name) ?? [];
          const current = flying.length
            ? flying[flying.length - 1]
            : this.user.has(name)
              ? this.user.get(name)
              : VSCODE_SETTINGS[name].default;
          if (JSON.stringify(current) === JSON.stringify(value)) {
            this.badWrites.push(`${name} written with its current value ${JSON.stringify(value)}`);
          }
          flying.push(value);
          this.inFlight.set(name, flying);
          return new Promise<void>(resolve =>
            this.enqueue('config', () => {
              this.user.set(name, value);
              flying.shift();
              resolve();
              this.enqueue('config', () => this.sync.configurationChanged());
            })
          );
        },
      },
      {
        get: key => this.memento.get(key),
        update: (key, value) => {
          this.memento.set(key, value);
          return Promise.resolve();
        },
      }
    );
  }

  enqueue(queue: string, step: Step): void {
    const q = this.queues.get(queue) ?? [];
    q.push(step);
    this.queues.set(queue, q);
  }

  /** A user edit of settings.json (undefined: removed) */
  edit(name: VsCodeSettingName, value: unknown): void {
    if (value === undefined) this.user.delete(name);
    else this.user.set(name, value);
    this.enqueue('config', () => this.sync.configurationChanged());
  }

  open(origin: string): Side {
    const name = `page${this.next++}`;
    const inbox = `to:${name}`;
    const outbox = `from:${name}`;
    let onMessage: (m: unknown) => void = () => undefined;
    const page = this.sync.attach((m: SettingsChangedMessage) =>
      this.enqueue(inbox, () => onMessage(m))
    );
    const legacy = this.legacy.get(origin) ?? new Map<string, string>();
    this.legacy.set(origin, legacy);
    const host = vscodeSettingsHost(
      this.sync.snapshot(),
      m => this.enqueue(outbox, () => void page.receive(m)),
      fn => (onMessage = fn),
      {
        getItem: k => legacy.get(k) ?? null,
        setItem: (k, v) => void legacy.set(k, v),
        removeItem: k => void legacy.delete(k),
        keys: () => [...legacy.keys()],
      }
    );
    const side: Side = { name, alive: true, ...stores(host) };
    (side as Side & { dispose: () => void }).dispose = () => page.dispose();
    this.sides.push(side);
    return side;
  }

  reload(side: Side, origin: string): Side {
    side.words.flush();
    side.bm.flush();
    side.alive = false;
    (side as Side & { dispose: () => void }).dispose();
    // Its inbox is gone with it
    this.queues.delete(`to:${side.name}`);
    const fresh = this.open(origin);
    this.sides.splice(this.sides.indexOf(fresh), 1);
    this.sides[this.sides.indexOf(side)] = fresh;
    return fresh;
  }

  stepOne(r: Rand): boolean {
    const ready = [...this.queues.entries()].filter(([, q]) => q.length);
    if (!ready.length) return false;
    const [, q] = pick(r, ready);
    (q.shift() as Step)();
    return true;
  }

  async drain(r: Rand): Promise<void> {
    for (let guard = 0; guard < 5000; guard++) {
      jest.advanceTimersByTime(1000);
      await flushPromises();
      if (!this.stepOne(r)) {
        await flushPromises();
        jest.advanceTimersByTime(1000);
        await flushPromises();
        if (![...this.queues.values()].some(q => q.length)) return;
      }
    }
    throw new Error('VS Code never settled');
  }

  /** What every page should read: the configuration's values (valid ones), the state */
  model(spec: KeySpec): unknown[] {
    const state = (this.memento.get(APP_STATE_KEY) as Record<string, unknown> | undefined)?.[
      spec.key
    ];
    return spec.leaves.map(l => {
      if (!l.config) return modelLeaf(l, at(state, l.path));
      const decl = VSCODE_SETTINGS[l.config];
      const raw = this.user.has(l.config) ? this.user.get(l.config) : decl.default;
      return modelConfig(l, raw);
    });
  }
}

/** A configuration value read: valid by its declaration, else the default */
function modelConfig(leaf: LeafSpec, raw: unknown): unknown {
  const decl = VSCODE_SETTINGS[leaf.config as VsCodeSettingName];
  if (decl.type === 'boolean') return typeof raw === 'boolean' ? raw : leaf.default;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return leaf.default;
  if (raw < decl.minimum || raw > decl.maximum) return leaf.default;
  if ('integer' in decl && decl.integer && !Number.isInteger(raw)) return leaf.default;
  return modelLeaf(leaf, leaf.unit ? Math.round(raw * leaf.unit) : raw);
}

async function flushPromises(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

/** A user's settings.json value: valid, of the wrong type, out of range, or removed */
function editValue(r: Rand, name: VsCodeSettingName): unknown {
  const decl = VSCODE_SETTINGS[name];
  const roll = r();
  if (roll < 0.15) return undefined;
  if (decl.type === 'boolean') return roll < 0.25 ? 'yes' : r() < 0.5;
  if (roll < 0.25) return pick(r, ['3', null, decl.maximum + 1, decl.minimum - 1, 2.5]);
  return 'enum' in decl && decl.enum && r() < 0.8 ? pick(r, decl.enum) : decl.minimum + 1;
}

async function vscodeRun(seed: number, sequential: boolean, steps = 50): Promise<string[]> {
  const r = mulberry32(seed);
  const world = new VsCodeWorld();
  const log: string[] = [];
  const origins = ['words', 'bitsmixer'];
  // 4.2.x values in the webviews' localStorage, before the first start of this version
  for (const origin of origins) {
    if (r() < 0.7) {
      const spec = pick(r, KEYS);
      const raw = pick(r, rawFor(spec));
      world.legacy.set(origin, new Map([[spec.key, raw]]));
      log.push(`${origin}'s localStorage holds ${spec.key} ${raw}`);
    }
  }
  if (r() < 0.3) {
    const name = pick(r, Object.keys(VSCODE_SETTINGS) as VsCodeSettingName[]);
    const v = editValue(r, name);
    if (v !== undefined) world.user.set(name, v);
    log.push(`settings.json has ${name} ${JSON.stringify(v)}`);
  }
  const userSetBefore = new Set(world.user.keys());
  const originOf = new Map<Side, string>();
  const openOn = (origin: string) => {
    const s = world.open(origin);
    originOf.set(s, origin);
    log.push(`${s.name} opens (${origin})`);
    return s;
  };
  const first = openOn(origins[0]);
  void first;
  openOn(origins[1]);
  openOn(pick(r, origins));
  await world.drain(r);
  checkMigration(world, log, userSetBefore);
  const expected: Expected = new Map(KEYS.map(k => [k.key, world.model(k)]));

  for (let step = 0; step < steps; step++) {
    const live = world.sides.filter(s => s.alive);
    const roll = r();
    if (roll < 0.45) {
      const side = pick(r, live);
      const spec = pick(r, KEYS);
      const leaf = pick(r, spec.leaves);
      const value = appValue(r, leaf);
      log.push(`${side.name} sets ${spec.key} ${leaf.path.join('.')} ${JSON.stringify(value)}`);
      change(side, spec, leaf, value);
      const list = expected.get(spec.key) as unknown[];
      list[spec.leaves.indexOf(leaf)] = modelLeaf(leaf, value);
    } else if (roll < 0.65) {
      const spec = pick(r, KEYS);
      const leaf = pick(
        r,
        spec.leaves.filter(l => l.config)
      );
      const name = leaf.config as VsCodeSettingName;
      const value = editValue(r, name);
      log.push(`the user edits ${name} to ${JSON.stringify(value)}`);
      world.edit(name, value);
      const list = expected.get(spec.key) as unknown[];
      list[spec.leaves.indexOf(leaf)] = modelConfig(
        leaf,
        value === undefined ? VSCODE_SETTINGS[name].default : value
      );
    } else if (roll < 0.75) {
      const side = pick(r, live);
      log.push(`${side.name} reloads`);
      const fresh = world.reload(side, originOf.get(side) as string);
      originOf.set(fresh, originOf.get(side) as string);
    } else if (roll < 0.88) {
      const ms = Math.floor(r() * 150);
      log.push(`${ms} ms pass`);
      jest.advanceTimersByTime(ms);
      await flushPromises();
    } else {
      log.push('a message or a write is delivered');
      world.stepOne(r);
      await flushPromises();
    }
    for (const s of world.sides.filter(x => x.alive)) checkValid(s, log.join('\n'));
    if (sequential) {
      await world.drain(r);
      checkSettled(
        world.sides.filter(x => x.alive),
        expected,
        log,
        () => ({})
      );
      const model: Expected = new Map(KEYS.map(k => [k.key, world.model(k)]));
      checkSame(model, expected, log, 'the configuration and state');
    }
  }
  await world.drain(r);
  const model: Expected = new Map(KEYS.map(k => [k.key, world.model(k)]));
  checkSettled(
    world.sides.filter(x => x.alive),
    model,
    log,
    () => ({})
  );
  // A page opened now reads the same
  const fresh = openOn(origins[0]);
  checkSettled([fresh], model, log, () => ({}));
  // No loops, and never a write of a value equal to the current one
  const updates = world.updates;
  await world.drain(r);
  if (world.updates !== updates) throw new Error(`${log.join('\n')}\nwrites after settling`);
  if (world.badWrites.length) throw new Error(`${log.join('\n')}\n${world.badWrites.join('\n')}`);
  return log;
}

/**
 * After the first pages settled: a key with a readable value in some origin's localStorage was
 * moved once, from one of them: its settings that the user hadn't set and that differ from the
 * defaults are the configuration's. A key with no readable value anywhere isn't marked moved.
 */
function checkMigration(
  world: VsCodeWorld,
  log: string[],
  userSetBefore: Set<VsCodeSettingName>
): void {
  const moved = (world.memento.get(MIGRATED_KEY) as string[] | undefined) ?? [];
  for (const spec of KEYS) {
    const readable = [...world.legacy.values()]
      .map(legacy => legacy.get(spec.key))
      .filter((raw): raw is string => raw !== undefined && !modelUnreadable(spec, raw));
    if (!readable.length) {
      if (moved.includes(spec.key)) throw new Error(`${log.join('\n')}\n${spec.key} marked moved`);
      continue;
    }
    if (!moved.includes(spec.key)) throw new Error(`${log.join('\n')}\n${spec.key} was not moved`);
    const fromOne = readable.some(raw => {
      const read = modelRead(spec, JSON.parse(raw));
      return spec.leaves.every((l, i) => {
        if (!l.config || userSetBefore.has(l.config)) return true;
        if (JSON.stringify(read[i]) === JSON.stringify(l.default)) {
          return !world.user.has(l.config);
        }
        return JSON.stringify(modelConfig(l, world.user.get(l.config))) === JSON.stringify(read[i]);
      });
    });
    if (!fromOne) throw new Error(`${log.join('\n')}\n${spec.key}: the settings moved are not its`);
  }
}

// ---- the runs --------------------------------------------------------------------------------

const SEEDS = Array.from({ length: 40 }, (_, i) => 0x5e77 + i * 7919);

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('the settings kept in step: the web', () => {
  it.each(SEEDS)('sequential, seed %i', seed => {
    webRun(seed, true);
  });
  it.each(SEEDS)('interleaved, seed %i', seed => {
    webRun(seed, false);
  });
  it.each(SEEDS)('tabs that write at the same moment, seed %i', seed => {
    behindRun(seed);
  });

  it('comes to an end when two tabs want their own value of one leaf', () => {
    const world = new BehindWorld();
    const r = mulberry32(1);
    const [a, b] = [0, 1].map(() => createWordsSettingsStore(world.open()));
    a.getState().setCalculatorSetting('dragLock', false);
    a.flush();
    world.drain(r);
    b.getState().setCalculatorSetting('dragLock', true);
    b.flush();
    world.drain(r);
    expect([a, b].map(s => s.getState().sheets.calculator.dragLock)).toEqual([true, true]);
  });
});

describe('the settings kept in step: VS Code', () => {
  it.each(SEEDS)('sequential, seed %i', async seed => {
    await vscodeRun(seed, true);
  });
  it.each(SEEDS)('interleaved, seed %i', async seed => {
    await vscodeRun(seed, false);
  });
});

describe('the settings kept in step: the desktop', () => {
  it.each(SEEDS)('two windows and more, seed %i', async seed => {
    await desktopRun(seed);
  });

  it.each(SEEDS.slice(0, 6))('windows that write at the same moment, seed %i', async seed => {
    await togetherRun(seed);
  });

  it('keeps a change made in one window when another, which never opened its tool, writes', async () => {
    const world = new DesktopWorld();
    const a = world.open([WORDS]);
    const b = world.open([BM]);
    world.focus(b);
    b.bm?.getState().setSheetSetting('insertConverters', false);
    await jest.advanceTimersByTimeAsync(1000);
    world.focus(a);
    a.words?.getState().setCalculatorSetting('dragLock', false);
    await jest.advanceTimersByTimeAsync(1000);
    world.focus(b);
    expect(b.bm?.getState().sheet.insertConverters).toBe(false);
    expect(
      modelRead(BM, world.stored(BM))[BM.leaves.findIndex(l => l.path[1] === 'insertConverters')]
    ).toBe(false);
  });

  it('keeps both changes of one key made in two windows within a write delay', async () => {
    const world = new DesktopWorld();
    const a = world.open([BM]);
    const b = world.open([BM]);
    world.focus(a);
    a.bm?.getState().setSheetSetting('insertConverters', false);
    // B before A's change was written: B's copy of the key predates it
    await jest.advanceTimersByTimeAsync(50);
    world.focus(b);
    b.bm?.getState().setSheetSetting('dragLock', false);
    await jest.advanceTimersByTimeAsync(1000);
    expect((world.stored(BM) as { sheet: object }).sheet).toEqual({
      dragLock: false,
      insertConverters: false,
      exportPngScale: 2,
    });
  });

  it('keeps a window’s data when the file is gone: its next write puts it back', async () => {
    const world = new DesktopWorld();
    world.file = { session: 'the session' };
    const a = world.open([WORDS]);
    const b = world.open([BM]);
    world.focus(b);
    world.remove();
    world.focus(a);
    a.words?.getState().setCalculatorSetting('dragLock', false);
    await jest.advanceTimersByTimeAsync(1000);
    expect(world.file?.session).toBe('the session');
    expect(modelRead(WORDS, world.stored(WORDS))[0]).toBe(false);
  });

  it('reads the file on a focus only when another window wrote it', async () => {
    const world = new DesktopWorld();
    const a = world.open([WORDS]);
    const b = world.open([BM]);
    world.focus(a);
    world.focus(b);
    world.focus(a);
    expect(world.reads).toBe(0);
    b.bm?.getState().setSheetSetting('dragLock', false);
    await jest.advanceTimersByTimeAsync(1000);
    world.focus(a);
    world.focus(a);
    expect(world.reads).toBe(1);
  });
});
