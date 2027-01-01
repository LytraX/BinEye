/**
 * The secrets kept on this device, in VS Code's own store for secrets (HOST.md, "Secrets on this
 * device"): the second host of the page's `DeviceSecretsRequest`. No `vscode` import: the store is
 * given, so this is tested alone.
 *
 * **Each secret is an entry of its own,** with its name, its value and its time, as the store has
 * no transaction: two windows that keep one each at the same moment write two entries. VS Code 1.90
 * can't list its entries, so one more has their ids. That one can lose an id to another window's
 * write, never a secret: a window that knows of an entry puts its id back (`kept`), and it knows
 * those it has seen, those that a document may use, and all of them where VS Code can list them.
 */
import * as crypto from 'node:crypto';
import {
  DEVICE_SECRET_MAX,
  isDeviceSecretName,
  type DeviceSecret,
  type DeviceSecretsList,
  type DeviceSecretsRefusal,
  type DeviceSecretsValues,
} from '@shared/tools/bitsmixer/device-secrets';
import { isBmDocId } from '@shared/tools/bitsmixer/vscode/protocol';
import { isPlainObject } from '@shared/utils/object';

/** VS Code's `SecretStorage`; `keys` is newer than the lowest version that BinEye takes */
export interface SecretStore {
  get(key: string): Thenable<string | undefined>;
  store(key: string, value: string): Thenable<void>;
  delete(key: string): Thenable<void>;
  keys?(): Thenable<string[]>;
}

/** A note that outlives VS Code, apart from the secrets: whether any was ever kept */
export interface KeptNote {
  get(): boolean;
  set(): Thenable<void>;
}

/** What one document may use, as it's kept for it */
export interface AllowedSecrets {
  ids(): Promise<readonly string[]>;
  allow(id: string, isAllowed: boolean): Promise<void>;
}

type Kept = DeviceSecret & { value: string };
type Answer = (Pick<DeviceSecretsList, 'state' | 'by'> & { id?: string }) | DeviceSecretsRefusal;

const ENTRY = 'secret.';
const IDS = 'secrets';
const PROOF = 'kept';

class GaveUp extends Error {}

/** Runs what it's given one after another, also after one that failed */
function queue(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return work => {
    const done = last.then(work);
    last = done.catch(() => undefined);
    return done;
  };
}

export class DeviceSecrets {
  /** The entries this window has seen */
  private readonly seen = new Set<string>();
  /** One change after another in this window, and so for the entry with the ids */
  private readonly inTurn = queue();
  private readonly inIdsTurn = queue();
  private isInMemory: Promise<boolean> | undefined;
  private giveUp: () => void = () => undefined;
  private givenUp: Promise<never> = this.untilGivenUp();

  constructor(
    private readonly store: SecretStore,
    private readonly note: KeptNote,
    private readonly failed: (op: string) => void = () => undefined,
    private readonly now: () => number = Date.now
  ) {}

  /** A request of the page's. Nothing is thrown: what the store refuses is `failed` */
  async answer(request: Record<string, unknown>, of: AllowedSecrets): Promise<Answer> {
    if (request.op === 'giveUp') return this.leave();
    try {
      return await Promise.race([this.run(request, of), this.givenUp]);
    } catch (error) {
      if (error instanceof GaveUp) return { error: 'locked' };
      // Without the reason, which is VS Code's own and could have anything in it
      this.failed(String(request.op));
      return { error: 'failed' };
    }
  }

  private untilGivenUp(): Promise<never> {
    const ends = new Promise<never>((_, reject) => (this.giveUp = () => reject(new GaveUp())));
    ends.catch(() => undefined);
    return ends;
  }

  private leave(): Answer {
    this.giveUp();
    this.givenUp = this.untilGivenUp();
    return { state: 'ready', by: 'system' };
  }

  private async run(request: Record<string, unknown>, of: AllowedSecrets): Promise<Answer> {
    const { op, id, name, value, replaces } = request;
    switch (op) {
      case 'list':
        return this.list();
      case 'read':
        return this.read(of);
      case 'allow':
      case 'leave': {
        if (!isBmDocId(id)) return { error: 'badRequest' };
        if (op === 'allow' && !(await this.kept([id])).some(one => one.id === id))
          return { error: 'notThere' };
        await of.allow(id, op === 'allow');
        return this.said();
      }
      case 'keep': {
        const isReplacing = isBmDocId(replaces);
        if (
          typeof name !== 'string' ||
          !isDeviceSecretName(name) ||
          typeof value !== 'string' ||
          !value ||
          Buffer.byteLength(value) > DEVICE_SECRET_MAX ||
          (replaces !== undefined && !isReplacing)
        )
          return { error: 'badRequest' };
        return this.inTurn(() => this.keep(name, value, isReplacing ? replaces : undefined));
      }
      case 'delete':
        return isBmDocId(id) ? this.delete(id) : { error: 'badRequest' };
      case 'unlock':
        return request.password === undefined ? this.said() : { error: 'badRequest' };
      // A master password is the desktop app's alone
      default:
        return { error: 'badRequest' };
    }
  }

  private async said(): Promise<Answer> {
    return (await this.kept()).length ? { state: 'ready', by: 'system' } : { state: 'none' };
  }

  async list(): Promise<DeviceSecretsList> {
    const isInMemory = await this.isLostAtTheEnd();
    const secrets = isInMemory ? [] : await this.kept();
    return {
      ...(secrets.length ? { state: 'ready', by: 'system' } : { state: 'none' }),
      secrets: secrets.map(({ id, name, changed }) => ({ id, name, changed })),
      system: isInMemory
        ? { available: false, why: 'noService', isOnlyWay: true }
        : { available: true },
    };
  }

  private async read(of: AllowedSecrets): Promise<DeviceSecretsValues> {
    const ids = await of.ids();
    const all = (await this.isLostAtTheEnd()) ? [] : await this.kept(ids);
    const may = all.filter(({ id }) => ids.includes(id));
    return {
      ...(all.length ? { state: 'ready', by: 'system' } : { state: 'none' }),
      allowed: may.map(({ id }) => id),
      values: Object.fromEntries(may.map(({ name, value }) => [name, value])),
    };
  }

  private async keep(name: string, value: string, replaces?: string): Promise<Answer> {
    if (await this.isLostAtTheEnd()) return { error: 'noSystem' };
    const all = await this.kept();
    if (replaces !== undefined && !all.some(({ id }) => id === replaces))
      return { error: 'notThere' };
    const taken = all.filter(one => one.name === name && one.id !== replaces).at(-1);
    if (taken) return { error: 'nameTaken', id: taken.id };
    const id = replaces ?? crypto.randomBytes(16).toString('hex');
    await this.store.store(ENTRY + id, JSON.stringify({ name, value, changed: this.now() }));
    this.seen.add(id);
    await this.writeIds(ids => ids.add(id));
    await this.store.store(PROOF, 'yes');
    await this.note.set();
    return { state: 'ready', by: 'system', id };
  }

  delete(id: string): Promise<Answer> {
    return this.inTurn(async () => {
      if ((await this.entry(id)) === undefined) return { error: 'notThere' };
      await this.store.delete(ENTRY + id);
      this.seen.delete(id);
      await this.writeIds(ids => ids.delete(id));
      return this.said();
    });
  }

  /** Another window wrote: an id of this one's that is gone by that is put back */
  async settle(): Promise<void> {
    await this.kept();
  }

  /**
   * Where the system has nothing to encrypt with (Linux without a keyring), VS Code keeps secrets in
   * its memory, and tells no extension. It shows afterwards: one was kept, and its proof is gone
   */
  private isLostAtTheEnd(): Promise<boolean> {
    const look = async () => this.note.get() && (await this.store.get(PROOF)) === undefined;
    this.isInMemory ??= look().then(async isLost => {
      // For the next start, when there may be a keyring
      if (isLost) await this.store.store(PROOF, 'yes');
      return isLost;
    });
    // One that failed is asked for again
    this.isInMemory.catch(() => (this.isInMemory = undefined));
    return this.isInMemory;
  }

  private async entry(id: string): Promise<Kept | undefined> {
    const text = await this.store.get(ENTRY + id);
    if (text === undefined) return undefined;
    try {
      const read: unknown = JSON.parse(text);
      if (!isPlainObject(read)) return undefined;
      const { name, value, changed } = read;
      if (typeof name !== 'string' || typeof value !== 'string' || typeof changed !== 'number')
        return undefined;
      return { id, name, value, changed };
    } catch {
      return undefined;
    }
  }

  private async ids(): Promise<Set<string>> {
    const text = await this.store.get(IDS);
    return new Set(text?.split(' ').filter(isBmDocId));
  }

  private writeIds(change: (ids: Set<string>) => unknown): Promise<void> {
    return this.inIdsTurn(async () => {
      const ids = await this.ids();
      const before = [...ids].join(' ');
      change(ids);
      const after = [...ids].join(' ');
      if (after !== before) await this.store.store(IDS, after);
    });
  }

  /** Every secret there is, by name; of two with one name the newer is last */
  private async kept(known: readonly string[] = []): Promise<Kept[]> {
    const listed = await this.ids();
    const keys = (await this.store.keys?.()) ?? [];
    const found = keys.flatMap(key => (key.startsWith(ENTRY) ? [key.slice(ENTRY.length)] : []));
    const ids = new Set([...listed, ...found, ...this.seen, ...known.filter(isBmDocId)]);
    const all = await Promise.all([...ids].map(id => this.entry(id)));
    const kept = all.filter(one => one !== undefined);
    // A secret may have been kept in the meantime: only what was looked for is dropped
    ids.forEach(id => this.seen.delete(id));
    kept.forEach(({ id }) => this.seen.add(id));
    if (kept.some(({ id }) => !listed.has(id)))
      await this.writeIds(now => kept.forEach(({ id }) => now.add(id)));
    return kept.sort((a, b) =>
      a.name === b.name ? a.changed - b.changed : a.name < b.name ? -1 : 1
    );
  }
}
