import {
  DeviceSecrets,
  type AllowedSecrets,
  type KeptNote,
  type SecretStore,
} from './device-secrets';

/** VS Code's store as several windows have it: every call takes its time, and any may fail */
class FakeStore implements SecretStore {
  entries = new Map<string, string>();
  calls: string[] = [];
  pause: () => Promise<unknown> = () => Promise.resolve();
  isFailing = false;
  changed: (key: string) => void = () => undefined;
  keys?: () => Promise<string[]>;

  constructor(hasKeys: boolean) {
    if (hasKeys) this.keys = () => this.after('keys', () => [...this.entries.keys()]);
  }
  private async after<T>(call: string, act: () => T): Promise<T> {
    this.calls.push(call);
    await this.pause();
    if (this.isFailing) throw new Error('keyring says s3cret-value');
    return act();
  }
  get = (key: string) => this.after(`get ${key}`, () => this.entries.get(key));
  store = (key: string, value: string) =>
    this.after(`store ${key}`, () => {
      this.entries.set(key, value);
      this.changed(key);
    });
  delete = (key: string) =>
    this.after(`delete ${key}`, () => {
      this.entries.delete(key);
      this.changed(key);
    });
}

function note(): KeptNote {
  let isKept = false;
  return { get: () => isKept, set: () => Promise.resolve(void (isKept = true)) };
}

function document(): AllowedSecrets {
  const ids = new Set<string>();
  return {
    ids: () => Promise.resolve([...ids]),
    allow: (id, isAllowed) => Promise.resolve(void (isAllowed ? ids.add(id) : ids.delete(id))),
  };
}

async function keep(secrets: DeviceSecrets, name: string, value: string, replaces?: string) {
  const answer = await secrets.answer({ op: 'keep', name, value, replaces }, document());
  if ('error' in answer || answer.id === undefined)
    throw new Error(`not kept: ${JSON.stringify(answer)}`);
  return answer.id;
}

const names = async (secrets: DeviceSecrets) =>
  (await secrets.list()).secrets.map(({ name }) => name);

describe.each([
  ['a store that lists its entries', true],
  ['a store that cannot', false],
])('the secrets on this device, in %s', (_, hasKeys) => {
  it('gives a document the values it may use, and another one only their names', async () => {
    const store = new FakeStore(hasKeys);
    const secrets = new DeviceSecrets(store, note(), undefined, () => 1000);
    const [mine, other] = [document(), document()];
    expect(await secrets.answer({ op: 'list' }, mine)).toEqual({
      state: 'none',
      secrets: [],
      system: { available: true },
    });
    const id = await keep(secrets, 'API_KEY', 'made-up');
    expect(await secrets.answer({ op: 'allow', id }, mine)).toEqual({
      state: 'ready',
      by: 'system',
    });
    const read = { state: 'ready', by: 'system' };
    expect(await secrets.answer({ op: 'read' }, mine)).toEqual({
      ...read,
      allowed: [id],
      values: { API_KEY: 'made-up' },
    });
    expect(await secrets.answer({ op: 'read' }, other)).toEqual({
      ...read,
      allowed: [],
      values: {},
    });
    expect((await secrets.list()).secrets).toEqual([{ id, name: 'API_KEY', changed: 1000 }]);

    await secrets.answer({ op: 'leave', id }, mine);
    expect(await secrets.answer({ op: 'read' }, mine)).toMatchObject({ allowed: [], values: {} });
  });

  it('renames, replaces and deletes, and refuses a name that is taken', async () => {
    const secrets = new DeviceSecrets(new FakeStore(hasKeys), note());
    const mine = document();
    const a = await keep(secrets, 'A', '1');
    await keep(secrets, 'B', '2');
    expect(await secrets.answer({ op: 'keep', name: 'A', value: '3' }, mine)).toEqual({
      error: 'nameTaken',
      id: a,
    });
    expect(await keep(secrets, 'C', '4', a)).toBe(a);
    expect(await names(secrets)).toEqual(['B', 'C']);
    expect(await secrets.answer({ op: 'delete', id: a }, mine)).toMatchObject({ state: 'ready' });
    expect(await secrets.answer({ op: 'delete', id: a }, mine)).toEqual({ error: 'notThere' });
    expect(await secrets.answer({ op: 'allow', id: a }, mine)).toEqual({ error: 'notThere' });
    expect(await secrets.answer({ op: 'keep', name: 'D', value: '5', replaces: a }, mine)).toEqual({
      error: 'notThere',
    });
    expect(await names(secrets)).toEqual(['B']);
  });

  it.each([
    { op: 'keep', name: 'A' },
    { op: 'keep', name: 'not a name', value: 'x' },
    { op: 'keep', name: 'A', value: '' },
    { op: 'keep', name: 'A', value: 'é'.repeat((1 << 19) + 1) },
    { op: 'keep', name: 'A', value: 'x', replaces: '../x' },
    { op: 'delete', id: 7 },
    { op: 'protect', by: 'password', password: 'x' },
    { op: 'protect', by: 'system' },
    { op: 'unlock', password: 'x' },
    { op: 'lock' },
    { op: 'startEmpty' },
    { op: 'anything' },
  ])('refuses $op without touching the store', async request => {
    const store = new FakeStore(hasKeys);
    const secrets = new DeviceSecrets(store, note());
    expect(await secrets.answer(request, document())).toEqual({ error: 'badRequest' });
    expect(store.calls).toEqual([]);
  });

  it('says that the store failed, and logs the request alone', async () => {
    const store = new FakeStore(hasKeys);
    const log: string[] = [];
    const secrets = new DeviceSecrets(store, note(), op => log.push(op));
    const mine = document();
    store.isFailing = true;
    const request = { op: 'keep', name: 'A', value: 's3cret-value' };
    expect(await secrets.answer(request, mine)).toEqual({ error: 'failed' });
    expect(await secrets.answer({ op: 'read' }, mine)).toEqual({ error: 'failed' });
    expect(log).toEqual(['keep', 'read']);
    store.isFailing = false;
    await keep(secrets, 'A', '1');
    expect(await names(secrets)).toEqual(['A']);
  });

  it('ends the wait for a keyring that does not answer', async () => {
    const store = new FakeStore(hasKeys);
    const secrets = new DeviceSecrets(store, note());
    store.pause = () => new Promise(() => undefined);
    const waiting = secrets.answer({ op: 'read' }, document());
    await secrets.answer({ op: 'giveUp' }, document());
    expect(await waiting).toEqual({ error: 'locked' });
    store.pause = () => Promise.resolve();
    expect(await secrets.answer({ op: 'read' }, document())).toMatchObject({ state: 'none' });
  });

  it('reads past an entry that is not its own form', async () => {
    const store = new FakeStore(hasKeys);
    const secrets = new DeviceSecrets(store, note());
    const id = await keep(secrets, 'A', '1');
    await keep(secrets, 'B', '2');
    store.entries.set(`secret.${id}`, '{"name":"A"}');
    expect(await names(secrets)).toEqual(['B']);
  });

  it('says that nothing is kept once a secret was gone with VS Code', async () => {
    const kept = note();
    await keep(new DeviceSecrets(new FakeStore(hasKeys), kept), 'A', '1');
    // The next start, whose store is a memory again
    const second = new FakeStore(hasKeys);
    const secrets = new DeviceSecrets(second, kept);
    expect(await secrets.list()).toEqual({
      state: 'none',
      secrets: [],
      system: { available: false, why: 'noService', isOnlyWay: true },
    });
    expect(await secrets.answer({ op: 'keep', name: 'A', value: '1' }, document())).toEqual({
      error: 'noSystem',
    });
    // The one after that kept what the second left
    const third = new DeviceSecrets(second, kept);
    await keep(third, 'A', '1');
    expect((await third.list()).system).toEqual({ available: true });
  });

  it('loses no secret of windows that keep and delete at the same moment', async () => {
    for (let seed = 1; seed <= 150; seed++) {
      let state = seed;
      const random = (n: number) => {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        return (state >>> 16) % n;
      };
      const store = new FakeStore(hasKeys);
      store.pause = async () => {
        for (let turns = random(6); turns > 0; turns--) await Promise.resolve();
      };
      const kept = note();
      const windows = [1, 2, 3].map(() => new DeviceSecrets(store, kept));
      let work: Promise<unknown>[] = [];
      store.changed = () => windows.forEach(one => work.push(one.settle()));

      const deleted = new Set<string>();
      const expected = new Map<string, string>();
      const acts = windows.map(async (one, w) => {
        for (let i = 0; i < 3; i++) {
          const name = `W${w}_${i}`;
          const id = await keep(one, name, `${seed}`);
          expected.set(id, name);
          if (random(3) === 0) {
            await windows[random(3)].answer({ op: 'delete', id }, document());
            deleted.add(id);
          }
        }
      });
      await Promise.all(acts);
      while (work.length) {
        const now = work;
        work = [];
        await Promise.all(now);
      }
      deleted.forEach(id => expected.delete(id));
      const wanted = [...expected.values()].sort();
      // A window opened afterwards has only what is in the store
      expect(await names(new DeviceSecrets(store, kept))).toEqual(wanted);
    }
  });
});
