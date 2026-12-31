import '@i18n';
import type { DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { placedCopies } from '@shared/tools/bitsmixer/edit/copy-nodes';
import type { SecretNode } from '@shared/tools/bitsmixer/projection/sheet';
import { applyHistory, flushHistory, historyContentNow, resetHistory } from './history';
import { nameNode } from './node-name';
import { Rng } from './rng-test-utils';
import { clearSecrets, forgetSecret, secretOf, setSecret, useSecrets } from './secrets';
import { useSheetStore } from './sheet-store';
import { allSheets, useSheetsStore } from './sheets-store';

/**
 * A model test of whose value is whose. The sheets, their history and the secrets are driven in
 * seeded random orders beside a plain model, in which each state of the document says outright
 * which secret each node is. The real sheets have only the names.
 */

const SEQUENCES = Number(process.env.SECRETS_MODEL_SEQUENCES ?? 400);
const FIRST = Number(process.env.SECRETS_MODEL_FIRST ?? 1);
const EVENTS = 60;
const NAMES = ['A', 'B', 'C', 'D'];
const TABS = ['sheet-1', 'sheet-2'];

const sheet = useSheetStore.getState;
const sheets = useSheetsStore.getState;
const active = () => sheets().activeId;

interface Secret {
  value?: string;
  /** Every name it has had: Forget asks for one by its name */
  names: Set<string>;
}
interface ModelNode {
  tab: string;
  id: string;
  name: string;
  secret: Secret;
}
type State = readonly ModelNode[];

class Model {
  states: State[] = [[]];
  at = 0;
  secrets = new Set<Secret>();

  get now(): State {
    return this.states[this.at];
  }
  step(state: State): void {
    this.states = [...this.states.slice(0, this.at + 1), state];
    this.at++;
  }
  secret(name: string, value?: string): Secret {
    const made: Secret = { names: new Set([name]), ...(value !== undefined && { value }) };
    this.secrets.add(made);
    return made;
  }
  add(tab: string, id: string, name: string): void {
    const same = this.now.find(n => n.name === name);
    this.step([...this.now, { tab, id, name, secret: same?.secret ?? this.secret(name) }]);
  }
  remove(node: ModelNode): void {
    this.step(this.now.filter(n => n !== node));
  }
  rename(node: ModelNode, name: string): void {
    const others = this.now.filter(n => n !== node);
    const there = others.find(n => n.name === name);
    let secret = there?.secret ?? node.secret;
    if (!there && others.some(n => n.name === node.name))
      secret = this.secret(name, node.secret.value);
    secret.names.add(name);
    this.step(this.now.map(n => (n === node ? { ...n, name, secret } : n)));
  }
  type(name: string, value: string): void {
    for (const n of this.now) if (n.name === name) n.secret.value = value;
  }
  forget(name: string): void {
    const used = new Set(this.now.map(n => n.secret));
    const gone = this.now.find(n => n.name === name)?.secret;
    const value = gone?.value;
    if (gone) delete gone.value;
    for (const secret of this.secrets)
      if (!used.has(secret) && (secret.names.has(name) || secret.value === value))
        delete secret.value;
  }
}

const EMPTY: DocSheet[] = TABS.map(id => ({
  id,
  displayName: id,
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  hideSpeedNotes: false,
  frames: [],
}));

function start(): Model {
  clearSecrets();
  sheets().loadAll(EMPTY, TABS[0]);
  resetHistory();
  return new Model();
}

const add = (model: Model, name: string): string => {
  const id = sheet().addNode({ kind: 'secret', name }, { x: 0, y: 0 });
  model.add(active(), id, name);
  flushHistory();
  return id;
};
const type = (model: Model, name: string, value: string) => {
  setSecret(name, value);
  model.type(name, value);
};
const nodeOf = (model: Model, id: string) => {
  const node = model.now.find(n => n.tab === active() && n.id === id);
  if (!node) throw new Error(`no ${id}`);
  return node;
};
const rename = (model: Model, id: string, name: string) => {
  expect(nameNode(id, name)).toBeNull();
  model.rename(nodeOf(model, id), name);
  flushHistory();
};
const remove = (model: Model, id: string) => {
  model.remove(nodeOf(model, id));
  sheet().removeNode(id);
  flushHistory();
};
const move = (model: Model, by: 1 | -1) => {
  applyHistory(by < 0 ? 'undo' : 'redo');
  model.at += by;
};
const paste = (model: Model, node: SecretNode) => {
  const { nodes, frames, nextId } = sheet();
  const placed = placedCopies(
    { nodes: [node], edges: [], frames: [] },
    { nodes, frames, nextId, by: { x: 9, y: 9 }, sourceOf: id => id, boundary: null }
  );
  if (!placed) throw new Error('not placed');
  sheet().addPlaced(placed, 'paste');
  model.add(active(), placed.nodes[0].id, node.name);
  flushHistory();
};

const real = () =>
  allSheets().flatMap(({ id: tab, nodes }) =>
    nodes.flatMap(n =>
      n.kind === 'secret' ? [{ tab, id: n.id, name: n.name, value: secretOf(n.name) }] : []
    )
  );
const byPlace = (a: { tab: string; id: string }, b: { tab: string; id: string }) =>
  `${a.tab}/${a.id}` < `${b.tab}/${b.id}` ? -1 : 1;

function check(model: Model): void {
  const expected = model.now.map(({ tab, id, name, secret }) => ({
    tab,
    id,
    name,
    value: secret.value,
  }));
  expect(real().sort(byPlace)).toEqual(expected.sort(byPlace));
  // What a deleted one had is nowhere to be asked for by a name
  const names = new Set(expected.map(n => n.name));
  expect(Object.keys(useSecrets.getState().values).filter(name => !names.has(name))).toEqual([]);
  expect(JSON.stringify(historyContentNow())).not.toContain('value-');
}

it('two renames and two undos: each node has its own again', () => {
  const model = start();
  const first = add(model, 'A');
  add(model, 'B');
  type(model, 'A', 'value-a');
  type(model, 'B', 'value-b');
  rename(model, first, 'B');
  rename(model, first, 'C');
  move(model, -1);
  check(model);
  move(model, -1);
  check(model);
  expect(secretOf('A')).toBe('value-a');
});

it('a new Secret has nothing of a deleted one with its name, and the undo has it', () => {
  const model = start();
  const first = add(model, 'A');
  type(model, 'A', 'value-a');
  remove(model, first);
  add(model, 'A');
  check(model);
  expect(secretOf('A')).toBeUndefined();
  move(model, -1);
  move(model, -1);
  check(model);
  expect(secretOf('A')).toBe('value-a');
});

it('a deleted one keeps its value when another with a value takes its name', () => {
  const model = start();
  const first = add(model, 'A');
  const second = add(model, 'B');
  type(model, 'A', 'value-a');
  type(model, 'B', 'value-b');
  remove(model, first);
  rename(model, second, 'A');
  check(model);
  move(model, -1);
  move(model, -1);
  check(model);
});

it('a closed document has nothing left, and its undo steps bring nothing back', () => {
  const model = start();
  const first = add(model, 'A');
  type(model, 'A', 'value-a');
  remove(model, first);
  clearSecrets();
  applyHistory('undo');
  expect(secretOf('A')).toBeUndefined();
  expect(useSecrets.getState().values).toEqual({});
});

it('any order of steps on two sheets: each node has its own value, or the one typed since', () => {
  for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) {
    const rng = new Rng(seed);
    const model = start();
    const log: string[] = [];
    let copied: SecretNode | null = null;
    try {
      for (let event = 0; event < EVENTS; event++) {
        const here = model.now.filter(n => n.tab === active());
        const what = rng.weighted([
          ['add', 3],
          ['type', 4],
          ['rename', 5],
          ['delete', 2],
          ['undo', 5],
          ['redo', 3],
          ['forget', 1],
          ['copy', 1],
          ['paste', 1],
          ['switch', 2],
          ['move', 1],
        ] as const);
        const node = here.length ? rng.pick(here) : null;
        const name = rng.pick(NAMES);
        log.push(`${what} ${node?.id ?? ''} ${name} on ${active()}`);
        if (what === 'add') add(model, name);
        else if (what === 'undo' && model.at > 0) move(model, -1);
        else if (what === 'redo' && model.at < model.states.length - 1) move(model, 1);
        else if (what === 'switch') sheets().select(TABS[1 - TABS.indexOf(active())]);
        else if (what === 'paste' && copied) paste(model, copied);
        else if (node) {
          if (what === 'type') type(model, node.name, `value-${seed}-${event}`);
          else if (what === 'rename' && name !== node.name) rename(model, node.id, name);
          else if (what === 'delete') remove(model, node.id);
          else if (what === 'forget') {
            forgetSecret(node.name);
            model.forget(node.name);
          } else if (what === 'copy') {
            const found = sheet().nodes.find(n => n.id === node.id);
            if (found?.kind === 'secret') copied = found;
          } else if (what === 'move') {
            sheet().moveNode(node.id, event * 7 + 1, seed);
            flushHistory();
            model.step(model.now);
          }
        }
        check(model);
      }
    } catch (error) {
      throw new Error(`seed ${seed}:\n${log.join('\n')}\n${String(error)}`);
    }
  }
});
