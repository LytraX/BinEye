import { deviceSecrets, isRefused } from './device-secrets';
import { fakeDeviceSecrets } from './device-secrets-test-utils';

const A = { doc: 'doc-1', docPath: 'C:\\work\\a.bitsmixer.bineye' };
const COPY = { doc: 'doc-1', docPath: 'C:\\work\\copy.bitsmixer.bineye' };

async function kept(win: ReturnType<typeof fakeDeviceSecrets>, name: string, value: string) {
  const reply = await deviceSecrets({ op: 'keep', name, value }, win);
  if (!reply || isRefused(reply)) throw new Error(`not kept: ${JSON.stringify(reply)}`);
  return reply.id;
}

it('without a host that keeps secrets nothing is asked', async () => {
  expect(await deviceSecrets({ op: 'list' }, {})).toBeUndefined();
});

it('a document gets the values it may use, and a copy of it none', async () => {
  const win = fakeDeviceSecrets();
  const id = await kept(win, 'API_KEY', 'blue-kettle-42');
  await kept(win, 'OTHER', 'red');
  await deviceSecrets({ op: 'allow', id, ...A }, win);
  expect(await deviceSecrets({ op: 'read', ...A }, win)).toEqual({
    state: 'ready',
    by: 'system',
    allowed: [id],
    values: { API_KEY: 'blue-kettle-42' },
  });
  expect(await deviceSecrets({ op: 'read', ...COPY }, win)).toMatchObject({ values: {} });
});

it('a deleted secret and a new one of its name are two', async () => {
  const win = fakeDeviceSecrets();
  const id = await kept(win, 'API_KEY', 'old');
  await deviceSecrets({ op: 'allow', id, ...A }, win);
  await deviceSecrets({ op: 'delete', id }, win);
  await kept(win, 'API_KEY', 'new');
  expect(await deviceSecrets({ op: 'read', ...A }, win)).toMatchObject({ allowed: [], values: {} });
});

it('a name that is there is replaced only by its id', async () => {
  const win = fakeDeviceSecrets();
  const id = await kept(win, 'API_KEY', 'old');
  const again = { op: 'keep', name: 'API_KEY', value: 'new' } as const;
  expect(await deviceSecrets(again, win)).toEqual({ error: 'nameTaken', id });
  expect(await deviceSecrets({ ...again, replaces: id }, win)).toMatchObject({ id });
});

it('without a keyring no file is made, but for a password', async () => {
  const win = fakeDeviceSecrets();
  win.disk.system = { available: false, why: 'noService' };
  const keep = { op: 'keep', name: 'API_KEY', value: 'blue' } as const;
  expect(await deviceSecrets(keep, win)).toEqual({ error: 'noSystem' });
  expect(win.disk.file).toBeNull();
  await deviceSecrets({ op: 'protect', by: 'password', password: 'pw' }, win);
  expect(await deviceSecrets(keep, win)).toMatchObject({ state: 'ready', by: 'password' });
});

it('with a password each window opens it for itself', async () => {
  const one = fakeDeviceSecrets();
  const two = fakeDeviceSecrets(one.disk);
  const id = await kept(one, 'API_KEY', 'blue');
  await deviceSecrets({ op: 'allow', id, ...A }, one);
  await deviceSecrets({ op: 'protect', by: 'password', password: 'pw' }, one);
  expect(await deviceSecrets({ op: 'read', ...A }, one)).toMatchObject({ state: 'ready' });
  const locked = { state: 'locked', by: 'password', allowed: [id], values: {} };
  expect(await deviceSecrets({ op: 'read', ...A }, two)).toEqual(locked);
  const wrong = await deviceSecrets({ op: 'unlock', password: 'no' }, two);
  expect(wrong).toEqual({ error: 'wrongPassword' });
  const opened = await deviceSecrets({ op: 'unlock', password: 'pw' }, two);
  expect(opened).toMatchObject({ state: 'ready' });
  await deviceSecrets({ op: 'lock' }, one);
  expect(await deviceSecrets({ op: 'delete', id }, one)).toEqual({ error: 'locked' });
});

it('a store with a password is protected anew only with it', async () => {
  const one = fakeDeviceSecrets();
  const two = fakeDeviceSecrets(one.disk);
  const protect = (win: typeof one, password: string, current?: string) =>
    deviceSecrets(
      password
        ? { op: 'protect', by: 'password', password, current }
        : { op: 'protect', by: 'system', current },
      win
    );
  await kept(one, 'API_KEY', 'blue');
  expect(await protect(one, 'pw')).toMatchObject({ state: 'ready', by: 'password' });
  for (const current of [undefined, 'no'])
    for (const password of ['new', ''])
      expect(await protect(one, password, current)).toEqual({ error: 'wrongPassword' });
  // Locked there, and the right one is enough
  expect(await protect(two, 'new', 'pw')).toMatchObject({ state: 'ready', by: 'password' });
  expect(await protect(one, '', 'pw')).toEqual({ error: 'wrongPassword' });
  expect(await protect(one, '', 'new')).toMatchObject({ state: 'ready', by: 'system' });
});
