/**
 * The secrets that BinEye keeps on this computer, as `bineye-cli` reads them
 * (src-bin/secrets/ReadStores.h): their names without a key or a question of the system's, and the
 * values of those that an option names. An agent's server has no way here
 */
import type { OpenDocument } from '../document';
import { say } from '../texts';
import { ValueRefusal } from './usage-error';

interface DeviceStore {
  at: number;
  /** The BinEye it's of: what is installed as usual, or a package with a data folder of its own */
  place: 'app' | 'store' | 'snap' | 'flatpak';
  state: 'ready' | 'damaged' | 'newer' | 'failed';
  by: 'system' | 'password';
  secrets: DeviceSecret[];
}

interface DeviceSecret {
  id: string;
  name: string;
  /** In BinEye, for this document */
  isAllowed: boolean;
}

/** What reading a store gives: its values by their names, or why there are none */
interface StoreAnswer {
  state?: string;
  error?: string;
  why?: string;
  values?: Record<string, string>;
}

/** A sentence about a secret that has no value */
export interface Lack {
  key: string;
  text: string;
}

const lackCalled = (
  key: `cli.secrets.device${
    | 'Damaged'
    | 'Newer'
    | 'Failed'
    | 'Locked'
    | 'NeedsPassword'
    | 'KeyLost'
    | 'Sandbox'
    | 'NoSystem'
    | 'NoService'
    | 'NoKeyring'
    | 'OverSsh'}`
): Lack => ({ key, text: say(key) });

const UNREADABLE = { damaged: 'Damaged', newer: 'Newer', failed: 'Failed' } as const;

/** Why a system keeps no keys, by its own word */
const NO_SYSTEM = [
  ['noService', 'NoService'],
  ['noKeyring', 'NoKeyring'],
  ['overSsh', 'OverSsh'],
] as const;

export class DeviceSecrets {
  private readonly stores: readonly DeviceStore[];

  constructor(path: string, { id }: Pick<OpenDocument, 'id'>) {
    const request = { op: 'list', doc: id, docPath: bineyeHost.absolutePath(path) };
    const found: { stores?: DeviceStore[] } = JSON.parse(
      bineyeHost.deviceSecrets(JSON.stringify(request))
    );
    this.stores = found.stores ?? [];
  }

  /** Whether the computer has a secret of this name, and whether the document may use it */
  has(name: string): 'allowed' | 'notAllowed' | null {
    const all = this.stores.flatMap(({ secrets }) => secrets.filter(one => one.name === name));
    if (!all.length) return null;
    return all.some(({ isAllowed }) => isAllowed) ? 'allowed' : 'notAllowed';
  }

  hasPassword(): boolean {
    return this.stores.some(({ by }) => by === 'password');
  }

  /** Why some of it can't be told: a store whose file can't be read */
  problem(): Lack | null {
    const states = this.stores.map(({ state }) => state);
    const unreadable = states.find(state => state !== 'ready');
    return unreadable ? lackCalled(`cli.secrets.device${UNREADABLE[unreadable]}`) : null;
  }

  /** What to know before these are asked for: a store that can't be read, or its master password */
  notesOn(names: readonly string[]): Lack[] {
    const problem = this.problem();
    const isLocked = this.stores.some(
      ({ by, secrets }) => by === 'password' && secrets.some(({ name }) => names.includes(name))
    );
    return [
      ...(problem ? [problem] : []),
      ...(isLocked ? [lackCalled('cli.secrets.deviceNeedsPassword')] : []),
    ];
  }

  /**
   * The values of these names: of the first store that has one, the app's own before a package's.
   * `named`: those the user named, which needn't be allowed. Throws a `ValueRefusal` for a wrong
   * master password
   */
  read(
    names: readonly string[],
    named: ReadonlySet<string>,
    password: string | undefined
  ): { values: Map<string, string>; lacks: Map<string, Lack> } {
    const values = new Map<string, string>();
    const lacks = new Map<string, Lack>();
    const wanted = new Map<DeviceStore, DeviceSecret[]>();
    for (const name of names) {
      const may = (one: DeviceSecret) => one.name === name && (named.has(name) || one.isAllowed);
      const store = this.stores.find(({ secrets }) => secrets.some(may));
      const secret = store?.secrets.find(may);
      if (store && secret) wanted.set(store, [...(wanted.get(store) ?? []), secret]);
    }
    for (const [store, secrets] of wanted) {
      const answer = readStore(store, secrets, password);
      for (const { name } of secrets) {
        if ('lack' in answer) lacks.set(name, answer.lack);
        else {
          const value = answer.values.get(name);
          // Without one it was deleted since the names were read
          if (value !== undefined) values.set(name, value);
        }
      }
    }
    return { values, lacks };
  }
}

function readStore(
  { at, by, place }: DeviceStore,
  secrets: readonly DeviceSecret[],
  password: string | undefined
): { values: ReadonlyMap<string, string> } | { lack: Lack } {
  // Only the app itself is given the key of its sandbox
  if (by === 'system' && (place === 'snap' || place === 'flatpak'))
    return { lack: lackCalled('cli.secrets.deviceSandbox') };
  if (by === 'password' && password === undefined)
    return { lack: lackCalled('cli.secrets.deviceNeedsPassword') };
  const request = {
    ...{ op: 'read', at, ids: secrets.map(({ id }) => id) },
    ...(by === 'password' ? { password } : {}),
  };
  const answer: StoreAnswer = JSON.parse(bineyeHost.deviceSecrets(JSON.stringify(request)));
  const { state, error, why = '', values } = answer;
  if (error === 'wrongPassword') {
    const key = 'cli.secrets.deviceWrongPassword';
    throw new ValueRefusal(key, say(key));
  }
  if (state === 'ready' && values) return { values: new Map(Object.entries(values)) };
  return { lack: lackCalled(`cli.secrets.device${lackOf(state, why)}`) };
}

function lackOf(state: string | undefined, why: string) {
  if (state === 'locked') return 'Locked';
  if (state === 'keyLost') return 'KeyLost';
  if (state === 'damaged' || state === 'newer') return UNREADABLE[state];
  if (state !== 'noSystem') return 'Failed';
  const found = NO_SYSTEM.find(([word]) => word === why);
  return found ? found[1] : 'NoSystem';
}
