/**
 * The settings in VS Code (docs/en/architecture/SETTINGS.md, "VS Code"): a key's leaves that are
 * VS Code settings live in VS Code's configuration (`bineye.*`), the rest of the key (app state:
 * the picker's width, the last tool) in the extension's `globalState`. The extension gives both in
 * the webview's HTML at load, so a key reads synchronously; a change made here is posted to the
 * extension, which writes it; a change made elsewhere (VS Code's Settings, another webview) comes
 * back as `bineye.settings.changed`.
 *
 * Migration: values a key had in this webview's own `localStorage` (where the settings were kept
 * before) are posted once, the first time the key is read, if the extension hasn't moved that key
 * yet; the extension writes the ones the user hasn't set.
 */
import { isPlainObject } from '@shared/utils/object';
import {
  isSettingsChangedMessage,
  isValidSettingValue,
  leafAt,
  SETTINGS_META,
  withLeaf,
  type SettingsSnapshot,
  type StatePatch,
  type VsCodeSettingName,
} from '@shared/settings/vscode-settings';
import type { KeyValueStorage } from '../host-storage';
import { Watchers, type SettingsHost } from './host';
import {
  readSettingsValue,
  sameJson,
  samePath,
  type SettingsDefinition,
  type VsCodeLeaf,
} from './schema';

type Leaves = [VsCodeSettingName, VsCodeLeaf][];

function leavesOf<T extends object>(def: SettingsDefinition<T>): Leaves {
  return Object.entries(def.vscode ?? {}) as Leaves;
}

/** `value` without the leaves VS Code's configuration keeps */
function withoutConfigLeaves(value: unknown, leaves: Leaves): unknown {
  let out = value;
  for (const [, leaf] of leaves) out = withLeaf(out, leaf.path, undefined);
  return out;
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** An empty snapshot: the defaults everywhere (a page without the extension's meta tag) */
export function emptySnapshot(): SettingsSnapshot {
  return { config: {}, state: {}, migrated: [], userSet: [] };
}

/**
 * The host. `post` sends to the extension; `listen` gives the extension's messages; `legacy` is
 * the webview's `localStorage`, read for the migration only.
 */
export function vscodeSettingsHost(
  snapshot: SettingsSnapshot,
  post: (message: unknown) => void,
  listen: (onMessage: (message: unknown) => void) => void,
  legacy: KeyValueStorage | null
): SettingsHost & { watchers: Watchers } {
  const config: Partial<Record<VsCodeSettingName, unknown>> = { ...snapshot.config };
  const state: Record<string, unknown> = { ...snapshot.state };
  const migrated = new Set(snapshot.migrated);
  const userSet = new Set(snapshot.userSet);
  const watchers = new Watchers();

  listen(message => {
    if (!isSettingsChangedMessage(message)) return;
    if (message.config) Object.assign(config, message.config);
    // A key's state as null: none is kept
    for (const [key, value] of Object.entries(message.state ?? {})) {
      if (value === null) delete state[key];
      else state[key] = value;
    }
    message.migrated?.forEach(key => migrated.add(key));
    if (message.userSet) {
      userSet.clear();
      message.userSet.forEach(name => userSet.add(name));
    }
    watchers.notify(message.state && !message.config ? Object.keys(message.state) : null);
  });
  // Listening: the extension answers with what changed since the snapshot
  post({ type: 'bineye.settings.ready' });

  /** The key's value as stored: its state with the configuration's leaves over it */
  function composed<T extends object>(def: SettingsDefinition<T>): unknown {
    const stored = state[def.key];
    let value: unknown = isPlainObject(stored) ? stored : {};
    for (const [name, leaf] of leavesOf(def)) {
      const v = config[name];
      const valid = v !== undefined && isValidSettingValue(name, v);
      value = withLeaf(value, leaf.path, valid ? (leaf.fromConfig?.(v) ?? v) : undefined);
    }
    return value;
  }

  /** The key's `localStorage` value moved, once: the settings the user hasn't set, the state */
  function migrate<T extends object>(def: SettingsDefinition<T>): void {
    if (migrated.has(def.key) || !legacy) return;
    let raw: string | null;
    try {
      raw = legacy.getItem(def.key);
    } catch {
      raw = null;
    }
    if (raw === null) return;
    migrated.add(def.key);
    // An unreadable value moves nothing, and leaves the key to another webview's readable one
    const read = readSettingsValue(def, parse(raw));
    if (!read.ok) return;
    const defaults = def.defaults();
    const leaves = leavesOf(def);
    const moved: Partial<Record<VsCodeSettingName, unknown>> = {};
    for (const [name, leaf] of leaves) {
      const v = leafAt(read.value, leaf.path);
      if (userSet.has(name) || sameJson(v, leafAt(defaults, leaf.path))) continue;
      const cv = leaf.toConfig?.(v) ?? v;
      if (isValidSettingValue(name, cv)) moved[name] = config[name] = cv;
    }
    let movedState: unknown;
    const rest = withoutConfigLeaves(read.value, leaves);
    if (
      state[def.key] === undefined &&
      !sameJson(rest, withoutConfigLeaves(defaults, leaves)) &&
      isPlainObject(rest)
    ) {
      movedState = state[def.key] = { version: def.version, ...rest };
    }
    post({ type: 'bineye.settings.migrate', key: def.key, config: moved, state: movedState });
  }

  /** The stored entries that `fix` leaves out (one past a limit): they go with the next write */
  function dropUnread<T extends object>(def: SettingsDefinition<T>): StatePatch[] {
    const read = readSettingsValue(def, composed(def));
    if (!read.ok) return [];
    return (def.entries ?? []).flatMap(path => {
      const used = leafAt(read.value, path) as Record<string, unknown>;
      const stored = Object.keys(leafAt(state[def.key], path) ?? {});
      return stored
        .filter(id => used[id] === undefined)
        .map(id => {
          const patch = { key: def.key, path: [...path, id] };
          state[def.key] = withLeaf(state[def.key], patch.path, undefined);
          return patch;
        });
    });
  }

  return {
    watchers,
    read(def) {
      migrate(def);
      const result = readSettingsValue(def, composed(def));
      return result.ok ? result.value : def.defaults();
    },
    write(def, changes) {
      const leaves = leavesOf(def);
      const out: Partial<Record<VsCodeSettingName, unknown>> = {};
      const patches: StatePatch[] = [];
      for (const change of changes) {
        const hit = leaves.find(([, leaf]) => samePath(leaf.path, change.path));
        if (hit) {
          const [name, leaf] = hit;
          const cv = leaf.toConfig?.(change.value) ?? change.value;
          if (sameJson(cv, config[name])) continue;
          out[name] = config[name] = cv;
          userSet.add(name);
        } else {
          patches.push({ key: def.key, path: change.path, value: change.value });
          state[def.key] = withLeaf(state[def.key], change.path, change.value);
        }
      }
      if (patches.length) patches.push(...dropUnread(def));
      const kept = state[def.key];
      if (patches.length && isPlainObject(kept) && kept.version === undefined) {
        patches.push({ key: def.key, path: ['version'], value: def.version });
        state[def.key] = { ...kept, version: def.version };
      }
      if (Object.keys(out).length === 0 && patches.length === 0) return;
      post({
        type: 'bineye.settings.update',
        ...(Object.keys(out).length ? { config: out } : {}),
        ...(patches.length ? { state: patches } : {}),
      });
    },
    watch: (key, onChange) => watchers.add(key, onChange),
    readText(key) {
      const v = state[key];
      return typeof v === 'string' ? v : null;
    },
    writeText(key, text) {
      if (state[key] === text) return;
      state[key] = text;
      post({ type: 'bineye.settings.update', state: [{ key, path: [], value: text }] });
    },
  };
}

/** The snapshot in the page's meta tag; an empty one when it's missing or unreadable */
export function snapshotFromMeta(doc: Document | undefined): SettingsSnapshot {
  const content = doc?.querySelector?.(`meta[name="${SETTINGS_META}"]`)?.getAttribute('content');
  if (!content) return emptySnapshot();
  const value = parse(content);
  if (!isPlainObject(value)) return emptySnapshot();
  const list = (v: unknown) =>
    Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
  return {
    config: isPlainObject(value.config) ? value.config : {},
    state: isPlainObject(value.state) ? value.state : {},
    migrated: list(value.migrated),
    userSet: list(value.userSet) as VsCodeSettingName[],
  };
}
