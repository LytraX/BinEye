/**
 * A seeded model test of two agents who change the document the user works in, in BitsMixer and in
 * Words: the real server over the page's real stores. The model is a plain list of the document's
 * parts, with a rule of its own for what an edit collides with. Edits and closes also wait for the
 * user, and some are given up meanwhile. After every event the document is
 * the model's, and what the user sees is where it was. At the end all undone gives the first
 * document, and what was saved opens as the same one.
 */
import '@i18n';
import { TextDecoder, TextEncoder } from 'node:util';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import type { AppRequest } from '@shared/mcp/app/messages';
import { markLoad } from '@utils/load-marks';
import {
  answerTo,
  askPage,
  connectPage,
  lastAsked,
  TestAgent,
  type Reply,
} from './agent-test-utils';
import {
  bitsMixerSide,
  wordsSide,
  type Kind,
  type Parts,
  type Side,
} from './open-edits-test-utils';

Object.assign(globalThis, { TextDecoder, TextEncoder });

const SEEDS = Number(process.env.OPEN_EDITS_SEEDS ?? 30);
const FIRST = Number(process.env.OPEN_EDITS_FIRST ?? 1);
const EVENTS = 60;
const AGENTS = ['Claude Code', 'Other'];

type At = readonly [x: number, y: number];
type Edit = Record<string, unknown>;
interface Placed {
  sheets: { id: string; nodes?: { id: string }[] }[];
}
interface Step {
  before: Parts;
  after: Parts;
  /** The agent's name; null for the user's */
  by: string | null;
}

const text = (value: unknown) => JSON.stringify(value);
const sorted = (parts: Parts) => Object.fromEntries([...parts].sort());
const same = (a: Parts, b: Parts) => text(sorted(a)) === text(sorted(b));
const splitRef = (ref: string) => {
  const [sheet, node] = ref.split('/');
  return { sheet, node };
};

const sheetsOf = (parts: Parts) =>
  [...parts.keys()].flatMap(key => (key.startsWith('sheet ') ? [key.slice(6)] : []));

/** The nodes there are, by their refs: of a kind, or of both */
function refsOf(parts: Parts, sheet: string | null, kind?: Kind): string[] {
  return [...parts].flatMap(([key, value]) => {
    if (!key.startsWith('node ')) return [];
    const ref = key.slice(5);
    const [is] = JSON.parse(value) as [string];
    if (is === 'other' || (kind && is !== kind)) return [];
    return sheet === null || ref.startsWith(`${sheet}/`) ? [ref] : [];
  });
}

/** Every node's ref, a chain's too */
const nodesOf = (parts: Parts): string[] =>
  [...parts.keys()].flatMap(key => (key.startsWith('node ') ? [key.slice(5)] : []));

/** The keys of all that goes with a sheet, or with a node: its value and its wires */
const ofSheet = (parts: Parts, sheet: string) =>
  [...parts.keys()].filter(key => key === `sheet ${sheet}` || key.includes(` ${sheet}/`));
function ofNode(parts: Parts, ref: string): string[] {
  const { sheet, node } = splitRef(ref);
  const own = [`node ${ref}`, `value ${ref}`, `wire ${ref}`];
  return [...parts.keys()].filter(
    key => own.includes(key) || (key.startsWith(`wire ${sheet}/`) && parts.get(key) === node)
  );
}

/** What a node is, or that a sheet is there: an undo lets another node have an old one's id */
function kindOf(parts: Parts, key: string): unknown {
  const value = parts.get(key);
  if (value === undefined) return null;
  return key.startsWith('node ') ? (JSON.parse(value) as unknown[])[0] : 'sheet';
}

/** Some of a node's fields changed: its name at 1, its place at 2 and 3, in Words its value at 4 and
 * whether a view of it is signed at 5 */
function changed(parts: Parts, ref: string, fields: Record<number, unknown>): void {
  const now = JSON.parse(parts.get(`node ${ref}`) ?? '[]') as unknown[];
  for (const [at, value] of Object.entries(fields)) now[Number(at)] = value;
  parts.set(`node ${ref}`, text(now));
}

const nothingSeen = () => ({
  ...{ made: 0, overOld: 0, collided: 0, busy: 0, undone: 0 },
  /** Of those that waited: made once the user was done, refused, and called off */
  ...{ late: 0, refused: 0, off: 0 },
});

/** Longer than any call waits for the user */
const PAST_WAIT = 5000;
const WAIT = 4000;

class Run {
  now: Parts;
  private first: Parts;
  private past: Step[] = [];
  private future: Step[] = [];
  /** What each agent was given last: a revision, and what the document held then */
  private read: { who: number; revision: string; parts: Parts }[] = [];
  private typing = false;
  private pressed = false;
  /** The user did something between an agent's reading and its change */
  private actedBetween = false;
  private saved: { content: string; parts: Parts } | null = null;
  private count = 0;
  private last = 0;
  private id = '';
  readonly seen = nothingSeen();

  constructor(
    private readonly rng: Rng,
    private readonly side: Side,
    private readonly agents: readonly TestAgent[]
  ) {
    side.open();
    this.now = side.parts(this.document());
    this.first = this.now;
  }

  private listed(): { id: string; unsaved?: boolean } {
    const { documents } = askPage({ type: 'list' })?.result as {
      documents: { id: string; tool: string; unsaved?: boolean }[];
    };
    return documents.find(one => one.tool === this.side.tool) ?? { id: '' };
  }

  /** The document as it is now, as the page gives it */
  private document(): string {
    this.id = this.listed().id;
    return (askPage({ type: 'document', id: this.id })?.result as { content: string }).content;
  }

  check(): void {
    expect(sorted(this.side.parts(this.document()))).toEqual(sorted(this.now));
  }

  private at = (): At => [this.rng.int(5000), this.rng.int(5000)];

  /** One no input has had: a Words number keeps 8 bits, so few are free there */
  private value(): string {
    if (this.side.apart) return String(this.rng.int(1e6));
    this.last = (this.last + 1 + this.rng.int(30)) % 256;
    return String(this.last);
  }

  private valued(parts: Parts, ref: string, value: string): void {
    if (this.side.apart) parts.set(`value ${ref}`, value);
    else changed(parts, ref, { 4: value });
  }

  private added(parts: Parts, ref: string, kind: Kind, at: At): void {
    const value = kind === 'source' ? '0' : '';
    parts.set(
      `node ${ref}`,
      text([kind, '', ...at, ...(this.side.apart ? [] : [value, kind === 'view'])])
    );
    if (this.side.apart && kind === 'source') parts.set(`value ${ref}`, '');
  }

  private took(after: Parts, by: string | null): void {
    if (same(after, this.now)) return;
    this.past.push({ before: this.now, after, by });
    this.future = [];
    this.now = after;
  }

  /** The user is done with what they were in the middle of */
  private settle(): void {
    if (this.typing) {
      this.side.flush();
      const last = this.past[this.past.length - 1];
      if (same(last.before, last.after)) this.past.pop();
    }
    if (this.pressed) document.dispatchEvent(new Event('pointerup'));
    this.typing = false;
    this.pressed = false;
  }

  user(): void {
    const { rng, side } = this;
    this.settle();
    const on = side.shown();
    const next: Parts = new Map(this.now);
    const all = refsOf(next, on);
    const sources = refsOf(next, on, 'source');
    const views = refsOf(next, on, 'view');
    // A number sheet has no nodes, and a definition open shows nodes of its own
    const onNodes = on !== 'na' && !side.view().levels?.length;
    const when = (can: unknown, weight: number) => (onNodes && can ? weight : 0);
    const what = rng.weighted([
      ['add', when(true, 3)],
      ['move', when(all.length, 4)],
      ['name', when(all.length, 2)],
      ['remove', when(all.length, 1)],
      ['value', when(sources.length, 3)],
      ['type', when(sources.length, 2)],
      ['connect', when(sources.length && views.length, 3)],
      ['disconnect', when(views.length, 1)],
      ['look', when(true, 1)],
      ['press', 1],
      ['addSheet', 1],
      ['renameSheet', 1],
      ['select', 2],
      ['undo', 2],
      ['redo', 1],
      ['definition', 1],
      ['refuse', when(side.refuse && all.length, 1)],
      ['save', 1],
    ] as const);
    const at = this.at();
    const value = this.value();
    const local = (ref: string) => splitRef(ref).node;
    switch (what) {
      case 'add': {
        const kind = rng.pick<Kind>(['source', 'view']);
        this.added(next, `${on}/${side.add(kind, ...at)}`, kind, at);
        break;
      }
      case 'move': {
        const ref = rng.pick(all);
        side.move(local(ref), ...at);
        changed(next, ref, { 2: at[0], 3: at[1] });
        break;
      }
      case 'name': {
        const ref = rng.pick(all);
        const name = `U${++this.count}`;
        side.name(local(ref), name);
        changed(next, ref, { 1: name });
        break;
      }
      case 'remove': {
        const ref = rng.pick(all);
        side.remove(local(ref));
        for (const key of ofNode(next, ref)) next.delete(key);
        break;
      }
      case 'value':
      case 'type': {
        const ref = rng.pick(sources);
        side[what](local(ref), value);
        this.valued(next, ref, value);
        if (what === 'value') break;
        this.typing = true;
        // Its step is open from the first key, though it ends as it began
        this.past.push({ before: this.now, after: next, by: null });
        this.future = [];
        this.now = next;
        return;
      }
      case 'connect': {
        const [from, to] = [rng.pick(sources), rng.pick(views)];
        // The same wire again can still change its sides, which the model doesn't have
        if (next.get(`wire ${to}`) === local(from)) return;
        side.connect(local(from), local(to));
        next.set(`wire ${to}`, local(from));
        break;
      }
      case 'disconnect': {
        const to = rng.pick(views);
        side.disconnect(local(to));
        next.delete(`wire ${to}`);
        break;
      }
      case 'look':
        return side.look(...at, all.length ? local(rng.pick(all)) : null);
      case 'press':
        document.dispatchEvent(new Event('pointerdown'));
        this.pressed = true;
        return;
      case 'addSheet': {
        const { id, name } = side.addSheet();
        next.set(`sheet ${id}`, name);
        break;
      }
      case 'renameSheet': {
        const id = rng.pick(sheetsOf(next));
        const name = `S${++this.count}`;
        side.renameSheet(id, name);
        next.set(`sheet ${id}`, name);
        break;
      }
      case 'select':
        return side.select(rng.pick(sheetsOf(next)));
      case 'undo':
      case 'redo': {
        side.step(what);
        const [from, to] = what === 'undo' ? [this.past, this.future] : [this.future, this.past];
        const step = from.pop();
        if (!step) return;
        to.push(step);
        this.now = what === 'undo' ? step.before : step.after;
        return;
      }
      case 'definition':
        return side.definition();
      case 'refuse':
        return side.refuse?.(local(rng.pick(all)));
      case 'save':
        side.save();
        this.saved = { content: this.document(), parts: this.now };
        return;
    }
    side.flush();
    this.took(next, null);
  }

  /** One to three edits of the document as it was read */
  private edits(read: Parts): {
    list: Edit[];
    /** The parts they change, where those are in the document `now` too */
    touched: (now: Parts) => string[];
    /** What has to be there still */
    needs: string[];
    /** What they make of a document; `reply` has the ids of what they added */
    make: (on: Parts, reply: Reply) => Parts;
  } {
    const { rng, side } = this;
    const list: Edit[] = [];
    const touched: ((now: Parts) => string[])[] = [];
    const needs: string[] = [];
    const makes: ((on: Parts, reply: Reply) => void)[] = [];
    const left: Parts = new Map(read);
    const takeOut = (keysIn: (parts: Parts) => string[]) => {
      const keys = keysIn(left);
      for (const key of keys) left.delete(key);
      touched.push(now => [...keys, ...keysIn(now)]);
      makes.push(on => keysIn(on).forEach(key => on.delete(key)));
    };
    for (let count = 1 + rng.int(3); count > 0; count--) {
      const calculators = sheetsOf(left).filter(id => id !== 'na');
      const sheet = rng.pick(calculators);
      const all = refsOf(left, null);
      const sources = refsOf(left, sheet, 'source');
      const views = refsOf(left, sheet, 'view');
      const wired = views.filter(ref => left.has(`wire ${ref}`));
      const what = rng.weighted([
        ['add', 4],
        ['move', nodesOf(left).length ? 3 : 0],
        ['name', all.length ? 2 : 0],
        ['remove', all.length ? 1 : 0],
        ['value', sources.length ? 3 : 0],
        ['setting', !side.apart && views.length ? 2 : 0],
        ['connect', sources.length && views.length ? 3 : 0],
        ['disconnect', wired.length ? 1 : 0],
        ['addSheet', 1],
        ['renameSheet', 1],
        ['removeSheet', calculators.length > 1 ? 1 : 0],
      ] as const);
      const [x, y] = this.at();
      const name = `A${++this.count}`;
      switch (what) {
        case 'add': {
          const kind = rng.pick<Kind>(['source', 'view']);
          list.push({ do: 'add_node', type: side.kinds[kind], sheet, as: name, at: { x, y } });
          needs.push(`sheet ${sheet}`);
          makes.push((on, { nodes }) =>
            this.added(on, (nodes as Record<string, string>)[name], kind, [x, y])
          );
          break;
        }
        case 'move':
        case 'name': {
          const move = what === 'move';
          // A chain's node too: the user may be inside it
          const ref = rng.pick(move ? nodesOf(left) : all);
          const edit = move ? { do: 'move_node', x, y } : { do: 'name_node', name };
          list.push({ ...edit, ...splitRef(ref) });
          touched.push(() => [`node ${ref}`]);
          makes.push(on => changed(on, ref, move ? { 2: x, 3: y } : { 1: name }));
          break;
        }
        case 'remove': {
          const ref = rng.pick(all);
          list.push({ do: 'remove_node', ...splitRef(ref) });
          takeOut(parts => ofNode(parts, ref));
          break;
        }
        case 'value': {
          const ref = rng.pick(sources);
          const value = this.value();
          // Set to what it was, it would change nothing, and collide with nothing
          const was = JSON.parse(read.get(`node ${ref}`) ?? '[]') as unknown[];
          if (!side.apart && was[4] === value) continue;
          const given = side.apart ? { text: value } : { value };
          list.push({ do: 'set_value', ...splitRef(ref), ...given });
          touched.push(() => [side.apart ? `value ${ref}` : `node ${ref}`]);
          needs.push(`node ${ref}`);
          makes.push(on => this.valued(on, ref, value));
          break;
        }
        case 'setting': {
          const ref = rng.pick(views);
          const signed = !(JSON.parse(read.get(`node ${ref}`) ?? '[]') as unknown[])[5];
          list.push({ do: 'set_param', ...splitRef(ref), param: 'signed', value: signed });
          touched.push(() => [`node ${ref}`]);
          needs.push(`node ${ref}`);
          makes.push(on => changed(on, ref, { 5: signed }));
          break;
        }
        case 'connect': {
          const [from, to] = [rng.pick(sources), rng.pick(views)];
          const sender = splitRef(from).node;
          if ([read, left].some(parts => parts.get(`wire ${to}`) === sender)) continue;
          list.push({ do: 'connect', sheet, from: sender, to: splitRef(to).node });
          left.set(`wire ${to}`, sender);
          touched.push(() => [`wire ${to}`]);
          needs.push(`node ${from}`, `node ${to}`);
          makes.push(on => void on.set(`wire ${to}`, sender));
          break;
        }
        case 'disconnect': {
          const to = rng.pick(wired);
          list.push({ do: 'disconnect', sheet, to: splitRef(to).node });
          left.delete(`wire ${to}`);
          touched.push(() => [`wire ${to}`]);
          makes.push(on => void on.delete(`wire ${to}`));
          break;
        }
        case 'addSheet': {
          const type = side.tool === 'words' ? { type: 'calculator' } : {};
          list.push({ do: 'add_sheet', name, as: name, ...type });
          makes.push((on, made) => {
            const sheets = made.sheets as Record<string, string>;
            on.set(`sheet ${sheets[name]}`, name);
          });
          break;
        }
        case 'renameSheet':
          list.push({ do: 'rename_sheet', sheet, name });
          touched.push(() => [`sheet ${sheet}`]);
          makes.push(on => void on.set(`sheet ${sheet}`, name));
          break;
        case 'removeSheet':
          list.push({ do: 'remove_sheet', sheet });
          takeOut(parts => ofSheet(parts, sheet));
          break;
      }
    }
    return {
      list,
      needs,
      touched: now => touched.flatMap(one => one(now)),
      make(on, reply) {
        const made: Parts = new Map(on);
        for (const make of makes) make(made, reply);
        return made;
      },
    };
  }

  async agent(): Promise<void> {
    const { rng, side } = this;
    const who = rng.int(this.agents.length);
    const agent = this.agents[who];
    let before = side.view();
    const what = rng.weighted([
      ['read', 2],
      ['edit', 6],
      ['undo', 1],
      ['wait', 1],
      ['arrange', 1],
    ] as const);
    if (what === 'wait') return this.waits(AGENTS[who]);
    if (what === 'arrange') {
      await this.arrange(agent, AGENTS[who]);
      return this.sameView(before);
    }
    if (what === 'undo') {
      await this.undo(agent, AGENTS[who]);
      return this.sameView(before);
    }
    const known = this.read.filter(one => one.who === who).slice(-5);
    if (what === 'read' || !known.length || rng.int(3) === 0) {
      const told = await agent.call('describe_document', { document: this.id });
      expect(told.error).toBeUndefined();
      known.push({ who, revision: told.revision ?? '', parts: this.now });
      this.read.push(known[known.length - 1]);
    }
    if (what === 'read') return;
    this.actedBetween = false;
    if (!rng.int(4))
      agent.between = () => {
        this.user();
        this.actedBetween = true;
        before = side.view();
      };
    await this.edit(agent, who, rng.int(2) ? known[known.length - 1] : rng.pick(known));
    this.sameView(before);
  }

  /** An edit or a close that comes while the user holds a press, and what becomes of it then */
  private async waits(name: string): Promise<void> {
    const { rng, side } = this;
    this.settle();
    document.dispatchEvent(new Event('pointerdown'));
    const fate = rng.pick(['off', 'gone', 'done', 'changed', 'never'] as const);
    const [ref] = refsOf(this.now, null);
    const closes = ref === undefined || !rng.int(3);
    const content = this.document();
    const before = side.view();
    const moved: Parts = new Map(this.now);
    const [x, y] = this.at();
    let request: AppRequest = { type: 'close', id: this.id, wait: WAIT };
    if (!closes) {
      changed(moved, ref, { 2: x, 3: y });
      const at = splitRef(ref);
      const next = JSON.parse(content) as Placed;
      const on = next.sheets.find(one => one.id === at.sheet);
      Object.assign(on?.nodes?.find(one => one.id === at.node) ?? {}, { x, y });
      const { revision } = askPage({ type: 'document', id: this.id })?.result as Reply;
      request = { ...request, type: 'apply', revision: revision ?? '', content: text(next) };
    }
    expect(askPage(request, name, name)).toBeNull();
    const id = lastAsked();
    if (fate === 'off' || fate === 'gone') window.bineye?.agents?.({ type: fate, id });
    if (fate === 'changed') {
      const sheet = side.addSheet();
      side.flush();
      this.took(new Map(this.now).set(`sheet ${sheet.id}`, sheet.name), null);
    }
    if (fate !== 'never') document.dispatchEvent(new Event('pointerup'));
    const { unsaved } = this.listed();
    await jest.advanceTimersByTimeAsync(PAST_WAIT);
    document.dispatchEvent(new Event('pointerup'));
    const answer = answerTo(id)?.result;
    switch (fate) {
      case 'off':
      case 'gone':
        expect(answer).toEqual(fate === 'off' ? { busy: true } : undefined);
        this.seen.off++;
        return this.sameView(before);
      case 'never':
        expect(answer).toEqual({ busy: true });
        this.seen.busy++;
        return this.sameView(before);
      case 'changed':
        expect(answer).toEqual(closes ? { unsaved: true } : { changed: true });
        this.seen.refused++;
        return;
    }
    if (!closes) {
      expect(answer).toHaveProperty('revision');
      this.took(moved, name);
      this.seen.late++;
      return this.sameView(before);
    }
    expect(answer).toEqual(unsaved ? { unsaved: true } : { closed: true });
    if (unsaved) return this.sameView(before);
    expect(this.listed().id).not.toBe(this.id);
    side.open(content);
    this.document();
    this.first = this.now;
    [this.past, this.future, this.read] = [[], [], []];
    this.seen.late++;
  }

  /** Where the nodes go is the layout's own to say: the model has that nothing else changes */
  private async arrange(agent: TestAgent, name: string): Promise<void> {
    const sheet = this.rng.pick(sheetsOf(this.now).filter(id => id !== 'na'));
    const document = this.id;
    const { revision } = await agent.call('describe_document', { document });
    const reply = await agent.call('arrange_sheet', { document, revision, sheet });
    if (reply.error) {
      expect([reply.error.key, this.typing || this.pressed]).toEqual(['mcp.app.busy', true]);
      return;
    }
    const after = this.side.parts(this.document());
    const unplaced = (parts: Parts): Parts => {
      const bare: Parts = new Map(parts);
      for (const key of parts.keys())
        if (key.startsWith(`node ${sheet}/`)) changed(bare, key.slice(5), { 2: 0, 3: 0 });
      return bare;
    };
    expect(sorted(unplaced(after))).toEqual(sorted(unplaced(this.now)));
    // Also where only the sides of its wires changed, which the model doesn't have
    if (reply.revision === revision) return;
    this.past.push({ before: this.now, after, by: name });
    this.future = [];
    this.now = after;
  }

  private async undo(agent: TestAgent, name: string): Promise<void> {
    const { error } = await agent.call('undo', { document: this.id });
    if (this.typing || this.pressed) return expect(error?.key).toBe('mcp.app.busy');
    const last = this.past[this.past.length - 1] as Step | undefined;
    if (last?.by !== name) return expect(error?.key).toBe('mcp.app.notYourStep');
    expect(error).toBeUndefined();
    this.past.pop();
    this.future.push(last);
    this.now = last.before;
    this.seen.undone++;
  }

  private async edit(agent: TestAgent, who: number, over: { revision: string; parts: Parts }) {
    const { revision, parts } = over;
    const { list, touched, needs, make } = this.edits(parts);
    const reply = await agent.call('edit_document', { document: this.id, revision, edits: list });
    agent.between = null;
    const collides =
      touched(this.now).some(key => parts.get(key) !== this.now.get(key)) ||
      needs.some(key => parts.has(key) && kindOf(parts, key) !== kindOf(this.now, key)) ||
      (list.some(edit => edit.do === 'remove_sheet') && sheetsOf(this.now).length < 2);
    const inTheMiddle = this.typing || this.pressed;
    // The page says busy before it looks at what changed
    const expected =
      inTheMiddle && (this.actedBetween || !collides)
        ? 'mcp.app.busy'
        : collides
          ? 'mcp.app.collided'
          : undefined;
    const said = `${text(list)}\n${text(reply)}`;
    expect([reply.error?.key, said]).toEqual([expected, said]);
    if (expected) {
      this.seen[expected === 'mcp.app.busy' ? 'busy' : 'collided']++;
      return;
    }
    if (!same(parts, this.now)) this.seen.overOld++;
    const after = make(this.now, reply);
    this.took(after, AGENTS[who]);
    this.read.push({ who, revision: reply.revision ?? '', parts: after });
    this.seen.made++;
  }

  /** The user sees what they saw, but for what isn't there any more */
  private sameView(was: ReturnType<Side['view']>): void {
    if (!this.now.has(`sheet ${was.shown}`)) return;
    const inDefinition = !!was.levels?.length;
    // A new sheet, or a node, may have the id of one that went
    const isThere = (id: string) => inDefinition || this.now.has(`node ${was.shown}/${id}`);
    const selected = was.selected?.filter(isThere);
    const refused = was.refused?.filter(isThere);
    expect(this.side.view()).toEqual({
      ...{ ...was, ...(selected ? { selected } : {}) },
      ...(refused ? { refused } : {}),
    });
  }

  end(): void {
    this.settle();
    for (let step = this.past.pop(); step; step = this.past.pop()) {
      this.side.step('undo');
      this.now = step.before;
      this.check();
    }
    expect(this.now).toEqual(this.first);
    if (!this.saved) return;
    this.side.open(this.saved.content);
    this.now = this.saved.parts;
    this.check();
  }
}

beforeAll(() => {
  markLoad('doc-restored');
  connectPage();
  // A wait goes by at once; what a call is made of runs as ever
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
});
afterAll(() => void jest.useRealTimers());

describe.each([bitsMixerSide, wordsSide])('two agents in the user’s $tool document', side => {
  it('make each change whole or not at all, and lose nothing of the user’s', async () => {
    const agents = AGENTS.map(name => new TestAgent({ otherValues: new Uint8Array(0) }, {}, name));
    const total = nothingSeen();
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
      const rng = new Rng(seed);
      const run = new Run(rng, side, agents);
      let event = 0;
      try {
        for (; event < EVENTS; event++) {
          if (rng.int(2)) run.user();
          else await run.agent();
          run.check();
        }
        run.end();
      } catch (error) {
        const failure = error as Error;
        failure.message = `seed ${seed}, event ${event}: ${failure.message}`;
        throw failure;
      }
      for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += run.seen[key];
    }
    // Each thing the test is for came up
    for (const times of Object.values(total)) expect(times).toBeGreaterThan(0);
    if (process.env.OPEN_EDITS_SAY) process.stdout.write(`${side.tool} ${text(total)}\n`);
  }, 600_000);
});
