/**
 * The document's variables against a plain model: seeded random edits on several sheets, with undo,
 * redo, and a save that is opened again. After each, every `{{name}}` of every sheet and every
 * output of a Variables node gives what the model works out, and the saved document is the model's.
 * So are the secrets that environments name: a value stays for as long as its name is there, in
 * whichever environment, never comes under another name, and is nowhere in what is saved.
 */
import '@i18n';
import type { BmGraph } from '@shared/tools/bitsmixer/client/types';
import { requestTextId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { templatePortId } from '@shared/tools/bitsmixer/projection/template';
import { createManifest } from '@shared/format/bitsmixer';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import {
  openInStores,
  savedFromStores,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { applyHistory, flushHistory } from './history';
import { Rng } from './rng-test-utils';
import { secretNamesInUse, secretOf, setSecret } from './secrets';
import { useSheetStore } from './sheet-store';
import { allSheets, useSheetsStore } from './sheets-store';
import { useSourceStore } from './source-store';
import * as variables from './variables';

const SEQUENCES = Number(process.env.VARIABLES_MODEL_SEQUENCES ?? 150);
const EDITS = 80;
const NAMES = ['root', 'proto', 'port', 'id', 'a', 'b'];
const BAD_NAMES = ['', '1a', 'a b', 'ά', 'x'.repeat(65)];
const TEXTS = ['localhost', 'https', '', '8080', '{{root}}', 'two\nlines'];
const SECRETS = ['TOKEN', 'STAGING_TOKEN', 'KEY'];
const LABELS = ['Servers', 'Local', 'Staging', 'Client 7', 'Blue'];

type Value = string | { secret: string };
interface End {
  node: string;
  port: string;
}
interface Group {
  id: string;
  name: string;
  picked: string;
  variables: { id: string; name: string }[];
  environments: { id: string; name: string; values: Record<string, Value> }[];
}
interface Node {
  kind: 'template' | 'request' | 'hex' | 'input' | 'variables';
  /** The names in its text, in their order: no wire follows one that is renamed */
  names: string[];
  wires: Record<string, End>;
  group?: string;
  environment?: string;
  /** What an Input gives */
  text?: string;
}
interface Model {
  groups: Group[];
  sheets: Record<string, Record<string, Node>>;
}

const inline = { kind: 'data', kindVersion: 1, mode: 'inline', form: 'text' } as const;
const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const environmentIn = (group: Group | undefined, id?: string) =>
  group?.environments.find(environment => environment.id === (id ?? group.picked));
const named = (model: Model, name: string) =>
  model.groups
    .flatMap(group => group.variables.map(variable => ({ group, variable })))
    .find(({ variable }) => variable.name === name);

/** What a value gives: of a secret its name, as its values here start with it */
const givenAs = (value?: Value): string | null =>
  typeof value === 'object' ? `secret ${value.secret}` : (value ?? null);
const secretNamesOf = ({ groups }: Model): Set<string> =>
  new Set(
    groups
      .flatMap(group => group.environments.flatMap(({ values }) => Object.values(values)))
      .flatMap(value => (typeof value === 'object' ? [value.secret] : []))
  );

/** What an end gives on a sheet, by the model; null for nothing */
function givenBy(model: Model, sheet: string, { node: id, port }: End): string | null {
  const node = model.sheets[sheet][id];
  if (node.kind === 'input') return node.text ?? '';
  const group = model.groups.find(one => one.id === node.group);
  return givenAs(environmentIn(group, node.environment)?.values[port]);
}

/** What each name of each node stands for, by the model */
function worked(model: Model) {
  return Object.fromEntries(
    Object.entries(model.sheets).map(([sheet, nodes]) => [
      sheet,
      Object.fromEntries(
        Object.entries(nodes).map(([id, node]) => {
          const into = node.kind === 'hex' ? ['in'] : node.names;
          const texts = into.map(name => {
            const wire = node.wires[name];
            if (wire) return [name, givenBy(model, sheet, wire)];
            const by = node.kind === 'hex' ? undefined : named(model, name);
            return [name, givenAs(by && environmentIn(by.group)?.values[by.variable.id])];
          });
          return [id, Object.fromEntries(texts) as Record<string, string | null>];
        })
      ),
    ])
  );
}

const textIn = (graph: BmGraph, to: string): string | null => {
  const from = graph.wires?.find(wire => wire.to === to)?.from;
  if (from === undefined) return null;
  const id = from.slice(0, from.lastIndexOf('.'));
  const node = graph.nodes[id];
  // An Input's bytes come into a text through an op that reads them
  if (node?.type === 'op') return textIn(graph, `${id}.in`);
  const value = node?.type === 'input' ? node.value : null;
  if (node?.type === 'input' && node.secret) {
    if (value && 'missing' in value) return `secret ${value.missing}`;
    const hex = value && 'hex' in value ? (value.hex ?? '') : '';
    return `secret ${Buffer.from(hex, 'hex').toString().split('#')[0]}`;
  }
  if (value && 'text' in value) return value.text ?? null;
  const bytes = value && 'hex' in value ? (value.hex ?? '') : '';
  return Buffer.from(bytes, 'hex').toString('utf8');
};

/** The same of the stores, from the graph that the engine gets */
function real(model: Model) {
  return Object.fromEntries(
    allSheets().map(sheet => {
      const graph = projectGraph(sheet);
      const nodes = sheet.nodes.map(({ id }) => {
        const { kind, names } = model.sheets[sheet.id][id];
        const into = kind === 'hex' ? ['in'] : names;
        const texts = into.map((name, i) => {
          if (kind === 'hex') return [name, textIn(graph, `${id}.in`)];
          // The engine's ports of a Template are its slots in their order
          const to =
            kind === 'request'
              ? `${requestTextId(id, templatePortId(name))}.slot1`
              : `${id}.slot${i + 1}`;
          return [name, textIn(graph, to)];
        });
        return [id, Object.fromEntries(texts) as Record<string, string | null>];
      });
      return [sheet.id, Object.fromEntries(nodes) as Record<string, unknown>];
    })
  );
}

class World {
  model: Model = { groups: [], sheets: { 'sheet-1': {} } };
  manifest: ManifestDoc = createManifest('doc-variables');
  undone: { model: Model; saved: string }[] = [];
  redone: { model: Model; saved: string }[] = [];
  log: string[] = [];
  /** The value of each secret that is named now, and how many were typed */
  held = new Map<string, string>();
  typed = 0;

  constructor(readonly rng: Rng) {
    openInStores(this.manifest);
    useSheetsStore.getState().add();
    useSheetsStore.getState().add();
    for (const { id } of useSheetsStore.getState().tabs) this.model.sheets[id] ??= {};
    this.saveAndOpen();
  }

  get sheet(): string {
    return useSheetsStore.getState().activeId;
  }
  get nodes(): Record<string, Node> {
    return this.model.sheets[this.sheet];
  }

  /** What is saved, but for which sheet is shown and how */
  saved(): string {
    const { activeSheet: _active, ...rest } = savedFromStores(this.manifest);
    void _active;
    return JSON.stringify(rest);
  }

  saveAndOpen(): void {
    this.manifest = savedFromStores(this.manifest);
    openInStores(this.manifest);
    [this.undone, this.redone] = [[], []];
    for (const [name, value] of this.held) setSecret(name, value);
  }

  /** One edit, in the stores and in the model: `change` is left out where it's refused */
  edit(text: string, make: () => void): void {
    this.log.push(text);
    const before = { model: copyOf(this.model), saved: this.saved() };
    make();
    flushHistory();
    if (JSON.stringify(before.model) === JSON.stringify(this.model)) {
      expect({ log: this.log, saved: this.saved() }).toEqual({
        log: this.log,
        saved: before.saved,
      });
      return;
    }
    this.undone.push(before);
    this.redone = [];
  }

  step(way: 'undo' | 'redo'): void {
    const [from, to] = way === 'undo' ? [this.undone, this.redone] : [this.redone, this.undone];
    const then = from.pop();
    if (!then) return;
    this.log.push(way);
    to.push({ model: this.model, saved: this.saved() });
    applyHistory(way);
    this.model = then.model;
    expect({ log: this.log, saved: this.saved() }).toEqual({ log: this.log, saved: then.saved });
  }

  typeSecret(): void {
    const names = [...secretNamesOf(this.model)];
    if (!names.length) return;
    const name = this.rng.pick(names);
    const value = `${name}#${++this.typed}`;
    this.log.push(`type ${value}`);
    setSecret(name, value);
    this.held.set(name, value);
  }

  /** An undo can bring back a name with the value it had then */
  checkSecrets(isStep: boolean): void {
    const names = secretNamesOf(this.model);
    expect({ log: this.log, names: [...secretNamesInUse()].sort() }).toEqual({
      log: this.log,
      names: [...names].sort(),
    });
    for (const name of [...this.held.keys()]) if (!names.has(name)) this.held.delete(name);
    for (const name of names) {
      const [is, was] = [secretOf(name), this.held.get(name)];
      const isBack = isStep && was === undefined && !!is?.startsWith(`${name}#`);
      if (!isBack) expect({ log: this.log, name, is }).toEqual({ log: this.log, name, is: was });
      if (is !== undefined) this.held.set(name, is);
    }
    expect(this.saved()).not.toContain('#');
  }

  check(): void {
    expect({ log: this.log, gives: real(this.model) }).toEqual({
      log: this.log,
      gives: worked(this.model),
    });
    const { groups } = this.model;
    const saved = savedFromStores(this.manifest).variables;
    expect({ log: this.log, saved }).toEqual({
      log: this.log,
      saved: groups.length ? { version: 1, groups } : undefined,
    });
  }

  label(): string {
    return this.rng.pick(LABELS);
  }
  group(): Group | undefined {
    return this.model.groups.length ? this.rng.pick(this.model.groups) : undefined;
  }

  addNode(): void {
    const { rng } = this;
    const at = { x: rng.int(900), y: rng.int(900) };
    const sheet = useSheetStore.getState();
    const group = this.group();
    const kind = rng.pick<Node['kind']>(['template', 'request', 'hex', 'input', 'variables']);
    const names = NAMES.filter(() => rng.int(5) < 2);
    const text = names.map(name => `{{${name}}}`).join('/');
    const node: Node = { kind, names: [], wires: {} };
    this.edit(`add ${kind} ${text}`, () => {
      if (kind === 'variables') {
        if (!group) return;
        const held = variables.variablesNow().groups.find(({ id }) => id === group.id);
        if (!held) throw new Error('no group');
        const environment = rng.int(2) ? rng.pick(group.environments).id : undefined;
        const id = sheet.addNode({ kind, group: held, environment }, at);
        this.nodes[id] = { ...node, group: group.id, ...(environment ? { environment } : {}) };
      } else if (kind === 'request') {
        const id = sheet.addNode({ kind: 'request.http' }, at);
        sheet.editRequest(id, { address: `https://host/${text}` });
        this.nodes[id] = { ...node, names };
      } else if (kind === 'input') {
        const id = sheet.addNode({ kind }, at);
        const added = useSheetStore.getState().nodes.find(one => one.id === id);
        if (added?.kind !== 'input' || !added.source) throw new Error('no Input');
        useSourceStore.getState().put(added.source, {
          ref: { ...inline, id: added.source, value: id },
          state: 'ready',
          value: { hex: Buffer.from(id).toString('hex') },
          size: id.length,
        });
        this.nodes[id] = { ...node, text: id };
      } else {
        const op = kind === 'hex' ? 'encode.hex.encode' : 'text.template.fill';
        const id = sheet.addNode({ kind: 'op', op }, at);
        if (kind === 'template') {
          sheet.setParam(id, 'syntax', 'mustache');
          sheet.setParam(id, 'template', text);
        }
        this.nodes[id] = { ...node, names: kind === 'template' ? names : [] };
      }
    });
  }

  wire(): void {
    const { rng, nodes } = this;
    const froms = Object.entries(nodes).flatMap(([id, node]): End[] => {
      if (node.kind === 'input') return [{ node: id, port: 'out' }];
      const group = this.model.groups.find(one => one.id === node.group);
      return (group?.variables ?? []).map(one => ({ node: id, port: one.id }));
    });
    const tos = Object.entries(nodes).flatMap(([id, node]) =>
      (node.kind === 'hex' ? ['in'] : node.names).map(name => ({ node: id, name }))
    );
    if (!froms.length || !tos.length) return;
    const [from, { node, name }] = [rng.pick(froms), rng.pick(tos)];
    const port = nodes[node].kind === 'hex' ? name : templatePortId(name);
    const sheet = useSheetStore.getState();
    if (nodes[node].wires[name] && rng.int(2))
      this.edit(`unwire ${node}.${name}`, () => {
        sheet.disconnect({ node, port });
        delete nodes[node].wires[name];
      });
    else
      this.edit(`wire ${from.node}.${from.port} to ${node}.${name}`, () => {
        expect(sheet.connect(from, { node, port })).toBe(true);
        nodes[node].wires[name] = from;
      });
  }

  removeNode(): void {
    const ids = Object.keys(this.nodes);
    if (!ids.length) return;
    const id = this.rng.pick(ids);
    this.edit(`remove ${id}`, () => {
      useSheetStore.getState().removeNodes([id]);
      removeFrom(this.nodes, other => other === id);
    });
  }

  changeGroup(): void {
    const { rng, model } = this;
    const group = this.group();
    if (!group || rng.int(8) === 0) {
      const [name, environment] = [this.label(), this.label()];
      this.edit(`new group ${name}`, () => {
        const made = variables.addGroup(name, environment);
        if (!('id' in made)) throw new Error(made.refused);
        const [first] = groupOf(made.id).environments;
        const names = model.groups.map(one => one.name);
        let free = name;
        for (let k = 2; names.includes(free); k++) free = `${name} ${k}`;
        model.groups.push({
          ...{ id: made.id, name: free, picked: first.id, variables: [] },
          environments: [{ id: first.id, name: environment, values: {} }],
        });
      });
      return;
    }
    const variable = group.variables.length ? rng.pick(group.variables) : undefined;
    const environment = rng.pick(group.environments);
    const at = { group: group.id, variable: variable?.id ?? '', environment: environment.id };
    const action = rng.weighted([
      ['addVariable', 6],
      ['renameVariable', 4],
      ['moveVariable', 1],
      ['removeVariable', 1],
      ['setValue', 8],
      ['nameSecret', 4],
      ['addEnvironment', 2],
      ['renameEnvironment', 1],
      ['removeEnvironment', 1],
      ['pickEnvironment', 4],
      ['fixNode', 2],
      ['renameGroup', 1],
      ['deleteGroup', 0.5],
    ] as const);
    const name = rng.int(8) ? rng.pick(NAMES) : rng.pick(BAD_NAMES);
    const isBad = BAD_NAMES.includes(name);
    const label = this.label();
    const secret = rng.pick(SECRETS);
    const isTaken = model.groups.some(g =>
      g.variables.some(v => v.name === name && v !== variable)
    );
    this.edit(`${action} ${JSON.stringify([at, name, label, secret])}`, () => {
      if (action === 'addVariable') {
        const clash = isTaken || variable?.name === name;
        const made = variables.addVariable(group.id, name);
        if (isBad || clash) expect(made).toEqual({ refused: isBad ? 'name' : 'taken' });
        else if ('id' in made) group.variables.push({ id: made.id, name });
        else throw new Error(made.refused);
      } else if (action === 'setValue' && variable) {
        const text = rng.int(5) ? rng.pick(TEXTS) : null;
        expect(variables.setValue(at, text)).toBeNull();
        if (text === null) delete environment.values[variable.id];
        else environment.values[variable.id] = text;
      } else if (action === 'nameSecret' && variable) {
        expect(variables.nameSecret(at, secret)).toBeNull();
        environment.values[variable.id] = { secret };
      } else if (action === 'renameVariable' && variable) {
        const refusal = variables.renameVariable(at, name);
        const was = variable.name;
        if (name === was) return void expect(refusal).toBeNull();
        if (isBad || isTaken) return void expect(refusal).toBe(isBad ? 'name' : 'taken');
        const texts = Object.values(model.sheets)
          .flatMap(nodes => Object.values(nodes))
          .filter(node => node.names.includes(was) && !node.wires[was]);
        if (texts.some(node => node.names.includes(name)))
          return void expect(refusal).toBe('inText');
        expect(refusal).toBeNull();
        variable.name = name;
        for (const node of texts) node.names = node.names.map(one => (one === was ? name : one));
      } else if (action === 'moveVariable' && variable) {
        const to = rng.int(group.variables.length + 1);
        expect(variables.moveVariable(at, to)).toBeNull();
        const others = group.variables.filter(one => one !== variable);
        others.splice(Math.min(to, others.length), 0, variable);
        group.variables = others;
      } else if (action === 'removeVariable' && variable) {
        expect(variables.removeVariable(at)).toBeNull();
        group.variables = group.variables.filter(one => one !== variable);
        for (const one of group.environments) delete one.values[variable.id];
        for (const nodes of Object.values(model.sheets))
          unwire(nodes, from => nodes[from.node].group === group.id && from.port === variable.id);
      } else if (action === 'addEnvironment') {
        const copied = rng.int(2) === 0;
        const made = copied
          ? variables.copyEnvironment(at, label)
          : variables.addEnvironment(group.id, label);
        if (group.environments.some(one => one.name === label))
          return void expect(made).toEqual({ refused: 'taken' });
        if (!('id' in made)) throw new Error(made.refused);
        const values = copied ? { ...environment.values } : {};
        const place = copied
          ? group.environments.indexOf(environment) + 1
          : group.environments.length;
        group.environments.splice(place, 0, { id: made.id, name: label, values });
      } else if (action === 'renameEnvironment') {
        const refusal = variables.renameEnvironment(at, label);
        if (group.environments.some(one => one !== environment && one.name === label))
          return void expect(refusal).toBe('taken');
        expect(refusal).toBeNull();
        environment.name = label;
      } else if (action === 'removeEnvironment') {
        const refusal = variables.removeEnvironment(at);
        if (group.environments.length === 1) return void expect(refusal).toBe('last');
        expect(refusal).toBeNull();
        const index = group.environments.indexOf(environment);
        group.environments = group.environments.filter(one => one !== environment);
        if (group.picked === environment.id)
          group.picked = group.environments[Math.max(0, index - 1)].id;
        for (const nodes of Object.values(model.sheets))
          for (const node of Object.values(nodes))
            if (node.environment === environment.id) delete node.environment;
      } else if (action === 'pickEnvironment') {
        expect(variables.pickEnvironment(at)).toBeNull();
        group.picked = environment.id;
      } else if (action === 'fixNode') {
        const shows = Object.entries(this.nodes).filter(([, node]) => node.group === group.id);
        if (!shows.length) return;
        const [id, node] = rng.pick(shows);
        const fixed = rng.int(3) ? environment.id : null;
        variables.fixNode(id, fixed);
        if (fixed === null) delete node.environment;
        else node.environment = fixed;
      } else if (action === 'renameGroup') {
        const refusal = variables.renameGroup(group.id, label);
        if (model.groups.some(one => one !== group && one.name === label))
          return void expect(refusal).toBe('taken');
        expect(refusal).toBeNull();
        group.name = label;
      } else if (action === 'deleteGroup') {
        expect(variables.deleteGroup(group.id)).toBeNull();
        model.groups = model.groups.filter(one => one !== group);
        for (const nodes of Object.values(model.sheets))
          removeFrom(nodes, id => nodes[id].group === group.id);
      }
    });
  }
}

const groupOf = (id: string) => {
  const group = variables.variablesNow().groups.find(one => one.id === id);
  if (!group) throw new Error('no group');
  return group;
};

function unwire(nodes: Record<string, Node>, isGone: (from: End) => boolean): void {
  for (const node of Object.values(nodes))
    for (const [name, from] of Object.entries(node.wires))
      if (isGone(from)) delete node.wires[name];
}

function removeFrom(nodes: Record<string, Node>, isGone: (id: string) => boolean): void {
  const gone = Object.keys(nodes).filter(isGone);
  unwire(nodes, from => gone.includes(from.node));
  for (const id of gone) delete nodes[id];
}

it('gives what the model gives, through undo, redo, a save and an open', () => {
  /** `both`: a name that a variable has, in a place with a wire */
  const seen = { byName: 0, byWire: 0, both: 0, undone: 0, secrets: 0 };
  for (let seed = 1; seed <= SEQUENCES; seed++) {
    const world = new World(new Rng(seed));
    world.log.push(`seed ${seed}`);
    for (let k = 0; k < EDITS; k++) {
      const { rng } = world;
      const what = rng.weighted([
        ['group', 10],
        ['node', 4],
        ['wire', 5],
        ['remove', 1],
        ['sheet', 3],
        ['secret', 2],
        ['undo', 4],
        ['redo', 3],
        ['open', 0.5],
      ] as const);
      if (what === 'group') world.changeGroup();
      else if (what === 'node') world.addNode();
      else if (what === 'wire') world.wire();
      else if (what === 'remove') world.removeNode();
      else if (what === 'sheet')
        useSheetsStore.getState().select(rng.pick(Object.keys(world.model.sheets)));
      else if (what === 'secret') world.typeSecret();
      else if (what === 'open') world.saveAndOpen();
      else world.step(what);
      world.check();
      world.checkSecrets(what === 'undo' || what === 'redo');
      seen.secrets += world.held.size;
      if (what === 'undo') seen.undone++;
      for (const nodes of Object.values(world.model.sheets))
        for (const node of Object.values(nodes)) {
          const known = node.names.filter(name => named(world.model, name));
          const both = known.filter(name => node.wires[name]).length;
          seen.both += both;
          seen.byName += known.length - both;
          seen.byWire += Object.keys(node.wires).length;
        }
    }
  }
  // Enough of each was made for the answers to say something
  expect(Object.entries(seen).filter(([, count]) => count < 4 * SEQUENCES)).toEqual([]);
}, 120_000);
