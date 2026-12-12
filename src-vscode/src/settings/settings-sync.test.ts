/**
 * The settings' VS Code side (docs/en/architecture/SETTINGS.md, "VS Code"): the manifest declares
 * the settings the app reads, BinEye: Settings opens VS Code's Settings editor (falling back to a
 * search), and the sync writes only real changes, once per migration, never in a loop.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  VSCODE_SETTINGS,
  type SettingsChangedMessage,
  type VsCodeSettingName,
} from '@shared/settings/vscode-settings';
import { APP_STATE_KEY, MIGRATED_KEY, SettingsSync } from './settings-sync';
import { openBinEyeSettings, SETTINGS_COMMAND } from './settings-vscode';

jest.mock('vscode', () => ({}), { virtual: true });

interface Property {
  type: string;
  default: unknown;
  minimum?: number;
  maximum?: number;
  enum?: number[];
  enumDescriptions?: string[];
  enumItemLabels?: string[];
  scope?: string;
  markdownDescription?: string;
}

interface Manifest {
  engines: { vscode: string };
  contributes: {
    commands: { command: string; title: string; category?: string }[];
    configuration: { title: string; properties: Record<string, Property> }[];
  };
}

const manifest = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8')
) as Manifest;

describe('the manifest', () => {
  const properties = Object.assign(
    {},
    ...manifest.contributes.configuration.map(c => c.properties)
  ) as Record<string, Property>;

  it('declares each setting the app reads, as the app declares it', () => {
    expect(Object.keys(properties).sort()).toEqual(
      Object.keys(VSCODE_SETTINGS)
        .map(n => `bineye.${n}`)
        .sort()
    );
    for (const [name, setting] of Object.entries(VSCODE_SETTINGS)) {
      const p = properties[`bineye.${name}`];
      expect(p.default).toEqual(setting.default);
      if (setting.type === 'boolean') {
        expect(p.type).toBe('boolean');
        continue;
      }
      expect(p.type).toBe('integer' in setting && setting.integer ? 'integer' : 'number');
      expect([p.minimum, p.maximum]).toEqual([setting.minimum, setting.maximum]);
      expect(p.enum).toEqual(setting.enum);
    }
  });

  it('keeps them the user’s: application scope, a description in the app’s words', () => {
    for (const p of Object.values(properties)) {
      expect(p.scope).toBe('application');
      expect(p.markdownDescription?.length).toBeGreaterThan(20);
    }
  });

  it('describes each preset of Embed added files up to', () => {
    const embed = properties['bineye.bitsmixer.embedAddedFilesUpTo'];
    expect(embed.enumDescriptions).toHaveLength(6);
    expect(embed.enumItemLabels?.[0]).toBe('Always link');
  });

  it('one category per tool, under the extension', () => {
    expect(manifest.contributes.configuration.map(c => c.title)).toEqual(['Words', 'BitsMixer']);
  });

  it('declares BinEye: Settings', () => {
    expect(manifest.contributes.commands).toContainEqual({
      command: SETTINGS_COMMAND,
      title: 'Settings',
      category: 'BinEye',
    });
  });
});

describe('BinEye: Settings', () => {
  it('opens the Settings editor filtered to the extension', async () => {
    const execute = jest.fn(() => Promise.resolve());
    await expect(openBinEyeSettings('lytrax.bineye', execute, () => undefined)).resolves.toBe(
      'ext'
    );
    expect(execute).toHaveBeenCalledWith('workbench.action.openSettings', '@ext:lytrax.bineye');
  });

  it('searches for bineye when the @ext: query is refused', async () => {
    const lines: string[] = [];
    const execute = jest.fn((_c: string, query: unknown) =>
      String(query).startsWith('@ext:')
        ? Promise.reject(new Error('unknown query'))
        : Promise.resolve()
    );
    await expect(openBinEyeSettings('lytrax.bineye', execute, l => lines.push(l))).resolves.toBe(
      'search'
    );
    expect(execute).toHaveBeenLastCalledWith('workbench.action.openSettings', 'bineye');
    expect(lines.join('\n')).toMatch(/refused @ext:lytrax\.bineye/);
  });

  it('never fails, even when both are refused', async () => {
    const execute = jest.fn(() => Promise.reject(new Error('no settings editor')));
    await expect(openBinEyeSettings('lytrax.bineye', execute, () => undefined)).resolves.toBe(
      'failed'
    );
  });
});

/** VS Code's configuration and globalState, in memory */
function fakes(user: Partial<Record<VsCodeSettingName, unknown>> = {}) {
  const values = new Map(Object.entries(user)) as Map<VsCodeSettingName, unknown>;
  const memento = new Map<string, unknown>();
  const updates: [VsCodeSettingName, unknown][] = [];
  const sync = new SettingsSync(
    {
      get: name => (values.has(name) ? values.get(name) : VSCODE_SETTINGS[name].default),
      userValue: name => values.get(name),
      update: (name, value) => {
        updates.push([name, value]);
        values.set(name, value);
        return Promise.resolve();
      },
    },
    {
      get: key => memento.get(key),
      update: (key, value) => {
        memento.set(key, value);
        return Promise.resolve();
      },
    }
  );
  return { sync, values, memento, updates };
}

describe('the sync', () => {
  it('writes a page’s change, never one equal to the current value', async () => {
    const { sync, updates } = fakes();
    const page = sync.attach(() => undefined);
    page.receive({
      type: 'bineye.settings.update',
      config: { 'bitsmixer.sheet.converters': false, 'bitsmixer.sheet.dragLock': true },
    });
    page.receive({
      type: 'bineye.settings.update',
      config: { 'bitsmixer.sheet.converters': false },
    });
    await sync.settled();
    expect(updates).toEqual([['bitsmixer.sheet.converters', false]]);
  });

  it('refuses a value the setting does not take', async () => {
    const { sync, updates } = fakes();
    sync
      .attach(() => undefined)
      .receive({
        type: 'bineye.settings.update',
        config: { 'bitsmixer.embedAddedFilesUpTo': 1000, 'words.calculator.exportPngScale': 2.5 },
      });
    await sync.settled();
    expect(updates).toEqual([]);
  });

  it('a change of the configuration goes to every page, and writes nothing', async () => {
    const { sync, values, updates } = fakes();
    const got: SettingsChangedMessage[][] = [[], []];
    sync.attach(m => got[0].push(m));
    sync.attach(m => got[1].push(m));
    values.set('bitsmixer.embedAddedFilesUpTo', 64);
    sync.configurationChanged();
    await sync.settled();
    for (const messages of got) {
      expect(messages[0].config?.['bitsmixer.embedAddedFilesUpTo']).toBe(64);
      expect(messages[0].userSet).toEqual(['bitsmixer.embedAddedFilesUpTo']);
    }
    expect(updates).toEqual([]);
  });

  it('tells the pages the value a quick off and on leaves, not the one between', async () => {
    const values = new Map<VsCodeSettingName, unknown>();
    const done: (() => void)[] = [];
    // VS Code reports each write's change once it is done, while the next one may still wait
    const sync: SettingsSync = new SettingsSync(
      {
        get: name => (values.has(name) ? values.get(name) : VSCODE_SETTINGS[name].default),
        userValue: name => values.get(name),
        update: (name, value) =>
          new Promise<void>(resolve =>
            done.push(() => {
              values.set(name, value);
              sync.configurationChanged();
              resolve();
            })
          ),
      },
      { get: () => undefined, update: () => Promise.resolve() }
    );
    const got: SettingsChangedMessage[] = [];
    const page = sync.attach(m => got.push(m));
    const name = 'bitsmixer.sheet.dragLock';
    const first = !VSCODE_SETTINGS[name].default;
    page.receive({ type: 'bineye.settings.update', config: { [name]: first } });
    page.receive({ type: 'bineye.settings.update', config: { [name]: !first } });
    page.receive({ type: 'bineye.settings.update', config: { [name]: first } });
    for (let i = 0; i < 3; i++) {
      await new Promise(r => setTimeout(r, 0));
      done.shift()?.();
    }
    await sync.settled();
    expect(got.map(m => m.config?.[name])).toEqual(got.map(() => first));
    expect(got.length).toBeGreaterThan(0);
    expect(values.get(name)).toBe(first);
  });

  it('tells the pages the value VS Code uses once a write is done: a workspace overrides it', async () => {
    const name = 'bitsmixer.sheet.converters';
    const user = new Map<VsCodeSettingName, unknown>();
    const sync = new SettingsSync(
      {
        // The workspace's value wins over the user's
        get: n => (n === name ? false : VSCODE_SETTINGS[n].default),
        userValue: n => user.get(n),
        update: (n, value) => {
          user.set(n, value);
          return Promise.resolve();
        },
      },
      { get: () => undefined, update: () => Promise.resolve() }
    );
    const got: SettingsChangedMessage[] = [];
    sync
      .attach(m => got.push(m))
      .receive({ type: 'bineye.settings.update', config: { [name]: true } });
    await sync.settled();
    expect(user.get(name)).toBe(true);
    expect(got.at(-1)?.config?.[name]).toBe(false);
  });

  it('tells the pages the value VS Code uses once a write is done: the write failed', async () => {
    const name = 'bitsmixer.sheet.converters';
    const lines: string[] = [];
    const sync = new SettingsSync(
      {
        get: n => VSCODE_SETTINGS[n].default,
        userValue: () => undefined,
        update: () => Promise.reject(new Error('read-only settings')),
      },
      { get: () => undefined, update: () => Promise.resolve() },
      l => lines.push(l)
    );
    const got: SettingsChangedMessage[] = [];
    sync
      .attach(m => got.push(m))
      .receive({ type: 'bineye.settings.update', config: { [name]: false } });
    await sync.settled();
    expect(lines.join('\n')).toMatch(/writing bitsmixer\.sheet\.converters failed/);
    expect(got.at(-1)?.config?.[name]).toBe(true);
  });

  it('keeps app state in globalState, leaf by leaf, and tells every page', () => {
    const { sync, memento } = fakes();
    const got: SettingsChangedMessage[] = [];
    const page = sync.attach(m => got.push(m));
    sync.attach(m => got.push(m));
    const key = 'tool-bitsmixer-settings';
    page.receive({
      type: 'bineye.settings.update',
      state: [
        { key, path: ['picker', 'width'], value: 300 },
        { key, path: ['version'], value: 1 },
      ],
    });
    page.receive({
      type: 'bineye.settings.update',
      state: [{ key, path: ['sidebar', 'open'], value: true }],
    });
    expect(memento.get(APP_STATE_KEY)).toEqual({
      [key]: { picker: { width: 300 }, version: 1, sidebar: { open: true } },
    });
    expect(got).toHaveLength(4);
  });

  it('answers a page that starts listening with the current values', () => {
    const { sync } = fakes({ 'words.calculator.dragLock': false });
    const got: SettingsChangedMessage[] = [];
    sync.attach(m => got.push(m)).receive({ type: 'bineye.settings.ready' });
    expect(got[0].config?.['words.calculator.dragLock']).toBe(false);
  });

  it('moves a key’s localStorage values once: the settings the user has not set', async () => {
    const { sync, memento, updates } = fakes({ 'bitsmixer.sheet.dragLock': true });
    const page = sync.attach(() => undefined);
    page.receive({
      type: 'bineye.settings.migrate',
      key: 'tool-bitsmixer-settings',
      config: { 'bitsmixer.sheet.dragLock': false, 'bitsmixer.embedAddedFilesUpTo': 64 },
      state: { version: 1, picker: { width: 300 } },
    });
    // Another webview's values for the same key come too late
    page.receive({
      type: 'bineye.settings.migrate',
      key: 'tool-bitsmixer-settings',
      config: { 'bitsmixer.embedAddedFilesUpTo': 4 },
    });
    await sync.settled();
    expect(updates).toEqual([['bitsmixer.embedAddedFilesUpTo', 64]]);
    expect(memento.get(APP_STATE_KEY)).toEqual({
      'tool-bitsmixer-settings': { version: 1, picker: { width: 300 } },
    });
    expect(memento.get(MIGRATED_KEY)).toEqual(['tool-bitsmixer-settings']);
  });

  it('ignores the pages’ other messages', () => {
    const { sync } = fakes();
    const page = sync.attach(() => undefined);
    expect(page.receive({ type: 'ready', protocol: 3 })).toBe(false);
    expect(page.receive({ type: 'bm', id: 1, op: 'ready' })).toBe(false);
  });
});
