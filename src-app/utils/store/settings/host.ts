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
  /** The changed leaves written over the value stored: another window's other leaves stay */
  write<T extends object>(def: SettingsDefinition<T>, changes: readonly LeafChange[]): void;
  /** `onChange` when another window (or VS Code's Settings) changed the key; the unsubscribe */
  watch(key: string, onChange: () => void): () => void;
  /** What other windows wrote is taken in now, on a host that isn't told of it at once */
  refresh?(): void;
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

/** A key's text with the changes made in it; over the defaults when there is none, or an unreadable one */
function withChanges<T extends object>(
  def: SettingsDefinition<T>,
  raw: string | null,
  changes: readonly LeafChange[]
): string | null {
  const stored = raw === null ? undefined : parse(raw);
  const read = readSettingsValue(def, stored);
  const next = readSettingsValue(def, applyChanges(read.ok ? read.value : def.defaults(), changes));
  return next.ok ? JSON.stringify(storedForm(def, stored, next.value)) : raw;
}

/**
 * A host over a key-value storage. `subscribe` reports the keys another window changed (all of
 * them when null): the `storage` event on the web, a read of the storage file on the desktop.
 * `update` changes a key: `change` gives its new text from the one stored. The desktop may call it again
 * on what another window wrote meanwhile, so it works from the text it is given alone.
 */
export function storageSettingsHost(
  storage: KeyValueStorage,
  subscribe: (changed: (keys: readonly string[] | null) => void) => void = () => undefined,
  update: (key: string, change: (raw: string | null) => string | null) => void = (key, change) => {
    const raw = storage.getItem(key);
    const text = change(raw);
    if (text !== null && text !== raw) storage.setItem(key, text);
  }
): SettingsHost & { watchers: Watchers } {
  const watchers = new Watchers();
  subscribe(keys => watchers.notify(keys));

  return {
    watchers,
    read(def) {
      const raw = storage.getItem(def.key);
      if (raw === null) return def.defaults();
      const result = readSettingsValue(def, parse(raw));
      if (!result.ok) keepUnreadable(storage, def.key, raw);
      return result.ok ? result.value : def.defaults();
    },
    write(def, changes) {
      if (changes.length > 0) update(def.key, raw => withChanges(def, raw, changes));
    },
    watch: (key, onChange) => watchers.add(key, onChange),
    readText: key => storage.getItem(key),
    writeText(key, text) {
      if (storage.getItem(key) !== text) storage.setItem(key, text);
    },
  };
}
