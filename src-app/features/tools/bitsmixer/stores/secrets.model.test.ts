import '@i18n';
import type { DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { placedCopies } from '@shared/tools/bitsmixer/edit/copy-nodes';
import type { SecretNode } from '@shared/tools/bitsmixer/projection/sheet';
import { applyHistory, flushHistory, historyContentNow, resetHistory } from './history';
import { nameNode } from './node-name';
import { Rng } from './rng-test-utils';
import {
  clearSecrets,
  documentSecrets,
  forgetSecret,
  keepDocumentSecret,
  openDocumentSecrets,
  sealedDocumentSecrets,
  secretOf,
  setSecret,
  setDeviceReader,
  setSecretsReader,
  takeDeviceSecrets,
  takeDocumentSecrets,
  takeOutOfDocument,
  takeSecretsFile,
  untieFromDocument,
  untypeSecret,
  useSecrets,
  type DeviceNote,
  type DocumentNote,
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
 * The secrets kept on this device are beside them too, for all documents, where the host keeps any.
 * This window and others change them; what another one did is seen with the focus. The document has
 * those alone that it may use, by their ids: one deleted and made again under its name isn't one.
 *
 * The document keeps some itself, with a password. Locked, it has them by their names; from when
 * it's unlocked each is its node's, as a typed one is, and one that no node had by then waits for a
 * node with its name. A Save writes what the nodes have; locked, it writes what there was.
 */

const SEQUENCES = Number(process.env.SECRETS_MODEL_SEQUENCES ?? 250);
const FIRST = Number(process.env.SECRETS_MODEL_FIRST ?? 1);
const EVENTS = 60;
const NAMES = ['A', 'B', 'C', 'D'];
const TABS = ['sheet-1', 'sheet-2'];

const sheet = useSheetStore.getState;
const sheets = useSheetsStore.getState;
const active = () => sheets().activeId;

interface Secret {
  value?: string;
  /** The one the document keeps for it */
  doc?: string;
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
  /** False on the web, which never reads any of it */
  hasDevice = true;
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
  /** What the document's block has, by name */
  block = new Map<string, string>();
  isDocLocked = false;
  /** Unlocked with these, whose names no node has had since */
  waiting = new Map<string, string>();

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
  /** Those that wait go to the nodes that have their names */
  place(): void {
    for (const { name, secret } of this.now)
      if (secret.doc === undefined && this.waiting.has(name)) {
        secret.doc = this.waiting.get(name);
        this.waiting.delete(name);
      }
  }
  unlock(): void {
    if (!this.isDocLocked) return;
    this.isDocLocked = false;
    this.waiting = new Map(this.block);
    this.place();
  }
  /** What a Save writes */
  get kept(): Map<string, string> {
    if (this.isDocLocked) return this.block;
    return new Map(
      this.now.flatMap(({ name, secret }) => (secret.doc === undefined ? [] : [[name, secret.doc]]))
    );
  }
  /** One that the document had for it is as a typed one, unless another comes before it */
  untie(secret: Secret, name?: string): void {
    const { doc } = secret;
    const node = this.now.find(n => n.name === name && n.secret === secret);
    const isFirst = !node || this.noteOf(node) === 'document';
    if (isFirst) secret.value ??= doc;
    delete secret.doc;
  }
  takeOut(name: string): void {
    const out = this.now.find(n => n.name === name)?.secret;
    if (out?.doc === undefined) return;
    const { doc } = out;
    this.untie(out, name);
    this.waiting.delete(name);
    const isLast = this.kept.size === 0;
    if (isLast) this.waiting.clear();
    const used = new Set(this.now.map(n => n.secret));
    for (const secret of this.secrets)
      if (!used.has(secret) && (isLast || secret.names.has(name) || secret.doc === doc))
        this.untie(secret);
  }
  documentNoteOf(node: ModelNode): DocumentNote | undefined {
    const { name, secret } = node;
    const used = this.valueOf(node);
    if (secret.doc !== undefined)
      return used === undefined || used === secret.doc ? 'open' : 'other';
    return this.isDocLocked && this.block.has(name) ? 'locked' : undefined;
  }
  valueOf(node: ModelNode): string | undefined {
    const { name, secret } = node;
    if (secret.value !== undefined) return secret.value;
    const inFile = this.readFor.has(name) ? this.read?.get(name) : undefined;
    if (typeof inFile === 'string' && inFile) return inFile;
    // Until the file is read, it may have another one, which comes first
    if (this.read && !this.readFor.has(name)) return undefined;
    const onDevice = this.deviceNoteOf(node);
    if (onDevice === 'ready') return this.seen?.device.get(name)?.value;
    return onDevice === 'reading' ? undefined : secret.doc;
  }
  noteOf(node: ModelNode): SecretNote | undefined {
    const { name, secret } = node;
    if (secret.value !== undefined) return 'typed';
    const inFile = this.read?.get(name);
    if (this.read && !this.readFor.has(name)) return 'reading';
    const isInFile = typeof inFile === 'string' && inFile !== '';
    if (!isInFile && this.deviceNoteOf(node) === 'ready') return 'device';
    if (!isInFile && secret.doc !== undefined && this.deviceNoteOf(node) !== 'reading')
      return 'document';
    if (!this.read) return undefined;
    if (inFile === undefined) return 'notInFile';
    if (typeof inFile !== 'string') return inFile;
    return inFile ? 'file' : 'empty';
  }
  secret(name: string, { value, doc }: Partial<Secret> = {}): Secret {
    const made: Secret = { names: new Set([name]), value, doc };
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
    if (!there && others.some(n => n.name === node.name)) secret = this.secret(name, node.secret);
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

const NOTHING = { values: {}, notes: {}, file: null, device: {}, document: {} };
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
  if (!model.hasDevice) return;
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
              document: useSecrets.getState().document[n.name],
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
  model.place();
  checkNow(model);
  const isNew = model.read !== null && [...model.names].some(name => !model.readFor.has(name));
  const { seen } = model;
  const isNewHere =
    model.hasDevice &&
    [...model.names].some(name => {
      if (!seen) return true;
      const kept = seen.device.get(name);
      return !!kept && !seen.isLocked && seen.allowed.has(kept.id) && !model.seenFor.has(name);
    });
  expect([isAsked, model.hasDevice && isDeviceAsked]).toEqual([isNew, isNewHere]);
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
    document: model.documentNoteOf(node),
  }));
  expect(real().sort(byPlace)).toEqual(expected.sort(byPlace));
  // What a deleted one had is nowhere to be asked for by a name
  const names = new Set(expected.map(n => n.name));
  expect(Object.keys(useSecrets.getState().values).filter(name => !names.has(name))).toEqual([]);
  expect(JSON.stringify(historyContentNow())).not.toMatch(/value-|file-|kept-/);
  if (!model.isDocLocked)
    expect(new Map(documentSecrets().map(({ name, value }) => [name, value]))).toEqual(model.kept);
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
/** *Keep in this document…*: a locked one is unlocked for it */
const keepInDocument = (model: Model, node: ModelNode) => {
  const value = model.valueOf(node);
  if (value === undefined) return;
  unlock(model);
  model.waiting.delete(node.name);
  node.secret.doc = value;
  if (node.secret.value === value) delete node.secret.value;
  keepDocumentSecret(node.name, value);
};
const unlock = (model: Model) => {
  if (!model.isDocLocked) return;
  model.unlock();
  openDocumentSecrets(model.block);
};
const takeOut = (model: Model, name: string) => {
  model.takeOut(name);
  takeOutOfDocument(name);
};
/** Saved, closed and opened again */
const openAgain = (model: Model) => {
  const { kept, now } = model;
  const read = allSheets();
  clearSecrets();
  takeDocumentSecrets(kept.size ? { state: 'locked', names: new Set(kept.keys()) } : null);
  // The nodes are others, as they are when a file is read
  sheets().loadAll(
    read.map(tab => ({ ...tab, nodes: tab.nodes.map(node => ({ ...node })) })),
    active()
  );
  resetHistory();
  isAsked = isDeviceAsked = false;
  const again = new Model();
  Object.assign(again, { disk: model.disk, device: model.device, ids: model.ids });
  const { allowed, isLocked, hasDevice } = model;
  Object.assign(again, { allowed, isLocked, hasDevice });
  again.block = kept;
  again.isDocLocked = kept.size > 0;
  const secrets = new Map([...model.names].map(name => [name, again.secret(name)]));
  again.states = [now.map(n => ({ ...n, secret: secrets.get(n.name) as Secret }))];
  readDevice(again);
  return again;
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
  expect(useSecrets.getState()).toEqual(NOTHING);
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
  const other = add(model, 'C');
  openDocumentSecrets(new Map([['Z', 'value-z']]));
  remove(model, other);
  remove(model, first);
  clearSecrets();
  applyHistory('undo');
  nameNode(first, 'Z');
  expect(secretOf('A')).toBeUndefined();
  expect(useSecrets.getState()).toEqual(NOTHING);
});

/** A document that keeps A, opened again with the node renamed while it's locked */
function renamedLocked() {
  let model = start();
  const node = add(model, 'A');
  type(model, 'A', 'value-a');
  keepInDocument(model, nodeOf(model, node));
  check(model);
  expect(useSecrets.getState().notes.A).toBe('document');
  model = openAgain(model);
  check(model);
  expect(useSecrets.getState().document.A).toBe('locked');
  rename(model, node, 'B');
  check(model);
  return { model, node };
}

it('a node renamed while the document is locked has no value, and has it by its old name', () => {
  const { model, node } = renamedLocked();
  expect(useSecrets.getState().document).toEqual({});
  unlock(model);
  check(model);
  expect(secretOf('B')).toBeUndefined();
  expect(documentSecrets()).toEqual([]);
  rename(model, node, 'A');
  check(model);
  expect(secretOf('A')).toBe('value-a');
  // Its own from now on
  rename(model, node, 'C');
  check(model);
  expect(documentSecrets()).toEqual([{ name: 'C', value: 'value-a', was: 'A' }]);
});

it('one that was left out comes back with the undo that brings its node', () => {
  const { model } = renamedLocked();
  unlock(model);
  move(model, -1);
  check(model);
  expect(documentSecrets()).toEqual([{ name: 'A', value: 'value-a' }]);
});

it('a value taken out is a typed one, unless another came before it', () => {
  const model = start();
  add(model, 'A');
  add(model, 'B');
  type(model, 'A', 'value-a');
  type(model, 'B', 'value-b');
  for (const node of model.now) keepInDocument(model, node);
  type(model, 'B', 'value-new');
  takeOut(model, 'A');
  takeOut(model, 'B');
  check(model);
  expect(useSecrets.getState()).toMatchObject({
    values: { A: 'value-a', B: 'value-new' },
    notes: { A: 'typed', B: 'typed' },
    document: {},
  });
});

it('the last one taken out leaves none that an undo could bring back into the document', () => {
  let model = start();
  add(model, 'A');
  const gone = add(model, 'B');
  add(model, 'C');
  for (const name of ['A', 'B', 'C']) type(model, name, `value-${name}`);
  for (const node of model.now) keepInDocument(model, node);
  model = openAgain(model);
  const waits = nodeOf(model, gone).id;
  remove(model, sheet().nodes[2].id);
  unlock(model);
  remove(model, waits);
  takeOut(model, 'A');
  check(model);
  for (let k = 0; k < 2; k++) {
    move(model, -1);
    check(model);
  }
  expect(documentSecrets()).toEqual([]);
  // One of a node is a typed one, and what no node had when it was unlocked is gone
  expect(useSecrets.getState().values).toEqual({ A: 'value-A', B: 'value-B' });
});

it('what the block has not is a typed one once the document can’t be sealed', () => {
  const model = start();
  add(model, 'A');
  const node = add(model, 'B');
  type(model, 'A', 'value-a');
  type(model, 'B', 'value-b');
  for (const one of model.now) keepInDocument(model, one);
  rename(model, node, 'C');
  untieFromDocument(name => name !== 'C');
  expect(useSecrets.getState().notes).toEqual({ A: 'document', C: 'typed' });
  expect(secretOf('C')).toBe('value-b');
});

it('read from its file again, a value that isn’t in it is a typed one, and the rest is locked', () => {
  const model = start();
  add(model, 'A');
  add(model, 'B');
  type(model, 'A', 'value-a');
  type(model, 'B', 'value-b');
  for (const one of model.now) keepInDocument(model, one);
  takeDocumentSecrets({ state: 'locked', names: new Set(['A']) });
  expect(useSecrets.getState()).toMatchObject({
    values: { B: 'value-b' },
    notes: { B: 'typed' },
    document: { A: 'locked' },
  });
});

it.each(['damaged', 'newer'] as const)('%s, it says so for every name it could have', state => {
  const model = start();
  add(model, 'A');
  add(model, 'B');
  takeDocumentSecrets({ state, names: new Set(['A']) });
  expect(useSecrets.getState().document).toEqual({ A: state });
  takeDocumentSecrets({ state, names: new Set() });
  expect(useSecrets.getState().document).toEqual({ A: state, B: state });
});

const DEVICE_STEPS = [
  ['keep', 2],
  ['allow', 2],
  ['leave', 1],
  ['settings', 2],
  ['settings delete', 1],
  ['other window', 2],
  ['other window deletes', 1],
] as const;

/** The places that each host has for a value, by what can be done with them */
const HOSTS = {
  'the desktop': [...DEVICE_STEPS, ['lock', 1], ['unlock', 2]],
  // No master password
  'VS Code': DEVICE_STEPS,
  'the web': [],
} as const;

it.each(Object.entries(HOSTS))(
  'any order of steps on two sheets, on %s: each node has its own value, or the one typed since',
  (host, ofHost) => {
    for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) {
      const rng = new Rng(seed);
      let model = start();
      model.hasDevice = host !== 'the web';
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
            ...ofHost,
            ['keep in document', 3],
            ['take out', 2],
            ['unlock document', 2],
            ['save', 1],
            ['open again', 1.5],
          ] as const);
          const node = here.length ? rng.pick(here) : null;
          const name = rng.pick(NAMES);
          log.push(`${what} ${node?.id ?? ''} ${name} on ${active()}`);
          if (what === 'add') add(model, name);
          else if (what === 'undo' && model.at > 0) move(model, -1);
          else if (what === 'redo' && model.at < model.states.length - 1) move(model, 1);
          else if (what === 'unlock document') unlock(model);
          else if (what === 'open again') model = openAgain(model);
          else if (what === 'save') {
            model.block = model.kept;
            if (!model.isDocLocked) sealedDocumentSecrets(documentSecrets());
          } else if (what === 'switch') sheets().select(TABS[1 - TABS.indexOf(active())]);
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
            else if (what === 'keep in document') keepInDocument(model, node);
            else if (what === 'take out') takeOut(model, node.name);
            else if (what === 'leave') {
              model.allowed.delete(model.device.get(node.name)?.id ?? '');
              readDevice(model);
            } else if (what === 'forget') {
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
  }
);
