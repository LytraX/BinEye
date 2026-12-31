/**
 * The values of the document's secrets: typed by the user, read from their `.env` file, or kept on
 * this device, and in the document's part of the page only here. They go with the document
 * (`clearSecrets`) and with the page. Nothing else in the page keeps one: the sheet, its history
 * and what is saved have the name alone, and the engine gets the value with its graph.
 *
 * What is typed for a secret comes first, then what the file has, then what the device keeps. The
 * last two are known by names alone, as they are themselves: a node has what they have for the name
 * it has now.
 *
 * A node's secret is known by the node itself, not by its name, which others can have before and
 * after it: the history puts the very nodes of a step back, so an undo gives each its own again.
 */
import { create } from 'zustand';
import type { BmUiNode, SecretNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { SecretOf } from '@shared/tools/bitsmixer/projection/secret';
import type { Dotenv, DotenvRefusal } from '@shared/utils/dotenv';

/** One secret, the same for all nodes that have its name at a time */
interface Secret {
  /** The one typed for it */
  value?: string;
  /** Every name it has had */
  names: Set<string>;
}

/** The nodes of each sheet, by its id */
type Sheets = readonly { id: string; nodes: readonly BmUiNode[] }[];

/** A line of the file that gives no value */
type RefusedLine = Pick<DotenvRefusal, 'line' | 'why'>;

/** The document's `.env` file on this device */
export interface SecretsFile {
  name: string;
  path: string;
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
  | 'notUtf8';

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

/** Where a secret's value is from, or why the file has none for it */
export type SecretNote =
  | 'typed'
  | 'file'
  | 'device'
  | 'reading'
  | 'notInFile'
  | 'empty'
  | RefusedLine;

/** What the device has for a name. `offered`: it's there, and this document may not use it yet */
export type DeviceNote = 'ready' | 'reading' | 'offered' | 'locked' | DeviceProblem;

interface SecretsState {
  /** The values of the secrets that the sheets have now, by name */
  values: Readonly<Record<string, string>>;
  /** By name too; without a file only those with a value have one */
  notes: Readonly<Record<string, SecretNote>>;
  file: SecretsFile | null;
  /** By name, also where another value comes first; none for a name that the device doesn't have */
  device: Readonly<Record<string, DeviceNote>>;
}

export const useSecrets = create<SecretsState>(() => ({
  values: {},
  notes: {},
  file: null,
  device: {},
}));

/** Those that the sheets have now, by name */
let inUse: ReadonlyMap<string, Secret> = new Map();
/** Also those that only an undo or a redo brings back */
const all = new Set<Secret>();
/** `mark`: another one once the node has another secret, by a name in use or one of the file’s */
let ownOf = new WeakMap<SecretNode, { secret: Secret; mark: number }>();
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

/** Asked for a reading of the file when a name comes into use that it wasn't read for */
export function setSecretsReader(read: () => void): void {
  askReader = read;
}

/** The same for the device, when it wasn't read yet or has a value for the name */
export function setDeviceReader(read: () => void): void {
  askDevice = read;
}

export const secretOf: SecretOf = name => useSecrets.getState().values[name];

/** Which secret a node is: the same number while it stays the same one, whatever its name */
export const secretMark = (node: SecretNode): number | undefined => ownOf.get(node)?.mark;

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

/** What the file says, unless the value is another's; undefined without a file and a value */
function noteOf(
  name: string,
  typed: string | undefined,
  file: SecretsFile | null
): SecretNote | undefined {
  if (typed !== undefined) return 'typed';
  const said = file ? ofFile.get(name) : null;
  if (typeof said === 'string' && said) return 'file';
  // A file that is still being read may have a value, which comes before the device's
  if (said === undefined && !file?.problem) return 'reading';
  if (deviceNoteOf(name) === 'ready') return 'device';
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
  for (const [name, { value }] of inUse) {
    const onDevice = deviceNoteOf(name);
    if (onDevice) deviceNotes[name] = onDevice;
    const note = noteOf(name, value, file);
    if (!note) continue;
    notes[name] = note;
    let found: string | RefusedLine | null | undefined;
    if (note === 'typed') found = value;
    else if (note === 'file') found = ofFile.get(name);
    else if (note === 'device') found = device?.values.get(name);
    if (typeof found === 'string') values[name] = found;
  }
  const isValuesSame = isSame(values, now.values);
  if (
    isValuesSame &&
    file === now.file &&
    JSON.stringify([notes, deviceNotes]) === JSON.stringify([now.notes, now.device])
  )
    return;
  useSecrets.setState({
    values: isValuesSame ? now.values : values,
    notes,
    file,
    device: deviceNotes,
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

export function clearSecrets(): void {
  for (const secret of all) delete secret.value;
  all.clear();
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

function newSecret(value?: string): Secret {
  const secret: Secret = { names: new Set(), value };
  all.add(secret);
  return secret;
}

/** Follows the secrets' nodes from one state of the sheets to the next */
export function secretsFollower(): (sheets: Sheets) => void {
  let before: Sheets = [];
  return sheets => {
    // Halfway through a switch the sheet to show has the nodes of the one shown until now
    if (sheets.some(({ id, nodes }) => before.some(b => b.id !== id && b.nodes === nodes))) return;
    const was = new Map(
      before.flatMap(({ id, nodes }) => secretsIn(nodes).map(n => [`${id}/${n.id}`, n] as const))
    );
    before = sheets;
    const placed = sheets.flatMap(({ id, nodes }) =>
      secretsIn(nodes).map(node => ({ node, old: was.get(`${id}/${node.id}`) }))
    );
    if (!placed.length && !inUse.size) return;

    const now = new Map<string, Secret>();
    // Those with the name they had, or put back by an undo: a name that is there keeps its secret
    const others = placed.filter(({ node, old }) => {
      const own = ownOf.get(node) ?? (old?.name === node.name ? ownOf.get(old) : undefined);
      if (!own) return true;
      ownOf.set(node, own);
      if (!now.has(node.name)) now.set(node.name, own.secret);
      return false;
    });
    const taken = new Set(now.values());
    const hasFile = !!useSecrets.getState().file;
    const isElsewhere = (name: string) => hasFile || !!device?.ids.has(name);
    for (const { node, old } of others) {
      const last = old && ownOf.get(old);
      let secret = now.get(node.name);
      // Under another name the file or the device has another value, so only a typed one stays the
      // same secret
      const isFound = isElsewhere(node.name) || (!!old && isElsewhere(old.name));
      const isKept = !secret && (!isFound || last?.secret.value !== undefined);
      const mark = last && isKept ? last.mark : ++marks;
      // A new name: the secret goes along, or a copy of it while another node still has it
      if (!secret) {
        const own = last?.secret;
        secret = own && !taken.has(own) ? own : newSecret(own?.value);
        now.set(node.name, secret);
        taken.add(secret);
      }
      ownOf.set(node, { secret, mark });
    }
    for (const [name, secret] of now) secret.names.add(name);
    inUse = now;
    followFile();
    followDevice();
    publish();
  };
}
