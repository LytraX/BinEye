/**
 * A seeded model test of a tool's frames, over its real stores. The model is the document as it is
 * saved: each event says what of it changes, on the plain JSON, and everything else must be as it
 * was. So a frame never changes a node or a wire, and what is shown is what is saved. Each action is
 * one step: all undone gives the documents there were, one by one, and redone the same again.
 */
import type { SheetFrame } from '@shared/format/common/frames';
import { sameData } from '@shared/utils/same-data';
import type { FrameActions } from './frame-store';

type Json = Record<string, unknown>;
interface JsonNode extends Json {
  id: string;
  x: number;
  y: number;
}
export interface JsonSheet extends Json {
  id: string;
  nodes?: JsonNode[];
  edges?: { from: { node: string }; to: { node: string } }[];
  frames?: (SheetFrame & Json)[];
}
export interface JsonDocument extends Json {
  sheets: JsonSheet[];
}

interface Inside {
  frames: readonly SheetFrame[];
  counts: number[];
  x: number;
  y: number;
}

/** A tool with a document of two sheets or more, open in its stores */
export interface FramesSide {
  /** The first document, or one as it was saved */
  open(saved?: string): void;
  save(): string;
  shown(): string;
  /** Sheets that can have frames */
  select(id: string): void;
  close(id: string): void;
  addSheet(): void;
  frames(): readonly SheetFrame[];
  actions(): FrameActions;
  addNode(x: number, y: number): void;
  moveNode(id: string, x: number, y: number): void;
  removeNode(id: string): void;
  connect(from: string, to: string): void;
  step(direction: 'undo' | 'redo'): void;
  flush(): void;
  chains?: {
    /** The nodes as a chain, its sheet shown; false: they can't be one */
    collapse(ids: string[]): boolean;
    /** The frames that go with the nodes, by the nodes' estimated sizes */
    going(ids: readonly string[]): readonly SheetFrame[];
    /** The nodes in each frame of the sheet shown, by their estimated sizes */
    nodesIn(frames: readonly SheetFrame[]): string[][];
    /** Back to the sheet */
    leave(): void;
    expand(id: string): boolean;
    /**
     * The frames inside an instance's chain, how many nodes in each come out of it, and where its
     * own nodes begin
     */
    inside(id: string): Inside | null;
  };
}

/** The random source of the model tests */
interface Random {
  int(n: number): number;
  pick<T>(items: readonly T[]): T;
  weighted<T>(items: readonly (readonly [T, number])[]): T;
}

const EVENTS = {
  add: 16,
  move: 14,
  moveAlone: 5,
  resize: 8,
  rename: 8,
  colour: 6,
  remove: 6,
  nodeAdd: 5,
  nodeMove: 8,
  nodeRemove: 3,
  connect: 5,
  undo: 14,
  redo: 9,
  select: 6,
  close: 3,
  sheetAdd: 2,
  reopen: 3,
  collapse: 6,
  expand: 5,
} as const;
export type FrameEvent = keyof typeof EVENTS;

/** Nodes as the model takes them for what lies in a frame: any size will do, the same each time */
const NODE = { width: 100, height: 60 };
const VIEW = new Set(['zoom', 'pan', 'view', 'activeSheet', 'activeSheetId', 'modified']);

/** The document without what is only the view of it */
const plain = (saved: string) =>
  JSON.parse(saved, (key, value: unknown) => (VIEW.has(key) ? undefined : value)) as JsonDocument;
const clone = (value: JsonDocument) => JSON.parse(JSON.stringify(value)) as JsonDocument;

class Run {
  private past: JsonDocument[] = [];
  private future: JsonDocument[] = [];
  now: JsonDocument;
  readonly seen = new Map<FrameEvent, number>();
  readonly events: FrameEvent[] = [];

  constructor(
    private readonly rng: Random,
    private readonly side: FramesSide
  ) {
    side.open();
    this.now = plain(side.save());
  }

  private sheet(document = this.now): JsonSheet {
    return document.sheets.find(({ id }) => id === this.side.shown()) as JsonSheet;
  }

  private check(): void {
    const saved = plain(this.side.save());
    expect(saved).toEqual(this.now);
    expect(this.sheet(saved).frames ?? []).toEqual(this.side.frames());
    const { selectedFrame } = this.side.actions();
    if (selectedFrame !== null)
      expect(this.side.frames().map(({ id }) => id)).toContain(selectedFrame);
  }

  /** An action made: `change` does to the plain document what it should; none: as it came out */
  private did(change?: (sheet: JsonSheet) => void): void {
    this.side.flush();
    const next = change ? clone(this.now) : plain(this.side.save());
    change?.(this.sheet(next));
    const sheet = this.sheet(next);
    if (!sheet.frames?.length) delete sheet.frames;
    if (sameData(next, this.now)) return;
    this.past.push(this.now);
    this.future = [];
    this.now = next;
  }

  private place() {
    const { rng } = this;
    const at = () => rng.int(2000) - 500;
    return { x: at(), y: at(), width: 120 + rng.int(900), height: 80 + rng.int(700) };
  }

  event(): void {
    const { rng, side } = this;
    const name = rng.weighted(Object.entries(EVENTS)) as FrameEvent;
    this.events.push(name);
    const { nodes = [], frames = [] } = this.sheet();
    const frame = frames.length ? rng.pick(frames) : undefined;
    const node = nodes.length ? rng.pick(nodes) : undefined;
    const change = (made: (found: SheetFrame) => void) => (sheet: JsonSheet) =>
      made(sheet.frames?.find(({ id }) => id === frame?.id) as SheetFrame);
    const seen = () => this.seen.set(name, (this.seen.get(name) ?? 0) + 1);
    if (name === 'add') {
      const place = this.place();
      const id = side.actions().addFrame(place);
      const made = side.frames().find(one => one.id === id) as SheetFrame;
      expect(frames.map(one => one.id)).not.toContain(id);
      expect(side.actions().selectedFrame).toBe(id);
      this.did(sheet => {
        sheet.frames = [...frames, { id: id as string, colour: made.colour, ...place }];
      });
      seen();
    } else if ((name === 'move' || name === 'moveAlone') && frame) {
      const [dx, dy] = [rng.int(400) - 200, rng.int(400) - 200];
      const inside = (x: number, y: number, width: number, height: number) =>
        x >= frame.x &&
        y >= frame.y &&
        x + width <= frame.x + frame.width &&
        y + height <= frame.y + frame.height;
      const alone = name === 'moveAlone';
      const going = frames.filter(
        f => f.id === frame.id || (!alone && inside(f.x, f.y, f.width, f.height))
      );
      const inIt = nodes.filter(
        n => !alone && inside(n.x + NODE.width / 2, n.y + NODE.height / 2, 0, 0)
      );
      const to = ({ id, x, y }: JsonNode | SheetFrame) => ({ id, x: x + dx, y: y + dy });
      side.actions().moveFrames(going.map(to), inIt.map(to));
      this.did(sheet => {
        for (const one of [...(sheet.frames ?? []), ...(sheet.nodes ?? [])])
          if ([...going, ...inIt].some(({ id }) => id === one.id)) {
            one.x += dx;
            one.y += dy;
          }
      });
      if (alone || inIt.length) seen();
    } else if (name === 'resize' && frame) {
      const place = this.place();
      side.actions().changeFrame(frame.id, 'resizeFrame', { place });
      this.did(change(found => Object.assign(found, place)));
      seen();
    } else if (name === 'rename' && frame) {
      const title = rng.pick(['', 'Header', 'Decode ✓', 'x'.repeat(200)]);
      side.actions().changeFrame(frame.id, 'renameFrame', { title });
      this.did(
        change(found => {
          if (title) found.title = title;
          else delete found.title;
        })
      );
      seen();
    } else if (name === 'colour' && frame) {
      const colour = `c${1 + rng.int(8)}`;
      side.actions().changeFrame(frame.id, 'colourFrame', { colour });
      this.did(change(found => void (found.colour = colour)));
      seen();
    } else if (name === 'remove' && frame) {
      side.actions().selectFrame(frame.id);
      side.actions().removeFrame(frame.id);
      this.did(sheet => void (sheet.frames = frames.filter(({ id }) => id !== frame.id)));
      seen();
    } else if (name === 'undo' || name === 'redo') {
      const [from, to] = name === 'undo' ? [this.past, this.future] : [this.future, this.past];
      const next = from.pop();
      if (next) {
        to.push(this.now);
        this.now = next;
        seen();
      }
      side.step(name);
      side.chains?.leave();
    } else this.other(name, node, seen);
    this.check();
  }

  /** What isn't done to a frame: the frames stay as they are, but for a chain's */
  private other(name: FrameEvent, node: JsonNode | undefined, seen: () => void): void {
    const { rng, side } = this;
    const [before, sheets] = [this.sheet(), this.now.sheets];
    const at = () => rng.int(1600) - 200;
    if (name === 'nodeAdd') side.addNode(at(), at());
    else if (name === 'nodeMove' && node) side.moveNode(node.id, at(), at());
    else if (name === 'nodeRemove' && node) side.removeNode(node.id);
    else if (name === 'connect' && node && before.nodes) {
      const to = rng.pick(before.nodes).id;
      // The wire that is there made again is a step that changes nothing
      const there = before.edges?.some(edge => edge.from.node === node.id && edge.to.node === to);
      if (!there) side.connect(node.id, to);
    } else if (name === 'select') {
      const to = rng.pick(sheets).id;
      side.select(to);
      if (to !== before.id) expect(side.actions().selectedFrame).toBeNull();
      return seen();
    } else if (name === 'close' && sheets.length > 1) {
      side.close(before.id);
      this.did();
      expect(this.now.sheets).toHaveLength(sheets.length - 1);
      return seen();
    } else if (name === 'sheetAdd' && sheets.length < 4) side.addSheet();
    else if (name === 'reopen') {
      side.open(side.save());
      [this.past, this.future] = [[], []];
      return seen();
    } else if (name === 'collapse' && node) return this.collapse(node, seen);
    else if (name === 'expand') return this.expand(seen);
    else return;
    this.did();
    for (const sheet of sheets)
      expect(this.now.sheets.find(({ id }) => id === sheet.id)?.frames).toEqual(sheet.frames);
    seen();
  }

  /** Some nodes as a chain: the frames of which every node goes are inside it, the others stay */
  private collapse(node: JsonNode, seen: () => void): void {
    const { rng, side } = this;
    const { chains } = side;
    const { nodes = [], frames = [] } = this.sheet();
    const ids = [node.id, ...nodes.flatMap(({ id }) => (rng.int(2) && id !== node.id ? id : []))];
    const going = chains?.going(ids) ?? [];
    const contents = chains?.nodesIn(going);
    if (!chains?.collapse(ids)) return;
    expect(side.frames()).toEqual(going);
    // An Input that is one of the chain's inputs now keeps its id, and its frames
    expect(chains.nodesIn(going).map(one => one.sort())).toEqual(contents?.map(one => one.sort()));
    this.did();
    const left = frames.filter(frame => !going.some(({ id }) => id === frame.id));
    expect(this.sheet().frames ?? []).toEqual(left);
    // A frame of the chain's own sheet
    side.actions().addFrame(this.place());
    this.did();
    expect(side.frames()).toHaveLength(going.length + 1);
    expect(this.sheet().frames ?? []).toEqual(left);
    chains.leave();
    if (going.length) seen();
  }

  private expand(seen: () => void): void {
    const { side } = this;
    const { nodes = [], frames = [] } = this.sheet();
    const instance = nodes.find(({ type }) => type === 'chain');
    const inside = instance && side.chains?.inside(instance.id);
    if (!instance || !inside) return;
    const held = side.chains?.nodesIn(frames) ?? [];
    if (!side.chains?.expand(instance.id)) return;
    this.did();
    const { nodes: after = [], frames: now = [] } = this.sheet();
    // A frame that had the chain has its nodes too now, and the others stay
    const has = side.chains.nodesIn(now.slice(0, frames.length));
    const came = after.map(({ id }) => id).filter(id => !nodes.some(n => n.id === id));
    frames.forEach((frame, k) => {
      if (!held[k].includes(instance.id)) return expect(now[k]).toEqual(frame);
      const { x, y, width, height, ...look } = frame;
      expect(now[k]).toMatchObject(look);
      expect(now[k].x <= x && now[k].x + now[k].width >= x + width).toBe(true);
      expect(now[k].y <= y && now[k].y + now[k].height >= y + height).toBe(true);
      const kept = held[k].filter(id => id !== instance.id);
      expect(has[k]).toEqual(expect.arrayContaining([...kept, ...came]));
    });
    // They lie around the chain's nodes as they did in it
    const brought = now.slice(frames.length);
    const added = new Set(after.map(({ id }) => id));
    for (const { id } of nodes) added.delete(id);
    const [dx, dy] = [instance.x - inside.x, instance.y - inside.y];
    expect(brought).toEqual(
      inside.frames.map((f, k) => ({ ...f, id: brought[k].id, x: f.x + dx, y: f.y + dy }))
    );
    expect(side.chains.nodesIn(brought).map(ids => ids.filter(id => added.has(id)).length)).toEqual(
      inside.counts
    );
    expect(new Set(now.map(({ id }) => id)).size).toBe(now.length);
    if (brought.length) seen();
  }

  /** Every step there is undone, then redone */
  ends(): void {
    for (const direction of ['undo', 'redo'] as const) {
      const [from, to] = direction === 'undo' ? [this.past, this.future] : [this.future, this.past];
      for (let next = from.pop(); next; next = from.pop()) {
        to.push(this.now);
        this.now = next;
        this.side.step(direction);
        this.side.chains?.leave();
        this.check();
      }
    }
  }
}

/** Runs `seeds` documents of `events` each, and says which seed and event failed */
export function framesModel(
  side: FramesSide,
  random: (seed: number) => Random,
  { first = 1, seeds = 40, events = 60 } = {}
): void {
  const seen = new Map<FrameEvent, number>();
  for (let seed = first; seed < first + seeds; seed++) {
    const run = new Run(random(seed), side);
    try {
      for (let k = 0; k < events; k++) run.event();
      run.ends();
    } catch (error) {
      const last = run.events.slice(-6).join(', ');
      throw new Error(`seed ${seed}, event ${run.events.length} (${last}): ${String(error)}`);
    }
    for (const [name, count] of run.seen) seen.set(name, (seen.get(name) ?? 0) + count);
  }
  // A run of the usual size meets every event
  const all = Object.keys(EVENTS).filter(
    name => side.chains || (name !== 'collapse' && name !== 'expand')
  );
  if (seeds >= 40) expect([...seen.keys()].sort()).toEqual(all.sort());
}
