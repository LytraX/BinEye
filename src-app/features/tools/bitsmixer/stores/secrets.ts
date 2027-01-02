/**
 * The values of the document's secrets: typed by the user, read from their `.env` file, kept on
 * this device, or kept in the document with a password, and in the document's part of the page only
 * here. They go with the document (`clearSecrets`) and with the page. Nothing else in the page keeps
 * one: the sheet, its history and what is saved have the name alone, and the engine gets the value
 * with its graph. Those kept in the document are saved encrypted (features/secrets/in-document.ts).
 *
 * What is typed for a secret comes first, then what the file has, then what the device keeps, then
 * what the document keeps. The file's and the device's are known by names alone, as they are
 * themselves: a node has what they have for the name it has now. One that is kept in the document is
 * its node's, as a typed one is, from when it's unlocked: until then the document has it by its name.
 *
 * A secret is known by what names it, its node or the value in an environment of the variables, and
 * not by the name, which others can have before and after it: the history puts the very objects of a
 * step back, so an undo gives each its own again.
 */
import { create } from 'zustand';
import { variableSecrets, type VariablesRead } from '@shared/format/bitsmixer/variables';
import type { BmUiNode, SecretNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { SecretOf } from '@shared/tools/bitsmixer/projection/secret';
import type { Dotenv, DotenvRefusal } from '@shared/utils/dotenv';

/** One secret, the same for all nodes and environments that have its name at a time */
interface Secret {
  /** The one typed for it */
  value?: string;
  /** The one the document keeps for it, once it's unlocked */
  inDocument?: string;
  /** The name it has in the document's block, which is another one once its node was renamed */
  sealedAs?: string;
  /** Every name it has had */
  names: Set<string>;
}

/** The nodes of each sheet, by its id, and the document's variables, which each has */
type Sheets = readonly {
  id: string;
  nodes: readonly BmUiNode[];
  variables?: VariablesRead;
}[];

/** What names a secret: a node, or the value of a variable in one environment */
interface Naming {
  is: object;
  name: string;
  /** Where it is in the document */
  at: string;
  isNode: boolean;
}

/** A line of the file that gives no value */
type RefusedLine = Pick<DotenvRefusal, 'line' | 'why'>;

/** The document's `.env` file on this device */
export interface SecretsFile {
  name: string;
  /** Where the host knows it: a browser gives none */
  path?: string;
  /** The page alone has it: nothing finds it again once the document is closed */
  isOnlyHeld?: boolean;
  /** Why it can't be read */
  problem?: SecretsFileProblem;
  /** Its first line that can't be read and names nothing */
  unreadLine?: number;
}

export type SecretsFileProblem =
  | 'gone'
  | 'locked'
  | 'denied'
  | 'notFile'
  | 'snapHidden'
  | 'tooLarge'
  | 'notUtf8'
  /** The browser lets the page read it only once the user says so again */
  | 'permission'
  /** A file the page alone has, which can't be read since it changed */
  | 'changed';

/** Why the secrets of this device can't be opened */
export type DeviceProblem = 'noSystem' | 'keyLost' | 'damaged' | 'newer' | 'failed';

/** What this device keeps, as this document may see it */
export interface DeviceSecrets {
  state: 'ready' | 'locked' | DeviceProblem;
  /** The id of each secret there is, by its name */
  ids: ReadonlyMap<string, string>;
  /** The ids of those this document may use, also of some that aren't there any more */
  allowed: ReadonlySet<string>;
  /** The values of those it may use, by name: none while they can't be opened */
  values: ReadonlyMap<string, string>;
}

/** What a document keeps, as it can be read without its password */
export interface DocumentSecrets {
  state: 'locked' | DocumentProblem;
  /** None where not even they can be read */
  names: ReadonlySet<string>;
}

/** Why the secrets kept in the document can't be opened */
export type DocumentProblem = 'damaged' | 'newer';

/** Where a secret's value is from, or why the file has none for it */
export type SecretNote =
  | 'typed'
  | 'file'
  | 'device'
  | 'document'
  | 'reading'
  | 'notInFile'
  | 'empty'
  | RefusedLine;

/** What the device has for a name. `offered`: it's there, and this document may not use it yet */
export type DeviceNote = 'ready' | 'reading' | 'offered' | 'locked' | DeviceProblem;

/** What the document has for a name. `other`: another value than the one that is used */
export type DocumentNote = 'open' | 'other' | 'locked' | DocumentProblem;

interface SecretsState {
  /** The values of the secrets that the sheets have now, by name */
  values: Readonly<Record<string, string>>;
  /** By name too; without a file only those with a value have one */
  notes: Readonly<Record<string, SecretNote>>;
  file: SecretsFile | null;
  /** By name, also where another value comes first; none for a name that the device doesn't have */
  device: Readonly<Record<string, DeviceNote>>;
  /** By name, also where another value comes first; none for a name that the document doesn't keep */
  document: Readonly<Record<string, DocumentNote>>;
}

export const useSecrets = create<SecretsState>(() => ({
  values: {},
  notes: {},
  file: null,
  device: {},
  document: {},
}));

/** Those that the sheets have now, by name */
let inUse: ReadonlyMap<string, Secret> = new Map();
/** Also those that only an undo or a redo brings back */
const all = new Set<Secret>();
/** `mark`: another one once the node has another secret, by a name in use or one of the file’s */
let ownOf = new WeakMap<object, { secret: Secret; mark: number }>();
let marks = 0;

/** What the file has, for the names in use alone */
const ofFile = new Map<string, string | RefusedLine | null>();
/** The names in use when the file was last read, or asked to be */
let askedFor: ReadonlySet<string> = new Set();
let askReader: () => void = () => undefined;

/** What the device has, its values for the names in use alone; null until it's read */
let device: DeviceSecrets | null = null;
/** The names in use when the device was last read, or asked to be */
let deviceAskedFor: ReadonlySet<string> = new Set();
let askDevice: () => void = () => undefined;

/** What the document keeps, while it's locked or can't be opened; null once it's open, or without any */
let closed: DocumentSecrets | null = null;
/** The values it was opened with whose names no node has had since, by name */
const unplaced = new Map<string, string>();

/** Asked for a reading of the file when a name comes into use that it wasn't read for */
export function setSecretsReader(read: () => void): void {
  askReader = read;
}

/** The same for the device, when it wasn't read yet or has a value for the name */
export function setDeviceReader(read: () => void): void {
  askDevice = read;
}

export const secretOf: SecretOf = name => useSecrets.getState().values[name];

/** Which secret a node or a value is: the same number while it stays the same one, whatever its name */
export const secretMark = (is: object): number | undefined => ownOf.get(is)?.mark;

function deviceNoteOf(name: string): DeviceNote | undefined {
  if (!device) return undefined;
  const { state, ids, allowed, values } = device;
  const isOpen = state === 'ready' || state === 'locked';
  const id = ids.get(name);
  // A file that can't be read doesn't say which names it has
  if (id === undefined)
    return state === 'failed' || (!isOpen && !ids.size && allowed.size) ? state : undefined;
  if (!allowed.has(id)) return isOpen ? 'offered' : undefined;
  if (state !== 'ready') return state;
  return values.has(name) ? 'ready' : 'reading';
}

function documentNoteOf(
  name: string,
  { inDocument }: Secret,
  used: string | undefined
): DocumentNote | undefined {
  if (inDocument !== undefined) return used === undefined || used === inDocument ? 'open' : 'other';
  if (!closed) return undefined;
  const { state, names } = closed;
  // One whose names can't be read may have any
  return names.has(name) || (state !== 'locked' && !names.size) ? state : undefined;
}

/** What the file says, unless the value is another's; undefined without a file and a value */
function noteOf(
  name: string,
  { value: typed, inDocument }: Secret,
  file: SecretsFile | null
): SecretNote | undefined {
  if (typed !== undefined) return 'typed';
  const said = file ? ofFile.get(name) : null;
  if (typeof said === 'string' && said) return 'file';
  // A file that is still being read may have a value, which comes before the device's
  if (said === undefined && !file?.problem) return 'reading';
  const onDevice = deviceNoteOf(name);
  if (onDevice === 'ready') return 'device';
  if (inDocument !== undefined && onDevice !== 'reading') return 'document';
  if (!file) return undefined;
  if (said === undefined) return 'reading';
  if (said === null) return 'notInFile';
  return typeof said === 'string' ? 'empty' : said;
}

function isSame(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every(name => a[name] === b[name]);
}

/** What the sheets have now, and what changed of it is told */
function publish(file = useSecrets.getState().file): void {
  const now = useSecrets.getState();
  const values: Record<string, string> = {};
  const notes: Record<string, SecretNote> = {};
  const deviceNotes: Record<string, DeviceNote> = {};
  const documentNotes: Record<string, DocumentNote> = {};
  for (const [name, secret] of inUse) {
    const onDevice = deviceNoteOf(name);
    if (onDevice) deviceNotes[name] = onDevice;
    const note = noteOf(name, secret, file);
    let found: string | RefusedLine | null | undefined;
    if (note === 'typed') found = secret.value;
    else if (note === 'document') found = secret.inDocument;
    else if (note === 'file') found = ofFile.get(name);
    else if (note === 'device') found = device?.values.get(name);
    if (note) notes[name] = note;
    if (typeof found === 'string') values[name] = found;
    const inDocument = documentNoteOf(name, secret, values[name]);
    if (inDocument) documentNotes[name] = inDocument;
  }
  const isValuesSame = isSame(values, now.values);
  if (
    isValuesSame &&
    file === now.file &&
    JSON.stringify([notes, deviceNotes, documentNotes]) ===
      JSON.stringify([now.notes, now.device, now.document])
  )
    return;
  useSecrets.setState({
    values: isValuesSame ? now.values : values,
    notes,
    file,
    device: deviceNotes,
    document: documentNotes,
  });
}

/**
 * The document's `.env` file, and what was read in it: of that only the names in use are kept.
 * Without a reading nothing is known of it, and `null` gives the file up
 */
export function takeSecretsFile(file: SecretsFile | null, read?: Dotenv): void {
  ofFile.clear();
  askedFor = new Set(file ? inUse.keys() : []);
  if (file && read)
    for (const name of inUse.keys()) {
      const refused = read.refused.filter(line => line.name === name).at(-1);
      ofFile.set(
        name,
        read.values.get(name) ?? (refused ? { line: refused.line, why: refused.why } : null)
      );
    }
  publish(file);
}

/** Whether the file has a value for a name, also where a typed one comes before it */
export const isInSecretsFile = (name: string): boolean => {
  const said = ofFile.get(name);
  return typeof said === 'string' && said !== '';
};

/** What this device keeps, read anew; of the values only those of the names in use are kept */
export function takeDeviceSecrets(read: DeviceSecrets | null): void {
  device = read && {
    ...read,
    values: new Map([...read.values].filter(([name]) => inUse.has(name))),
  };
  deviceAskedFor = new Set(read ? inUse.keys() : []);
  publish();
}

/** Whether the value of a name would be the device's without the one typed for it */
export const isOnDevice = (name: string): boolean =>
  !isInSecretsFile(name) && deviceNoteOf(name) === 'ready';

/** What no node names any more is dropped, and the device is read again for a name that is new */
function followDevice(): void {
  if (device) {
    const values = new Map([...device.values].filter(([name]) => inUse.has(name)));
    device = { ...device, values };
  }
  // Until the device was read, it may have any name
  const isNew = [...inUse.keys()].some(
    name => !deviceAskedFor.has(name) && (!device || deviceNoteOf(name) === 'reading')
  );
  deviceAskedFor = new Set(inUse.keys());
  if (isNew) askDevice();
}

/** What no node names any more is dropped, and the file is read again for a name that is new */
function followFile(): void {
  if (!useSecrets.getState().file) return;
  for (const name of ofFile.keys()) if (!inUse.has(name)) ofFile.delete(name);
  const isNew = [...inUse.keys()].some(name => !askedFor.has(name));
  askedFor = new Set(inUse.keys());
  if (isNew) askReader();
}

export function setSecret(name: string, value: string): void {
  const secret = inUse.get(name);
  if (!secret) return;
  secret.value = value;
  publish();
}

/** The value typed for a name, which *Keep on this device* takes */
export const typedSecret = (name: string): string | undefined => inUse.get(name)?.value;

/** What was typed is kept elsewhere now; another one typed since stays */
export function untypeSecret(name: string, kept: string): void {
  const secret = inUse.get(name);
  if (secret?.value !== kept) return;
  delete secret.value;
  publish();
}

/** Its value goes, and from what only an undo brings back, that of its name and any copy of it */
export function forgetSecret(name: string): void {
  const forgotten = inUse.get(name);
  const value = forgotten?.value;
  delete forgotten?.value;
  const used = new Set(inUse.values());
  for (const secret of all)
    if (!used.has(secret) && (secret.names.has(name) || secret.value === value))
      delete secret.value;
  publish();
}

// ---- kept in the document -------------------------------------------------------------------------

/**
 * What the document has kept until now is no more than a value that was typed for a secret: another
 * one that comes before it stays before it
 */
function onlyTyped(secret: Secret): void {
  const name = [...inUse].find(([, one]) => one === secret)?.[0];
  if (name === undefined || useSecrets.getState().notes[name] === 'document')
    secret.value ??= secret.inDocument;
  delete secret.inDocument;
}

/**
 * The document shown, and what it keeps; null when nothing. Also when it's read from its file again:
 * a value that this one doesn't keep, and that a step may bring back, is as a typed one then
 */
export function takeDocumentSecrets(read: DocumentSecrets | null): void {
  for (const secret of all) {
    if (secret.inDocument === undefined) continue;
    if ([...secret.names].some(name => read?.names.has(name))) delete secret.inDocument;
    else onlyTyped(secret);
  }
  unplaced.clear();
  closed = read;
  publish();
}

/** Those whose name a node has go to it, unless it has one already */
function placeOpened(): void {
  for (const [name, secret] of inUse) {
    if (secret.inDocument !== undefined || !unplaced.has(name)) continue;
    secret.inDocument = unplaced.get(name);
    secret.sealedAs = name;
    unplaced.delete(name);
  }
}

/** The document is unlocked, and these are the values it keeps */
export function openDocumentSecrets(values: ReadonlyMap<string, string>): void {
  closed = null;
  unplaced.clear();
  for (const [name, value] of values)
    if (inUse.get(name)?.inDocument === undefined) unplaced.set(name, value);
  placeOpened();
  publish();
}

/** Every name that a node or an environment has now, with a value or without */
export const secretNamesInUse = (): ReadonlySet<string> => new Set(inUse.keys());

/** A value that the document keeps. `was`: the name the block has it by, where it's another */
export interface DocumentSecret {
  name: string;
  value: string;
  was?: string;
}

/** What an unlocked document keeps now: nothing whose name no node has any more */
export const documentSecrets = (): DocumentSecret[] =>
  [...inUse].flatMap(([name, { inDocument: value, sealedAs }]) => {
    if (value === undefined) return [];
    const isRenamed = sealedAs !== undefined && sealedAs !== name;
    return [{ name, value, ...(isRenamed && { was: sealedAs }) }];
  });

/** The block has these now, by the names they were given with */
export function sealedDocumentSecrets(sealed: readonly DocumentSecret[]): void {
  for (const secret of all) delete secret.sealedAs;
  for (const { name, value } of sealed) {
    const secret = inUse.get(name);
    if (secret?.inDocument === value) secret.sealedAs = name;
  }
}

/** Kept in the document from now on. What was typed is no typed value any more, unless it's another */
export function keepDocumentSecret(name: string, value: string): void {
  closed = null;
  const secret = inUse.get(name);
  if (!secret) return;
  secret.inDocument = value;
  if (secret.value === value) delete secret.value;
  unplaced.delete(name);
  publish();
}

/**
 * It's kept in the document no more, nor what only an undo brings back of its name, or any copy of
 * it. The last one that a node has takes along all that is left: there is no password then
 */
export function takeOutOfDocument(name: string): void {
  const out = inUse.get(name);
  const value = out?.inDocument;
  if (!out || value === undefined) return;
  onlyTyped(out);
  unplaced.delete(name);
  const used = new Set(inUse.values());
  const isLast = !documentSecrets().length;
  if (isLast) unplaced.clear();
  for (const secret of all)
    if (
      !used.has(secret) &&
      secret.inDocument !== undefined &&
      (isLast || secret.names.has(name) || secret.inDocument === value)
    )
      onlyTyped(secret);
  publish();
}

/** The document can't be written with what `isKept` refuses: those are as typed ones */
export function untieFromDocument(isKept: (name: string, value: string) => boolean): void {
  for (const [name, secret] of inUse)
    if (secret.inDocument !== undefined && !isKept(name, secret.inDocument)) onlyTyped(secret);
  publish();
}

/** Whether the document has a value of its own for a name that no node had until now */
const isWaitingInDocument = (name: string): boolean =>
  unplaced.has(name) || !!closed?.names.has(name);

export function clearSecrets(): void {
  for (const secret of all) {
    delete secret.value;
    delete secret.inDocument;
  }
  all.clear();
  closed = null;
  unplaced.clear();
  inUse = new Map();
  ownOf = new WeakMap();
  device = null;
  deviceAskedFor = new Set();
  takeSecretsFile(null);
}

const NO_NODES: readonly SecretNode[] = [];
const secretNodes = new WeakMap<readonly BmUiNode[], readonly SecretNode[]>();

function secretsIn(nodes: readonly BmUiNode[]): readonly SecretNode[] {
  let secrets = secretNodes.get(nodes);
  if (!secrets) {
    secrets = nodes.filter(n => n.kind === 'secret');
    if (!secrets.length) secrets = NO_NODES;
    secretNodes.set(nodes, secrets);
  }
  return secrets;
}

function newSecret(like?: Secret): Secret {
  const { value, inDocument, sealedAs }: Partial<Secret> = like ?? {};
  const secret: Secret = { names: new Set(), value, inDocument, sealedAs };
  all.add(secret);
  return secret;
}

/** Every naming of a secret in the document: what no environment picked now gives is one too */
function namingsIn(sheets: Sheets): Naming[] {
  // Halfway through an edit one sheet has the variables as they were
  const all = new Set(sheets.map(({ variables }) => variables?.raw));
  return [
    ...sheets.flatMap(({ id, nodes }) =>
      secretsIn(nodes).map(is => ({ is, name: is.name, at: `${id}/${is.id}`, isNode: true }))
    ),
    ...[...all].flatMap(raw =>
      variableSecrets(raw).map(({ name, value: is, at }) => ({ is, name, at, isNode: false }))
    ),
  ];
}

/** Follows the document's secrets from one state of the sheets to the next */
export function secretsFollower(): (sheets: Sheets) => void {
  let before: Sheets = [];
  let was = new Map<string, Naming>();
  return sheets => {
    // Halfway through a switch the sheet to show has the nodes of the one shown until now
    if (sheets.some(({ id, nodes }) => before.some(b => b.id !== id && b.nodes === nodes))) return;
    before = sheets;
    const placed = namingsIn(sheets).map(node => {
      const old = was.get(node.at);
      // An environment that names another one isn't a rename: each has its own value
      return { node, old: node.isNode || old?.name === node.name ? old : undefined };
    });
    was = new Map(placed.map(({ node }) => [node.at, node]));
    if (!placed.length && !inUse.size) return;

    const now = new Map<string, Secret>();
    // Those with the name they had, or put back by an undo: a name that is there keeps its secret
    const others = placed.filter(({ node, old }) => {
      const own = ownOf.get(node.is) ?? (old?.name === node.name ? ownOf.get(old.is) : undefined);
      if (!own) return true;
      ownOf.set(node.is, own);
      if (!now.has(node.name)) now.set(node.name, own.secret);
      return false;
    });
    const taken = new Set(now.values());
    const hasFile = !!useSecrets.getState().file;
    const isElsewhere = (name: string) =>
      hasFile || !!device?.ids.has(name) || isWaitingInDocument(name);
    for (const { node, old } of others) {
      const last = old && ownOf.get(old.is);
      let secret = now.get(node.name);
      // Under another name the file, the device or the document has another value, so only a typed
      // one stays the same secret
      const isFound = isElsewhere(node.name) || (!!old && isElsewhere(old.name));
      const isKept = !secret && (!isFound || last?.secret.value !== undefined);
      const mark = last && isKept ? last.mark : ++marks;
      // A new name: the secret goes along, or a copy of it while another node still has it
      if (!secret) {
        const own = last?.secret;
        secret = own && !taken.has(own) ? own : newSecret(own);
        now.set(node.name, secret);
        taken.add(secret);
      }
      ownOf.set(node.is, { secret, mark });
    }
    for (const [name, secret] of now) secret.names.add(name);
    inUse = now;
    placeOpened();
    followFile();
    followDevice();
    publish();
  };
}
