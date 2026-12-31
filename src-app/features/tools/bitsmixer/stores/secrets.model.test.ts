import '@i18n';
import type { DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { placedCopies } from '@shared/tools/bitsmixer/edit/copy-nodes';
import type { SecretNode } from '@shared/tools/bitsmixer/projection/sheet';
import { applyHistory, flushHistory, historyContentNow, resetHistory } from './history';
import { nameNode } from './node-name';
import { Rng } from './rng-test-utils';
import {
  clearSecrets,
  forgetSecret,
  secretOf,
  setSecret,
  setDeviceReader,
  setSecretsReader,
  takeDeviceSecrets,
  takeSecretsFile,
  untypeSecret,
  useSecrets,
  type DeviceNote,
  type SecretNote,
} from './secrets';
import { useSheetStore } from './sheet-store';
import { allSheets, useSheetsStore } from './sheets-store';

/**
 * A model test of whose value is whose. The sheets, their history and the secrets are driven in
 * seeded random orders beside a plain model, in which each state of the document says outright
 * which secret each node is. The real sheets have only the names.
 *
 * A `.env` file is beside them, which an editor changes at any time. BinEye reads it when it's
 * chosen, when the window has the focus again and when a name is asked for that it wasn't read for:
 * in the model a value of the file is there only from such a reading on, while its name is in use.
 *
 * The secrets kept on this device are beside them too, for all documents. This window and others
 * change them; what another one did is seen with the focus. The document has those alone that it
 * may use, by their ids: one deleted and made again under its name isn't one of them.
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

/** What an editor has written: a value, or the line of one that BinEye can't use */
type Says = string | { line: number; why: 'notRead' | 'fillsIn' };
type OnDisk = Map<string, Says>;

/** The secrets of this device, as their file has them. A master password locks each window apart */
interface Kept {
  id: string;
  value: string;
}
type OnDevice = Map<string, Kept>;

class Model {
  states: State[] = [[]];
  at = 0;
  secrets = new Set<Secret>();
  disk: OnDisk = new Map();
  /** What was read for each name since the file was chosen; null without a file */
  read: OnDisk | null = null;
  readFor = new Set<string>();
  device: OnDevice = new Map();
  allowed = new Set<string>();
  isLocked = false;
  /** What this window read of the device; null before it did */
  seen: { device: OnDevice; allowed: Set<string>; isLocked: boolean } | null = null;
  seenFor = new Set<string>();
  ids = 0;

  get now(): State {
    return this.states[this.at];
  }
  step(state: State): void {
    this.states = [...this.states.slice(0, this.at + 1), state];
    this.at++;
  }
  get names(): Set<string> {
    return new Set(this.now.map(n => n.name));
  }
  /** A name that no node has any more is forgotten, what the file had for it too */
  dropUnused(): void {
    const { names } = this;
    for (const read of [this.readFor, this.seenFor])
      for (const name of read) if (!names.has(name)) read.delete(name);
  }
  readFile(): void {
    this.read = new Map(this.disk);
    this.readFor = this.names;
  }
  giveUpFile(): void {
    this.read = null;
    this.readFor.clear();
  }
  readDevice(): void {
    this.seen = {
      device: new Map([...this.device].map(([name, kept]) => [name, { ...kept }])),
      allowed: new Set(this.allowed),
      isLocked: this.isLocked,
    };
    this.seenFor = this.names;
  }
  keep(name: string, value: string): void {
    const there = this.device.get(name);
    this.device.set(name, { id: there?.id ?? `id-${++this.ids}`, value });
  }
  deviceNoteOf({ name }: ModelNode): DeviceNote | undefined {
    const kept = this.seen?.device.get(name);
    if (!this.seen || !kept) return undefined;
    if (!this.seen.allowed.has(kept.id)) return 'offered';
    if (this.seen.isLocked) return 'locked';
    return this.seenFor.has(name) ? 'ready' : 'reading';
  }
  valueOf(node: ModelNode): string | undefined {
    const { name, secret } = node;
    if (secret.value !== undefined) return secret.value;
    const inFile = this.readFor.has(name) ? this.read?.get(name) : undefined;
    if (typeof inFile === 'string' && inFile) return inFile;
    // Until the file is read, it may have another one, which comes first
    if (this.read && !this.readFor.has(name)) return undefined;
    return this.deviceNoteOf(node) === 'ready' ? this.seen?.device.get(name)?.value : undefined;
  }
  noteOf(node: ModelNode): SecretNote | undefined {
    const { name, secret } = node;
    if (secret.value !== undefined) return 'typed';
    const inFile = this.read?.get(name);
    if (this.read && !this.readFor.has(name)) return 'reading';
    const isInFile = typeof inFile === 'string' && inFile !== '';
    if (!isInFile && this.deviceNoteOf(node) === 'ready') return 'device';
    if (!this.read) return undefined;
    if (inFile === undefined) return 'notInFile';
    if (typeof inFile !== 'string') return inFile;
    return inFile ? 'file' : 'empty';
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

const FILE = { name: '.env', path: 'C:\\work\\.env' };
/** The file as the page's reader gives it */
const readDisk = (model: Model) => {
  const values = new Map<string, string>();
  const refused: { name: string; line: number; why: 'notRead' | 'fillsIn' }[] = [];
  for (const [name, says] of model.disk)
    if (typeof says === 'string') values.set(name, says);
    else refused.push({ name, ...says });
  takeSecretsFile(FILE, { values, refused });
  model.readFile();
};
let isAsked = false;
let isDeviceAsked = false;
setSecretsReader(() => {
  isAsked = true;
});
setDeviceReader(() => {
  isDeviceAsked = true;
});
/** This device as the page's reader gives it: every name, and the values that are allowed */
const readDevice = (model: Model) => {
  const { device, allowed, isLocked } = model;
  takeDeviceSecrets({
    state: isLocked ? 'locked' : 'ready',
    ids: new Map([...device].map(([name, { id }]) => [name, id])),
    allowed: new Set(allowed),
    values: new Map(
      isLocked
        ? []
        : [...device].flatMap(([name, { id, value }]) => (allowed.has(id) ? [[name, value]] : []))
    ),
  });
  model.readDevice();
  isDeviceAsked = false;
};

function start(): Model {
  clearSecrets();
  sheets().loadAll(EMPTY, TABS[0]);
  resetHistory();
  // The sheets change one after the other, with the nodes of the document before
  isAsked = isDeviceAsked = false;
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
      n.kind === 'secret'
        ? [
            {
              tab,
              id: n.id,
              name: n.name,
              value: secretOf(n.name),
              note: useSecrets.getState().notes[n.name],
              device: useSecrets.getState().device[n.name],
            },
          ]
        : []
    )
  );
const byPlace = (a: { tab: string; id: string }, b: { tab: string; id: string }) =>
  `${a.tab}/${a.id}` < `${b.tab}/${b.id}` ? -1 : 1;

/** As it is before the file is read for a new name, and after it */
function check(model: Model): void {
  model.dropUnused();
  checkNow(model);
  const isNew = model.read !== null && [...model.names].some(name => !model.readFor.has(name));
  const { seen } = model;
  const isNewHere = [...model.names].some(name => {
    if (!seen) return true;
    const kept = seen.device.get(name);
    return !!kept && !seen.isLocked && seen.allowed.has(kept.id) && !model.seenFor.has(name);
  });
  expect([isAsked, isDeviceAsked]).toEqual([isNew, isNewHere]);
  isAsked = isDeviceAsked = false;
  if (isNewHere) {
    readDevice(model);
    checkNow(model);
  }
  if (!isNew) return;
  readDisk(model);
  checkNow(model);
}

function checkNow(model: Model): void {
  const expected = model.now.map(node => ({
    tab: node.tab,
    id: node.id,
    name: node.name,
    value: model.valueOf(node),
    note: model.noteOf(node),
    device: model.deviceNoteOf(node),
  }));
  expect(real().sort(byPlace)).toEqual(expected.sort(byPlace));
  // What a deleted one had is nowhere to be asked for by a name
  const names = new Set(expected.map(n => n.name));
  expect(Object.keys(useSecrets.getState().values).filter(name => !names.has(name))).toEqual([]);
  expect(JSON.stringify(historyContentNow())).not.toMatch(/value-|file-|kept-/);
}

const write = (model: Model, name: string, says: string) => {
  model.disk.set(name, says);
};
const giveUp = (model: Model) => {
  takeSecretsFile(null);
  model.giveUpFile();
};

/** *Keep on this device*, once the host has it: read again, and only then no typed one any more */
const keep = (model: Model, name: string) => {
  const secret = model.now.find(n => n.name === name)?.secret;
  if (secret?.value === undefined || model.isLocked) return;
  const { value } = secret;
  model.keep(name, value);
  model.allowed.add(model.device.get(name)?.id ?? '');
  readDevice(model);
  expect(secretOf(name)).toBe(value);
  untypeSecret(name, value);
  delete secret.value;
};
const allow = (model: Model, name: string) => {
  const kept = model.device.get(name);
  if (kept) model.allowed.add(kept.id);
  readDevice(model);
};

it('a kept value is there for its name alone, once this document may use it', () => {
  const model = start();
  model.keep('A', 'kept-a');
  model.keep('B', 'kept-b');
  const node = add(model, 'A');
  readDevice(model);
  check(model);
  expect(secretOf('A')).toBeUndefined();
  expect(useSecrets.getState().device.A).toBe('offered');
  allow(model, 'A');
  check(model);
  expect(secretOf('A')).toBe('kept-a');
  rename(model, node, 'B');
  check(model);
  expect(secretOf('B')).toBeUndefined();
  move(model, -1);
  check(model);
  expect(secretOf('A')).toBe('kept-a');
});

it('one deleted and made again under its name is asked for again', () => {
  const model = start();
  add(model, 'A');
  type(model, 'A', 'value-a');
  keep(model, 'A');
  check(model);
  expect(useSecrets.getState().notes.A).toBe('device');
  model.device.delete('A');
  model.keep('A', 'kept-new');
  readDevice(model);
  check(model);
  expect(secretOf('A')).toBeUndefined();
});

it('an undo brings back no value that was deleted on the device since', () => {
  const model = start();
  const node = add(model, 'A');
  type(model, 'A', 'value-a');
  keep(model, 'A');
  remove(model, node);
  model.device.delete('A');
  readDevice(model);
  move(model, -1);
  check(model);
  expect(secretOf('A')).toBeUndefined();
});

it('a value typed while another is being kept stays', () => {
  const model = start();
  add(model, 'A');
  type(model, 'A', 'value-a');
  model.keep('A', 'value-a');
  type(model, 'A', 'value-b');
  allow(model, 'A');
  untypeSecret('A', 'value-a');
  check(model);
  expect(secretOf('A')).toBe('value-b');
});

it('a typed value goes along to a name that the file has, and wins until it is forgotten', () => {
  const model = start();
  write(model, 'B', 'file-b');
  const node = add(model, 'A');
  readDisk(model);
  check(model);
  expect(useSecrets.getState().notes.A).toBe('notInFile');
  type(model, 'A', 'value-a');
  rename(model, node, 'B');
  check(model);
  expect(secretOf('B')).toBe('value-a');
  forgetSecret('B');
  model.forget('B');
  check(model);
  expect(secretOf('B')).toBe('file-b');
  move(model, -1);
  check(model);
  expect(secretOf('A')).toBeUndefined();
});

it('an undo after the file was given up brings nothing of it back', () => {
  const model = start();
  write(model, 'A', 'file-a');
  const node = add(model, 'A');
  readDisk(model);
  expect(secretOf('A')).toBe('file-a');
  remove(model, node);
  giveUp(model);
  move(model, -1);
  check(model);
  expect(secretOf('A')).toBeUndefined();
  expect(useSecrets.getState()).toEqual({ values: {}, notes: {}, file: null, device: {} });
});

it('a name that comes back has what the file has now, not what it had', () => {
  const model = start();
  write(model, 'A', 'file-a');
  const node = add(model, 'A');
  readDisk(model);
  readDevice(model);
  remove(model, node);
  check(model);
  write(model, 'A', 'file-new');
  move(model, -1);
  expect(secretOf('A')).toBeUndefined();
  check(model);
  expect(secretOf('A')).toBe('file-new');
});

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
  write(model, 'B', 'file-b');
  const first = add(model, 'A');
  add(model, 'B');
  readDisk(model);
  model.keep('B', 'kept-b');
  allow(model, 'B');
  type(model, 'A', 'value-a');
  remove(model, first);
  clearSecrets();
  applyHistory('undo');
  expect(secretOf('A')).toBeUndefined();
  expect(useSecrets.getState()).toEqual({ values: {}, notes: {}, file: null, device: {} });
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
          ['choose', 1],
          ['write', 3],
          ['focus', 2],
          ['give up', 0.3],
          ['keep', 2],
          ['allow', 2],
          ['leave', 1],
          ['lock', 1],
          ['unlock', 2],
          ['settings', 2],
          ['settings delete', 1],
          ['other window', 2],
          ['other window deletes', 1],
        ] as const);
        const node = here.length ? rng.pick(here) : null;
        const name = rng.pick(NAMES);
        log.push(`${what} ${node?.id ?? ''} ${name} on ${active()}`);
        if (what === 'add') add(model, name);
        else if (what === 'undo' && model.at > 0) move(model, -1);
        else if (what === 'redo' && model.at < model.states.length - 1) move(model, 1);
        else if (what === 'switch') sheets().select(TABS[1 - TABS.indexOf(active())]);
        else if (what === 'paste' && copied) paste(model, copied);
        else if (what === 'choose') readDisk(model);
        else if (what === 'focus') {
          readDevice(model);
          if (model.read) readDisk(model);
        } else if (what === 'lock' || what === 'unlock') {
          model.isLocked = what === 'lock';
          readDevice(model);
        } else if (what === 'settings' && !model.isLocked) {
          model.keep(name, `kept-${seed}-${event}`);
          readDevice(model);
        } else if (what === 'settings delete') {
          model.device.delete(name);
          readDevice(model);
        } else if (what === 'other window') model.keep(name, `kept-${seed}-${event}`);
        else if (what === 'other window deletes') model.device.delete(name);
        else if (what === 'give up') giveUp(model);
        else if (what === 'write') {
          const line = event + 1;
          const says = rng.weighted<Says | null>([
            [`file-${seed}-${event}`, 6],
            ['', 1],
            [{ line, why: 'fillsIn' }, 1],
            [{ line, why: 'notRead' }, 1],
            [null, 2],
          ]);
          if (says === null) model.disk.delete(name);
          else model.disk.set(name, says);
        } else if (node) {
          if (what === 'type') type(model, node.name, `value-${seed}-${event}`);
          else if (what === 'rename' && name !== node.name) rename(model, node.id, name);
          else if (what === 'delete') remove(model, node.id);
          else if (what === 'keep') keep(model, node.name);
          else if (what === 'allow') allow(model, node.name);
          else if (what === 'leave') {
            model.allowed.delete(model.device.get(node.name)?.id ?? '');
            readDevice(model);
          }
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
