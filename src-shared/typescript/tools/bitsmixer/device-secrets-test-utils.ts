/** A stand-in for the host's secrets on this device: the same answers, kept in memory */
import {
  DEVICE_SECRET_MAX,
  isDeviceSecretName,
  type DeviceSecret,
  type DeviceSecretsBy,
  type DeviceSecretsError,
  type DeviceSecretsHost,
  type DeviceSecretsRefusal,
  type DeviceSecretsRequest,
  type DeviceSecretsState,
  type DeviceSystem,
} from './device-secrets';

type Closed = Exclude<DeviceSecretsState, 'none' | 'ready'>;
type Kept = DeviceSecret & { value: string };

/** What all windows share: the file, the system's keyring and what the documents may use */
export interface DeviceSecretsDisk {
  file: null | { by: DeviceSecretsBy; password: string; key: number; kept: Kept[] };
  /** Set to have the file or its key in this state for everybody */
  trouble?: Closed;
  system: DeviceSystem;
  /** By "<doc> <docPath>" */
  allowed: Map<string, Set<string>>;
  /** The files that were put aside */
  aside: unknown[];
  serial: number;
}

export const deviceSecretsDisk = (): DeviceSecretsDisk => ({
  file: null,
  system: { available: true },
  allowed: new Map(),
  aside: [],
  serial: 0,
});

/** One window's host; two on one disk are two windows */
export function fakeDeviceSecrets(
  disk: DeviceSecretsDisk = deviceSecretsDisk(),
  now: () => number = Date.now
): DeviceSecretsHost & { disk: DeviceSecretsDisk } {
  /** The key this window has: a file written with another one since is closed to it */
  let held: number | undefined;

  const refuse = (error: DeviceSecretsError, id?: string): DeviceSecretsRefusal => ({
    error,
    ...(id !== undefined && { id }),
  });
  const isUnread = () => disk.trouble === 'damaged' || disk.trouble === 'newer';

  function state(): DeviceSecretsState {
    const { file, trouble } = disk;
    if (trouble) return trouble;
    if (!file) return 'none';
    if (file.by === 'password') return held === file.key ? 'ready' : 'locked';
    return disk.system.available ? 'ready' : 'noSystem';
  }
  const said = () => ({ state: state(), ...(disk.file && !isUnread() && { by: disk.file.by }) });
  /** The state that keeps a change from being made */
  const closed = (): Closed | undefined => {
    const at = state();
    return at === 'none' || at === 'ready' ? undefined : at;
  };
  const make = (as: DeviceSecretsBy, password: string, kept: Kept[]) => {
    held = ++disk.serial;
    disk.file = { by: as, password, key: held, kept };
  };

  function documentOf({ doc, docPath }: { doc: string; docPath: string }): Set<string> {
    const owner = `${doc} ${docPath}`;
    const ids = disk.allowed.get(owner) ?? new Set();
    disk.allowed.set(owner, ids);
    return ids;
  }

  function keep(name: string, value: string, replaces?: string) {
    const size = new TextEncoder().encode(value).length;
    if (!isDeviceSecretName(name) || !size || size > DEVICE_SECRET_MAX) return refuse('badRequest');
    const no = closed();
    if (no) return refuse(no);
    const all = disk.file?.kept ?? [];
    const old = all.find(({ id }) => id === replaces);
    if (replaces !== undefined && !old) return refuse('notThere');
    const taken = all.find(one => one.name === name && one !== old);
    if (taken) return refuse('nameTaken', taken.id);
    if (!disk.file) {
      if (!disk.system.available) return refuse('noSystem');
      make('system', '', all);
    }
    const changed = now();
    const id = old?.id ?? `s${++disk.serial}`;
    if (old) Object.assign(old, { name, value, changed });
    else all.push({ id, name, value, changed });
    return { ...said(), id };
  }

  function answer(request: DeviceSecretsRequest) {
    const kept = disk.file?.kept ?? [];
    switch (request.op) {
      case 'list': {
        const secrets = (isUnread() ? [] : kept)
          .map(({ id, name, changed }) => ({ id, name, changed }))
          .sort((a, b) => (a.name < b.name ? -1 : 1));
        return { ...said(), secrets, system: disk.system };
      }
      case 'read': {
        const ids = documentOf(request);
        const may = kept.filter(({ id }) => ids.has(id));
        const values = state() === 'ready' ? may.map(({ name, value }) => [name, value]) : [];
        return {
          ...said(),
          allowed: isUnread() ? [...ids] : may.map(({ id }) => id),
          values: Object.fromEntries(values),
        };
      }
      case 'allow':
        if (!kept.some(({ id }) => id === request.id)) return refuse('notThere');
        documentOf(request).add(request.id);
        return said();
      case 'leave':
        documentOf(request).delete(request.id);
        return said();
      case 'keep':
        return keep(request.name, request.value, request.replaces);
      case 'delete': {
        const no = closed();
        if (no) return refuse(no);
        const at = kept.findIndex(({ id }) => id === request.id);
        if (at < 0) return refuse('notThere');
        kept.splice(at, 1);
        return said();
      }
      case 'unlock':
        if (disk.trouble || disk.file?.by !== 'password') return said();
        if (request.password === undefined) return said();
        if (request.password !== disk.file.password) return refuse('wrongPassword');
        held = disk.file.key;
        return said();
      case 'lock':
        held = undefined;
        return said();
      case 'protect': {
        const password = request.by === 'password' ? request.password : '';
        if (request.by === 'password' && !password) return refuse('badRequest');
        const no = closed();
        if (no && no !== 'locked') return refuse(no);
        if (disk.file?.by === 'password') {
          if (request.current !== disk.file.password) return refuse('wrongPassword');
        } else if (no) return refuse(no);
        if (request.by === 'system' && !disk.system.available) return refuse('noSystem');
        make(request.by, password, kept);
        return said();
      }
      case 'startEmpty':
        if (disk.file) disk.aside.push(disk.file);
        disk.file = null;
        disk.trouble = undefined;
        held = undefined;
        return said();
      case 'giveUp':
        return said();
    }
  }

  return { disk, bmDeviceSecrets: request => Promise.resolve(answer(request)) };
}
