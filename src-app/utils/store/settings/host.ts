/**
 * Where a settings key is kept (docs/en/architecture/SETTINGS.md, "Per host"): a `SettingsHost`
 * reads a key's value over its defaults, writes the leaves that changed over what is stored now,
 * and says when another window changed it. The web and the desktop keep a key as a JSON string
 * in a `KeyValueStorage` (this file); VS Code keeps it in its configuration (vscode-host.ts).
 */
import { keepUnreadable, type KeyValueStorage } from '../host-storage';
import {
  applyChanges,
  readSettingsValue,
  storedForm,
  type LeafChange,
  type SettingsDefinition,
} from './schema';

export interface SettingsHost {
  /** The key's value: what is stored, over the defaults; the defaults when nothing readable is */
  read<T extends object>(def: SettingsDefinition<T>): T;
  /** The changed leaves written over the value stored now: another window's other leaves stay */
  write<T extends object>(def: SettingsDefinition<T>, changes: readonly LeafChange[]): void;
  /** `onChange` when another window (or VS Code's Settings) changed the key; the unsubscribe */
  watch(key: string, onChange: () => void): () => void;
  /** A key kept as a plain string (no JSON, no version): `bineye.lastTool` */
  readText(key: string): string | null;
  writeText(key: string, text: string): void;
}

/** A key's listeners, told when the key changed elsewhere */
export class Watchers {
  private readonly byKey = new Map<string, Set<() => void>>();

  add(key: string, onChange: () => void): () => void {
    let set = this.byKey.get(key);
    if (!set) this.byKey.set(key, (set = new Set()));
    set.add(onChange);
    return () => set.delete(onChange);
  }

  /** The keys listened to */
  keys(): string[] {
    return [...this.byKey.keys()];
  }

  /** Tell the listeners of `keys` (every key's when null) */
  notify(keys: readonly string[] | null): void {
    for (const key of keys ?? this.keys()) this.byKey.get(key)?.forEach(fn => fn());
  }
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * A host over a key-value storage. `subscribe` reports the keys another window changed (all of
 * them when null): the `storage` event on the web, a read of the storage file on the desktop.
 * `beforeWrite` runs first in each write: the desktop takes in other windows' writes there, so the
 * changed leaves go over the key as it is stored now, not over an older copy.
 */
export function storageSettingsHost(
  storage: KeyValueStorage,
  subscribe: (changed: (keys: readonly string[] | null) => void) => void = () => undefined,
  beforeWrite: () => void = () => undefined
): SettingsHost & { watchers: Watchers } {
  const watchers = new Watchers();
  subscribe(keys => watchers.notify(keys));

  /** The stored value read; `keep`: an unreadable one is kept aside under its own key */
  function read<T extends object>(def: SettingsDefinition<T>, keep: boolean): T {
    const raw = storage.getItem(def.key);
    if (raw === null) return def.defaults();
    const result = readSettingsValue(def, parse(raw));
    if (result.ok) return result.value;
    if (keep) keepUnreadable(storage, def.key, raw);
    return def.defaults();
  }

  return {
    watchers,
    read: def => read(def, true),
    write(def, changes) {
      if (changes.length === 0) return;
      beforeWrite();
      const raw = storage.getItem(def.key);
      const next = readSettingsValue(def, applyChanges(read(def, false), changes));
      if (!next.ok) return;
      const text = JSON.stringify(
        storedForm(def, raw === null ? undefined : parse(raw), next.value)
      );
      if (text !== raw) storage.setItem(def.key, text);
    },
    watch: (key, onChange) => watchers.add(key, onChange),
    readText: key => storage.getItem(key),
    writeText(key, text) {
      if (storage.getItem(key) !== text) storage.setItem(key, text);
    },
  };
}
