/**
 * The settings layer (docs/en/architecture/SETTINGS.md): the schema's rules (a deep merge over the
 * defaults, limits, unreadable values, the version), the storage host, and the VS Code page host
 * (the configuration's leaves, values set by hand, what it posts, the migration).
 */
import type { SettingsSnapshot } from '@shared/settings/vscode-settings';
import type { KeyValueStorage } from '../host-storage';
import { storageSettingsHost } from './host';
import { leafChanges, readSettingsValue, storedForm, type SettingsDefinition } from './schema';
import { snapshotFromMeta, vscodeSettingsHost } from './vscode-host';

interface Value {
  flag: boolean;
  size: number;
  nested: { width: number; list: string[]; deeper: { on: boolean } };
}

const DEF: SettingsDefinition<Value> = {
  key: 'test-settings',
  version: 2,
  defaults: () => ({
    flag: true,
    size: 16,
    nested: { width: 232, list: [], deeper: { on: false } },
  }),
  fix: v => ({
    ...v,
    nested: { ...v.nested, width: Math.min(420, Math.max(200, v.nested.width)) },
  }),
  vscode: {
    'bitsmixer.sheet.dragLock': { path: ['flag'] },
    'bitsmixer.embedAddedFilesUpTo': {
      path: ['size'],
      toConfig: v => (v as number) / 2,
      fromConfig: v => (v as number) * 2,
    },
  },
};

function memory(
  entries: Record<string, string> = {}
): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(entries));
  return {
    data,
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: k => void data.delete(k),
    keys: () => [...data.keys()],
  };
}

describe('the schema', () => {
  it('merges deeply: a setting added later gets its default', () => {
    expect(readSettingsValue(DEF, { nested: { deeper: {} } })).toEqual({
      ok: true,
      value: DEF.defaults(),
    });
    expect(readSettingsValue(DEF, { flag: false, nested: { list: ['a'] } })).toEqual({
      ok: true,
      value: { flag: false, size: 16, nested: { width: 232, list: ['a'], deeper: { on: false } } },
    });
  });

  it('a leaf of another type has its default; a number out of its limits is clamped', () => {
    const r = readSettingsValue(DEF, {
      flag: 'yes',
      size: Infinity,
      nested: { width: 9000, list: 'a' },
    });
    expect(r).toEqual({
      ok: true,
      value: { flag: true, size: 16, nested: { width: 420, list: [], deeper: { on: false } } },
    });
  });

  it.each([
    ['not an object', 42],
    ['an array', []],
    ['an object that is not one', { nested: 3 }],
  ])('%s is unreadable', (_name, stored) => {
    expect(readSettingsValue(DEF, stored)).toEqual({ ok: false });
  });

  it('leaves version and unknown keys out of the value, and keeps them in what it stores', () => {
    const stored = { version: 5, later: 'x', flag: false, nested: { more: 1 } };
    const read = readSettingsValue(DEF, stored);
    expect(read.ok && read.value).toEqual({ ...DEF.defaults(), flag: false });
    if (!read.ok) throw new Error('unreadable');
    expect(storedForm(DEF, stored, read.value)).toEqual({
      version: 5,
      later: 'x',
      flag: false,
      size: 16,
      nested: { more: 1, width: 232, list: [], deeper: { on: false } },
    });
    expect(Object.keys(storedForm(DEF, {}, read.value))[0]).toBe('version');
    expect(storedForm(DEF, {}, read.value).version).toBe(2);
  });

  it('the changes are the leaves that differ; an array is one leaf', () => {
    const a = DEF.defaults();
    const b = { ...a, nested: { ...a.nested, list: ['x'], deeper: { on: true } } };
    expect(leafChanges(a, b)).toEqual([
      { path: ['nested', 'list'], value: ['x'] },
      { path: ['nested', 'deeper', 'on'], value: true },
    ]);
  });
});

describe('entries by id', () => {
  interface Kept {
    other: { size: number };
    byId: Record<string, { n: number; more?: string }>;
  }
  const KEPT: SettingsDefinition<Kept> = {
    key: 'test-kept',
    version: 1,
    defaults: () => ({ other: { size: 1 }, byId: {} }),
    // The three highest, and only what has a number
    fix: v => ({
      ...v,
      byId: Object.fromEntries(
        Object.entries(v.byId)
          .filter(([, e]) => typeof (e as Partial<Kept['byId'][string]> | null)?.n === 'number')
          .sort(([, a], [, b]) => b.n - a.n)
          .slice(0, 3)
      ),
    }),
    entries: [['byId']],
  };
  const byId = { a: { n: 1, more: 'x' }, b: { n: 2 } };

  it('are read as stored, but for what fix leaves out; other unknown keys stay out', () => {
    const stored = { byId: { ...byId, c: 'no', d: null }, other: { size: 2, later: 1 }, later: 1 };
    expect(readSettingsValue(KEPT, stored)).toEqual({
      ok: true,
      value: { other: { size: 2 }, byId },
    });
    expect(readSettingsValue(KEPT, { byId: [] })).toEqual({ ok: false });
    expect(readSettingsValue(KEPT, {})).toEqual({ ok: true, value: KEPT.defaults() });
  });

  it('change whole, each by its id', () => {
    const next = { other: { size: 1 }, byId: { a: { n: 1 }, c: { n: 3 } } };
    expect(leafChanges({ other: { size: 1 }, byId }, next, KEPT.entries)).toEqual([
      { path: ['byId', 'a'], value: { n: 1 } },
      { path: ['byId', 'b'], value: undefined },
      { path: ['byId', 'c'], value: { n: 3 } },
    ]);
  });

  it('are written over what another window stored; one that goes or is left out isn’t kept', () => {
    const storage = memory({
      [KEPT.key]: JSON.stringify({ version: 3, later: 1, byId: { ...byId, c: 'no', z: { n: 9 } } }),
    });
    const host = storageSettingsHost(storage);
    host.write(KEPT, [
      { path: ['byId', 'z'], value: undefined },
      { path: ['byId', 'd'], value: { n: 4 } },
      { path: ['byId', 'e'], value: { n: 5 } },
    ]);
    expect(JSON.parse(storage.getItem(KEPT.key) ?? '')).toEqual({
      version: 3,
      later: 1,
      other: { size: 1 },
      byId: { b: { n: 2 }, d: { n: 4 }, e: { n: 5 } },
    });
  });

  it('go one by one to VS Code, those left out too', () => {
    const posted: unknown[] = [];
    const state = { [KEPT.key]: { version: 1, byId: { ...byId, c: { n: 3 } } } };
    const host = vscodeSettingsHost(
      { config: {}, state, migrated: [], userSet: [] },
      m => posted.push(m),
      () => undefined,
      null
    );
    host.write(KEPT, [{ path: ['byId', 'd'], value: { n: 4 } }]);
    expect(posted.slice(1)).toEqual([
      {
        type: 'bineye.settings.update',
        state: [
          { key: KEPT.key, path: ['byId', 'd'], value: { n: 4 } },
          { key: KEPT.key, path: ['byId', 'a'] },
        ],
      },
    ]);
    expect(host.read(KEPT).byId).toEqual({ b: { n: 2 }, c: { n: 3 }, d: { n: 4 } });
  });
});

describe('the storage host', () => {
  it('writes the changed leaves over what another window stored since', () => {
    const storage = memory();
    const host = storageSettingsHost(storage);
    storage.setItem(DEF.key, JSON.stringify({ version: 2, size: 64 }));
    host.write(DEF, [{ path: ['flag'], value: false }]);
    expect(JSON.parse(storage.getItem(DEF.key) ?? '')).toMatchObject({ size: 64, flag: false });
  });

  it('keeps an unreadable value aside once, and reads the defaults', () => {
    const storage = memory({ [DEF.key]: '{"nested":5}' });
    const host = storageSettingsHost(storage);
    expect(host.read(DEF)).toEqual(DEF.defaults());
    host.read(DEF);
    const kept = storage.keys().filter(k => k.startsWith(`${DEF.key}.unreadable.`));
    expect(kept).toHaveLength(1);
    expect(storage.getItem(kept[0])).toBe('{"nested":5}');
  });
});

describe('the VS Code page host', () => {
  const snapshot = (over: Partial<SettingsSnapshot> = {}): SettingsSnapshot => ({
    config: {},
    state: {},
    migrated: [],
    userSet: [],
    ...over,
  });

  function host(s: SettingsSnapshot, legacy: KeyValueStorage | null = null) {
    const posted: unknown[] = [];
    let deliver: (m: unknown) => void = () => undefined;
    const h = vscodeSettingsHost(
      s,
      m => posted.push(m),
      fn => (deliver = fn),
      legacy
    );
    return { h, posted, deliver: (m: unknown) => deliver(m) };
  }

  it('reads the configuration’s leaves over the state; says it is listening', () => {
    const { h, posted } = host(
      snapshot({
        config: { 'bitsmixer.sheet.dragLock': false, 'bitsmixer.embedAddedFilesUpTo': 32 },
        state: { [DEF.key]: { version: 2, nested: { width: 300 } } },
      })
    );
    expect(h.read(DEF)).toEqual({
      flag: false,
      size: 64,
      nested: { width: 300, list: [], deeper: { on: false } },
    });
    expect(posted).toEqual([{ type: 'bineye.settings.ready' }]);
  });

  it('a value set by hand that the setting does not take reads as the default', () => {
    const { h } = host(
      snapshot({
        config: { 'bitsmixer.sheet.dragLock': 'no', 'bitsmixer.embedAddedFilesUpTo': 999 },
      })
    );
    expect(h.read(DEF)).toMatchObject({ flag: true, size: 16 });
  });

  it('posts a setting that changed and the state leaves, never a value equal to the current one', () => {
    const { h, posted } = host(snapshot({ config: { 'bitsmixer.sheet.dragLock': true } }));
    h.write(DEF, [
      { path: ['flag'], value: true },
      { path: ['size'], value: 64 },
      { path: ['nested', 'width'], value: 300 },
    ]);
    expect(posted.slice(1)).toEqual([
      {
        type: 'bineye.settings.update',
        config: { 'bitsmixer.embedAddedFilesUpTo': 32 },
        state: [
          { key: DEF.key, path: ['nested', 'width'], value: 300 },
          { key: DEF.key, path: ['version'], value: 2 },
        ],
      },
    ]);
    h.write(DEF, [{ path: ['size'], value: 64 }]);
    expect(posted).toHaveLength(2);
  });

  it('applies a change from the extension and tells the key’s watchers', () => {
    const { h, deliver } = host(snapshot());
    const seen = jest.fn();
    h.watch(DEF.key, seen);
    deliver({ type: 'bineye.settings.changed', config: { 'bitsmixer.sheet.dragLock': false } });
    expect(seen).toHaveBeenCalled();
    expect(h.read(DEF).flag).toBe(false);
  });

  it('moves the webview’s localStorage values once, but not the settings the user set', () => {
    const legacy = memory({
      [DEF.key]: JSON.stringify({ flag: false, size: 8, nested: { width: 300 } }),
    });
    const { h, posted } = host(snapshot({ userSet: ['bitsmixer.sheet.dragLock'] }), legacy);
    expect(h.read(DEF)).toMatchObject({ flag: true, size: 8, nested: { width: 300 } });
    h.read(DEF);
    expect(posted.slice(1)).toEqual([
      {
        type: 'bineye.settings.migrate',
        key: DEF.key,
        config: { 'bitsmixer.embedAddedFilesUpTo': 4 },
        state: { version: 2, nested: { width: 300, list: [], deeper: { on: false } } },
      },
    ]);
  });

  it('moves nothing when the extension moved the key already', () => {
    const legacy = memory({ [DEF.key]: JSON.stringify({ flag: false }) });
    const { h, posted } = host(snapshot({ migrated: [DEF.key] }), legacy);
    expect(h.read(DEF).flag).toBe(true);
    expect(posted).toHaveLength(1);
  });

  it('keeps a plain string in the state', () => {
    const { h, posted } = host(snapshot({ state: { 'bineye.lastTool': 'words' } }));
    expect(h.readText('bineye.lastTool')).toBe('words');
    h.writeText('bineye.lastTool', 'words');
    h.writeText('bineye.lastTool', 'bitsmixer');
    expect(posted.slice(1)).toEqual([
      {
        type: 'bineye.settings.update',
        state: [{ key: 'bineye.lastTool', path: [], value: 'bitsmixer' }],
      },
    ]);
  });

  it('reads the snapshot from the page’s meta tag', () => {
    const meta = document.createElement('meta');
    meta.name = 'bineye-settings';
    meta.content = JSON.stringify(snapshot({ config: { 'words.calculator.dragLock': false } }));
    document.head.append(meta);
    expect(snapshotFromMeta(document).config).toEqual({ 'words.calculator.dragLock': false });
    meta.content = 'not json';
    expect(snapshotFromMeta(document)).toEqual(snapshot());
    meta.remove();
  });
});
