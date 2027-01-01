/**
 * The secrets kept on this device, as the page asks its host for them
 * (docs/en/architecture/bitsmixer/HOST.md, "Secrets on this device"): one store for all documents,
 * and beside it which document may use which secret. The desktop's is an encrypted file; VS Code's
 * is its own store for secrets (VSCODE.md, "Secrets"), which has no master password.
 */
import { SECRET_NAME } from '../../format/bitsmixer/schema';

export type DeviceSecretsState =
  /** Nothing was kept yet */
  | 'none'
  /** Open, or it opens without a question as far as it's known without trying */
  | 'ready'
  /** It needs the password, or the system's keyring is locked */
  | 'locked'
  /** The key is with a system that isn't there now */
  | 'noSystem'
  /** The system has no key for the file, or another one */
  | 'keyLost'
  | 'damaged'
  /** Written by a newer BinEye */
  | 'newer';

/** Who keeps the key: this computer's system, or nobody, as it's made from the master password */
export type DeviceSecretsBy = 'system' | 'password';

export interface DeviceSecret {
  id: string;
  name: string;
  /** When its value was last set, in milliseconds since 1970 */
  changed: number;
}

/** Why the system can't keep a key */
export type NoSystemWhy =
  /** No program on this desktop keeps keys (Linux) */
  | 'noService'
  /** There is one, and the user has no keyring in it yet (Linux) */
  | 'noKeyring'
  /** The desktop has nothing of the kind for an app in a sandbox (snap, Flatpak) */
  | 'portal'
  /** BinEye was started outside the user's session on the screen (macOS) */
  | 'overSsh';

export interface DeviceSystem {
  available: boolean;
  why?: NoSystemWhy;
  /** No master password can take its place: without the system nothing is kept */
  isOnlyWay?: boolean;
}

/** A document, by its id and its file as the host knows it; "" while it has none */
interface OfDocument {
  doc: string;
  docPath: string;
}

export type DeviceSecretsRequest =
  /** Opens no key and asks nothing */
  | { op: 'list' }
  /**
   * Without `isAsked` the system's own question doesn't come up, where that can be told before.
   * With it a locked keyring is asked to open
   */
  | ({ op: 'read'; isAsked?: boolean } & OfDocument)
  | ({ op: 'allow' | 'leave'; id: string } & OfDocument)
  /**
   * A new one, or with `replaces` the one with that id, also under a new name. No document may use
   * a new one before `allow`
   */
  | { op: 'keep'; name: string; value: string; replaces?: string }
  | { op: 'delete'; id: string }
  /** Without a password the system is asked (again), with its own question if it has one */
  | { op: 'unlock'; password?: string }
  | { op: 'lock' }
  /**
   * Of a store that has nothing yet too, which is made; and for another password. A store with a
   * password wants it as `current`, also while it's open here, else it's `wrongPassword`. With
   * the right one a locked store needs no `unlock` before
   */
  | { op: 'protect'; by: 'system'; current?: string }
  | { op: 'protect'; by: 'password'; password: string; current?: string }
  /** The old file is kept under another name. The new one is made at the first `keep` */
  | { op: 'startEmpty' }
  /** Ends the wait for the system's question: what waits for it is answered `locked` */
  | { op: 'giveUp' };

export type DeviceSecretsError =
  /**
   * What is asked needs the store open, and this is its state. `noSystem` is also the answer when
   * the store has to be made and the system can't keep its key: no file is made
   */
  | Exclude<DeviceSecretsState, 'none' | 'ready'>
  /** With the `id` of the one that has the name */
  | 'nameTaken'
  /** No secret has the id any more */
  | 'notThere'
  | 'wrongPassword'
  /** The host doesn't know the document */
  | 'notApproved'
  /** The file can't be read or written right now */
  | 'failed'
  | 'badRequest';

export interface DeviceSecretsRefusal {
  error: DeviceSecretsError;
  id?: string;
}

interface Now {
  state: DeviceSecretsState;
  /** Absent with `none`, `damaged` and `newer` */
  by?: DeviceSecretsBy;
}

export interface DeviceSecretsList extends Now {
  /** By name. Empty with `damaged` and `newer` */
  secrets: DeviceSecret[];
  system: DeviceSystem;
}

export interface DeviceSecretsValues extends Now {
  /** The ids of those that this document may use, in every state */
  allowed: string[];
  /** By name, and only those of `allowed`; none unless the state is `ready` */
  values: Record<string, string>;
}

/** What each request is answered, unless it's refused */
interface Replies {
  list: DeviceSecretsList;
  read: DeviceSecretsValues;
  keep: Now & { id: string };
}

export type DeviceSecretsReply<Op extends DeviceSecretsRequest['op']> = Op extends keyof Replies
  ? Replies[Op]
  : Now;

/** What a host that keeps secrets puts on window, beside BmHostWindow. It never rejects */
export interface DeviceSecretsHost {
  bmDeviceSecrets(request: DeviceSecretsRequest): Promise<Now | DeviceSecretsRefusal>;
}

/** The host refuses a longer value (UTF-8 bytes), and an empty one */
export const DEVICE_SECRET_MAX = 1 << 20;

/** Whether the page runs in a host that keeps secrets */
export function hasDeviceSecrets(win: unknown = globalThis): win is DeviceSecretsHost {
  return typeof (win as Partial<DeviceSecretsHost>).bmDeviceSecrets === 'function';
}

export function isRefused(reply: Now | DeviceSecretsRefusal): reply is DeviceSecretsRefusal {
  return 'error' in reply;
}

/** Asks the host; undefined where there is none that keeps secrets */
export async function deviceSecrets<R extends DeviceSecretsRequest>(
  request: R,
  win: unknown = globalThis
): Promise<DeviceSecretsReply<R['op']> | DeviceSecretsRefusal | undefined> {
  if (!hasDeviceSecrets(win)) return undefined;
  const reply = await win.bmDeviceSecrets(request);
  return reply as DeviceSecretsReply<R['op']> | DeviceSecretsRefusal;
}

/** Whether the host takes a name: a Secret's rule */
export const isDeviceSecretName = (name: string): boolean => SECRET_NAME.test(name);
