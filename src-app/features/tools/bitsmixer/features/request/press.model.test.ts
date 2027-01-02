/**
 * Presses of Send against a plain model of them, over random sheets: which Requests are on their way,
 * which wait, and what those that weren't sent say, after each reply, question, Cancel and edit
 */
import '@i18n';
import { newRequest } from '@shared/tools/bitsmixer/projection/request';
import type * as RequestPress from '@shared/tools/bitsmixer/projection/request-press';
import { TEMPLATE_OP, templatePortId } from '@shared/tools/bitsmixer/projection/template';
import { fakeRequests, type FakeRequests } from '@shared/tools/bitsmixer/requests-test-utils';
import {
  openInStores,
  sheetWith,
  xy,
  type Fields,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { clearOwn } from '@/bitsmixer/stores/own-requests';
import { usePresses } from '@/bitsmixer/stores/presses';
import { clearReplies, factsOf, type NotSent } from '@/bitsmixer/stores/replies';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { engineHas } from './engine-test-utils';
import { cancelSend, press } from './press';

type Choice = 'once' | 'always' | null;
const mockOpen: ((answer: Choice) => void)[] = [];
jest.mock('@shared/ui/dialog-system/ask', () => ({
  ask: () => new Promise<Choice>(done => mockOpen.push(done)),
}));

/** What the control changes: one behind a failure goes all the same, or none waits for two */
let mockBroken: 'after a failure' | 'before the second' | null = null;
jest.mock('@shared/tools/bitsmixer/projection/request-press', () => {
  const real = jest.requireActual<typeof RequestPress>(
    '@shared/tools/bitsmixer/projection/request-press'
  );
  const turnOf: typeof real.turnOf = (sheet, now, id) => {
    const turn = real.turnOf(sheet, now, id);
    if (mockBroken === 'after a failure') return typeof turn === 'object' ? 'go' : turn;
    const { waitsFor = [] } = now.steps.get(id) ?? {};
    const isAnyGood = waitsFor.some(one => now.steps.get(one)?.state === 'good');
    return mockBroken === 'before the second' && turn === 'wait' && isAnyGood ? 'go' : turn;
  };
  return { ...real, turnOf };
});

const SEEDS = 150;
const STEPS = 60;
const SITE = 'https://api.example.com/';
const SLOTS = ['a', 'b', 'c'];
const TEXT = SLOTS.map(name => `{{${name}}}`).join(' ');

/** What comes back, by how often; 0 for no reply */
const STATUS = [
  [200, 10],
  [302, 2],
  [401, 2],
  [500, 1],
  [0, 2],
] as const;

const store = () => useSheetStore.getState();
const isRequest = (id: string) => id.startsWith('r');

/** Long enough for all that a test's host and engine answer at once */
async function settled(): Promise<void> {
  for (let i = 0; i < 400; i++) await Promise.resolve();
}

// ---- the plain model ----------------------------------------------------------------------------

type State = 'waiting' | 'going' | 'good' | 'stopped';

interface ModelStep {
  state: State;
  waitsFor: string[];
  because?: NotSent;
}

interface ModelPress {
  pressed: string;
  kind: RequestPress.PressKind;
  steps: Map<string, ModelStep>;
}

interface Wire {
  from: string;
  to: string;
}

const wires = (): Wire[] => store().edges.map(({ from, to }) => ({ from: from.node, to: to.node }));
const here = () => new Set(store().nodes.map(({ id }) => id));
const nameOf = (id: string) => `Name ${id}`;

/** Each way back, up to the first Request on it */
function frontOf(id: string, at = wires()): string[] {
  return [
    ...new Set(
      at
        .filter(({ to }) => to === id)
        .flatMap(({ from }) => (isRequest(from) ? [from] : frontOf(from, at)))
    ),
  ];
}

const isFollowing = (id: string) => {
  const node = store().nodes.find(one => one.id === id);
  return node?.kind === 'request.http' && node.options.after === true;
};

/** A name in its text that no wire gives, as after the node in front was deleted */
function lackingIn(id: string): string | undefined {
  const { nodes, edges } = store();
  const node = nodes.find(one => one.id === id);
  if (node?.kind !== 'request.http') return undefined;
  const names = [...(node.headers[0]?.value ?? '').matchAll(/{{(\w+)}}/g)].map(([, name]) => name);
  const isWired = (port: string) => edges.some(({ to }) => to.node === id && to.port === port);
  return names.find(name => !isWired(templatePortId(name)));
}

class Model {
  presses: ModelPress[] = [];
  /** By each Request, what its node says of the last press that didn't send it */
  notSent = new Map<string, NotSent>();
  /** How many went after another one */
  followed = 0;

  isBusy = (id: string) =>
    this.presses.some(({ steps, pressed }) => {
      const state = steps.get(id)?.state;
      return pressed === id || state === 'waiting' || state === 'going';
    });

  press(pressed: string, kind: RequestPress.PressKind): void {
    if (this.isBusy(pressed) || (kind !== 'start' && lackingIn(pressed))) return;
    const requests = store().nodes.flatMap(({ id }) => (isRequest(id) ? id : []));
    const all = new Set([pressed]);
    for (let size = 0; size < all.size; ) {
      size = all.size;
      if (kind === 'start') for (const id of [...all]) frontOf(id).forEach(one => all.add(one));
      if (kind !== 'send') continue;
      for (const id of requests)
        if (isFollowing(id) && !this.isBusy(id) && frontOf(id).some(one => all.has(one)))
          all.add(id);
    }
    if (kind === 'start' && [...all].some(this.isBusy)) return;
    const steps = new Map<string, ModelStep>();
    for (const id of all) {
      const waitsFor = id === pressed && kind === 'send' ? [] : frontOf(id).filter(o => all.has(o));
      steps.set(id, { state: 'waiting', waitsFor });
      this.notSent.delete(id);
    }
    this.presses.push({ pressed, kind, steps });
    this.go();
  }

  /** Those whose turn it is go; those that have none any more stop */
  go(): void {
    for (let isChanged = true; isChanged; ) {
      isChanged = false;
      for (const one of this.presses)
        for (const [id, step] of one.steps)
          if (step.state === 'waiting' && this.turn(one, id, step)) isChanged = true;
    }
    this.presses = this.presses.filter(({ steps }) =>
      [...steps.values()].some(({ state }) => state === 'waiting' || state === 'going')
    );
  }

  private turn({ pressed, kind, steps }: ModelPress, id: string, step: ModelStep): boolean {
    const front = here().has(id) ? frontOf(id).filter(one => steps.has(one)) : [];
    const waits = front.length ? front : step.waitsFor;
    const failed = store()
      .nodes.map(node => node.id)
      .find(one => front.includes(one) && steps.get(one)?.state === 'stopped');
    const isUnder = (one: string) => ['waiting', 'going'].includes(steps.get(one)?.state ?? '');
    if (!failed && waits.some(isUnder)) return false;
    let isPart = here().has(id);
    if (isPart && id !== pressed)
      isPart = kind === 'send' ? isFollowing(id) && front.length > 0 : isBefore(id, pressed);
    if (!isPart) this.stop(id, step, null);
    else if (failed) this.stop(id, step, steps.get(failed)?.because ?? null);
    else if (lackingIn(id)) {
      this.stop(id, step, { why: 'lack', lack: { kind: 'slot', name: lackingIn(id) ?? '' } });
      step.because = { why: 'notSent', name: nameOf(id) };
    } else {
      step.state = 'going';
      if (step.waitsFor.length) this.followed++;
    }
    return true;
  }

  stop(id: string, step: ModelStep, why: NotSent | null): void {
    step.state = 'stopped';
    step.because = why ?? { why: 'notSent', name: nameOf(id) };
    if (!why) return;
    this.notSent.set(id, why);
  }

  /** What the server, the user or a Cancel makes of one that is on its way */
  over(id: string, state: 'good' | 'stopped', because?: NotSent): void {
    for (const { steps } of this.presses) {
      const step = steps.get(id);
      if (step?.state === 'going') Object.assign(step, { state, because });
    }
    this.go();
  }

  cancel(id: string): void {
    const because = (one: string): NotSent => ({ why: 'cancelled', name: nameOf(one) });
    for (const { steps, pressed } of this.presses) {
      const own = steps.get(id);
      if (pressed !== id && own?.state !== 'waiting' && own?.state !== 'going') continue;
      for (const [one, step] of steps)
        if ((one === id || pressed === id) && ['waiting', 'going'].includes(step.state))
          Object.assign(step, { state: 'stopped', because: because(one) });
      break;
    }
    this.go();
  }

  otherSheet(): void {
    for (const { steps } of this.presses)
      for (const [id, step] of steps)
        if (step.state === 'waiting') this.stop(id, step, { why: 'sheet' });
    this.go();
  }
}

function isBefore(id: string, pressed: string): boolean {
  return frontOf(pressed).some(one => one === id || isBefore(id, one));
}

// ---- the run ------------------------------------------------------------------------------------

/** Nodes in a row, each with wires from some before it: Requests, and Templates between them */
function randomSheet(rng: Rng) {
  const nodes: Fields[] = [];
  const edges: unknown[] = [];
  const count = 4 + rng.int(8);
  for (let i = 0; i < count; i++) {
    const isOne = i === 0 || rng.next() < 0.6;
    const id = `${isOne ? 'r' : 't'}${i}`;
    const from = SLOTS.filter(() => i > 0 && rng.next() < 0.45);
    for (const slot of from)
      edges.push({
        from: { node: String(rng.pick(nodes).id), port: 'out' },
        to: { node: id, port: templatePortId(slot) },
      });
    const text = from.map(name => `{{${name}}}`).join(' ');
    nodes.push(
      isOne
        ? {
            ...{ id, type: 'request.http', kindVersion: 1, ...xy, name: nameOf(id) },
            request: {
              ...newRequest(),
              address: SITE + id,
              headers: text ? [{ name: 'X-Of', value: text }] : [],
              options: { ...newRequest().options, ...(rng.next() < 0.8 && { after: true }) },
            },
          }
        : {
            ...{ id, type: 'op', opVersion: 1, ...xy },
            op: TEMPLATE_OP,
            params: { template: TEXT },
          }
    );
  }
  const manifest = sheetWith(nodes, edges);
  return { ...manifest, sheets: [...manifest.sheets, { ...sheetWith([]).sheets[0], id: 'other' }] };
}

interface Pending {
  status: number;
  arrive: () => void;
}

class Run {
  private readonly rng: Rng;
  readonly model = new Model();
  private readonly pending = new Map<string, Pending>();
  private readonly host: FakeRequests;
  private readonly presses: Promise<void>[] = [];
  /** Whether the host asks before each, as of a document from somebody else */
  private readonly isForeign: boolean;

  constructor(seed: number) {
    this.rng = new Rng(seed);
    this.isForeign = this.rng.next() < 0.3;
    mockOpen.length = 0;
    clearReplies();
    openInStores(randomSheet(this.rng));
    clearOwn();
    this.host = fakeRequests({
      nodeValue: () => ({ value: '' }),
      answer: ({ address }) => {
        const id = address.slice(SITE.length);
        // Once it's sent it can't be twice
        if (this.pending.has(id)) throw new Error(`${id} is sent twice`);
        const status = this.rng.weighted(STATUS);
        const until = new Promise<void>(arrive => this.pending.set(id, { status, arrive }));
        return status ? { status, until } : { error: { code: 'timeout' }, until };
      },
    });
    Object.assign(globalThis, this.host);
  }

  async start(): Promise<void> {
    if (this.isForeign) return;
    // All that it sends to is the user's: no question
    await this.host.bmRequests({
      op: 'allow',
      doc: 'doc-newer',
      docPath: '',
      own: [{ method: 'GET', address: [{ text: SITE }], secrets: [], files: [] }],
    });
  }

  /** On their way, as the page has it: with the server, or asked about */
  private look(at: string): void {
    const byNode = usePresses.getState().byNode;
    const states = (is: State) =>
      this.model.presses
        .flatMap(({ steps }) => [...steps].flatMap(([id, { state }]) => (state === is ? id : [])))
        .sort();
    const requests = store().nodes.flatMap(({ id }) => (isRequest(id) ? id : []));
    const pageGoing = [...new Set([...requests, ...states('going')])].filter(
      id => factsOf(id).sending
    );
    expect([at, pageGoing.sort()]).toEqual([at, states('going')]);
    const waiting = Object.keys(byNode).filter(id => byNode[id].waitsFor.length);
    expect([at, waiting.sort()]).toEqual([at, states('waiting')]);
    expect(mockOpen.length).toBeLessThanOrEqual(1);
    for (const id of requests)
      expect([at, id, factsOf(id).notSent]).toEqual([at, id, this.model.notSent.get(id)]);
  }

  private async after(at: string): Promise<void> {
    await settled();
    // A question comes before the server has it
    this.look(at);
  }

  private async arrive(id: string): Promise<void> {
    const one = this.pending.get(id);
    if (!one) return;
    this.pending.delete(id);
    const { status } = one;
    one.arrive();
    const name = nameOf(id);
    if (!status) this.model.over(id, 'stopped', { why: 'noReply', name });
    else if (status < 400) this.model.over(id, 'good');
    else this.model.over(id, 'stopped', { why: 'status', name, status });
    await this.after(`${id} answers ${status}`);
  }

  private async answer(): Promise<void> {
    const open = mockOpen.shift();
    if (!open) return;
    const asked = Object.keys(usePresses.getState().byNode).filter(
      id => factsOf(id).sending?.state === 'asking'
    );
    const choice = this.rng.pick<Choice>(['once', 'once', 'always', null]);
    const before = new Set(this.pending.keys());
    open(choice);
    await settled();
    if (!choice) {
      // The one that was asked about is as it was; which one it is, the page alone knows
      const [declined] = asked.filter(id => !factsOf(id).sending);
      this.model.over(declined, 'stopped', { why: 'notSent', name: nameOf(declined) });
    } else if (choice === 'always') {
      for (const id of asked) expect(this.pending.has(id)).toBe(true);
    } else expect([...this.pending.keys()].filter(id => !before.has(id))).toHaveLength(1);
    this.look(`the question: ${choice}`);
  }

  private async edit(): Promise<void> {
    const { rng } = this;
    const { nodes, edges } = store();
    const requests = nodes.filter(({ id }) => isRequest(id));
    const what = rng.pick(['after', 'after', 'unwire', 'wire', 'delete', 'move'] as const);
    if (what === 'after' && requests.length) {
      const { id } = rng.pick(requests);
      const on = !isFollowing(id);
      const node = nodes.find(one => one.id === id);
      if (node?.kind !== 'request.http') return;
      store().editRequest(id, { options: { ...node.options, after: on || undefined } });
    }
    const own = edges.filter(({ to }) => /^[rt]\d/.test(to.node));
    if (what === 'unwire' && own.length) {
      const edge = rng.pick(own);
      useSheetStore.setState({ edges: edges.filter(one => one !== edge) });
      // A text that names nothing any more would be a value that is missing
      const node = nodes.find(({ id }) => id === edge.to.node);
      if (node?.kind === 'request.http') {
        const slot = edge.to.port.slice(templatePortId('').length);
        const value = node.headers[0]?.value.replace(`{{${slot}}}`, 'x') ?? '';
        store().editRequest(node.id, { headers: [{ name: 'X-Of', value }] });
      }
    }
    if (what === 'wire' && requests.length > 1) {
      const place = (id: string) => Number(id.slice(1));
      const [from, to] = [rng.pick(requests).id, rng.pick(requests).id];
      const port = templatePortId(`n${edges.length}`);
      const node = nodes.find(({ id }) => id === to);
      if (place(from) < place(to) && node?.kind === 'request.http') {
        const value = `${node.headers[0]?.value ?? ''} {{n${edges.length}}}`;
        store().editRequest(to, { headers: [{ name: 'X-Of', value }] });
        const edge = { from: { node: from, port: 'out' }, to: { node: to, port } };
        useSheetStore.setState({ edges: [...store().edges, edge] });
      }
    }
    if (what === 'delete' && rng.next() < 0.3 && requests.length > 3) {
      const { id } = rng.pick(requests);
      // Nobody can under its question
      if (factsOf(id).sending?.state === 'asking') return;
      store().removeNodes([id]);
      if (factsOf(id).sending) {
        this.pending.delete(id);
        this.model.over(id, 'stopped', { why: 'cancelled', name: nameOf(id) });
      }
    }
    if (what === 'move' && requests.length) store().moveNode(rng.pick(requests).id, 10, 10);
    this.model.go();
    await this.after(what);
  }

  private async cancel(): Promise<void> {
    const ids = Object.keys(usePresses.getState().byNode);
    // Under a question nothing else is pressed
    if (!ids.length || mockOpen.length) return;
    const id = this.rng.pick(ids);
    cancelSend(id);
    this.model.cancel(id);
    await settled();
    for (const one of this.pending.keys()) if (!factsOf(one).sending) this.pending.delete(one);
    this.look(`cancel ${id}`);
  }

  private async press(): Promise<void> {
    const requests = store().nodes.flatMap(({ id }) => (isRequest(id) ? id : []));
    if (!requests.length || mockOpen.length) return;
    // The first ones have the most that follow
    const id = this.rng.pick(this.rng.next() < 0.5 ? requests.slice(0, 2) : requests);
    const kind = this.rng.weighted([
      ['send', 5],
      ['only', 1],
      ['start', 2],
    ] as const);
    this.presses.push(press(id, kind, window));
    this.model.press(id, kind);
    await this.after(`${kind} ${id}`);
  }

  private async otherSheet(): Promise<void> {
    if (mockOpen.length) return;
    const first = useSheetsStore.getState().activeId;
    useSheetsStore.getState().select('other');
    this.model.otherSheet();
    await settled();
    useSheetsStore.getState().select(first);
    await this.after('another sheet, and back');
  }

  async step(): Promise<void> {
    const what = this.rng.weighted([
      ['arrive', 12],
      ['press', 4],
      ['answer', 5],
      ['edit', 3],
      ['cancel', 1],
      ['otherSheet', 0.3],
    ] as const);
    if (what === 'arrive') {
      if (this.pending.size) await this.arrive(this.rng.pick([...this.pending.keys()]));
    } else await this[what]();
  }

  /** It ends, whatever came before */
  async end(): Promise<void> {
    for (let i = 0; this.pending.size || mockOpen.length; i++) {
      expect(i).toBeLessThan(200);
      await this.answer();
      const [id] = this.pending.keys();
      if (id) await this.arrive(id);
    }
    await Promise.all(this.presses);
    expect(usePresses.getState().byNode).toEqual({});
  }
}

async function run(seed: number): Promise<Run> {
  const one = new Run(seed);
  await one.start();
  for (let i = 0; i < STEPS; i++) await one.step();
  await one.end();
  return one;
}

beforeEach(() => {
  mockBroken = null;
  engineHas();
  useEngineStore.setState({ resultOf: () => ({}) as StripResult });
});
afterEach(() => void Reflect.deleteProperty(globalThis, 'bmRequests'));

it('sends each once, after those in front of it, and none after a failure', async () => {
  let followed = 0;
  for (let seed = 1; seed <= SEEDS; seed++)
    try {
      followed += (await run(seed)).model.followed;
    } catch (error) {
      throw new Error(`seed ${seed}: ${error instanceof Error ? error.stack : ''}`);
    }
  expect(followed).toBeGreaterThan(SEEDS);
});

it.each(['after a failure', 'before the second'] as const)(
  'control: one that goes %s is found',
  async broken => {
    mockBroken = broken;
    const runs = async () => {
      for (let seed = 1; seed <= SEEDS; seed++) await run(seed);
    };
    await expect(runs()).rejects.toThrow('toEqual');
  }
);
