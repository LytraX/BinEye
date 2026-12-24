/**
 * A settings key as a zustand store (docs/en/architecture/SETTINGS.md, "A store"): read once, when
 * its module loads, through the host; a change is written 100 ms after the last one (or when the
 * storage is flushed: the page hidden, the window closing), as the leaves that changed over what is
 * stored then; a change made in another window is read again and applied at once, without being
 * written back.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import debounce from 'lodash.debounce';
import { onBeforeStorageFlush } from '../host-storage';
import type { SettingsHost } from './host';
import { leafChanges, readSettingsValue, sameJson, type SettingsDefinition } from './schema';

export const WRITE_DELAY = 100;

/** Changes the value: `recipe` gets the current value and returns the next one */
export type SettingsUpdate<T> = (recipe: (value: T) => T) => void;

export type SettingsStore<T extends object, A extends object> = UseBoundStore<StoreApi<T & A>> & {
  /** Write a pending change now */
  flush: () => void;
  /** Take in what other windows wrote, before a change that is made from the value */
  refresh: () => void;
};

/**
 * The store of `def`'s key: its value's fields and the `actions` built on `update`. An update's
 * value is fixed to the limits (`def.fix`) before it is set.
 */
export function createSettingsStore<T extends object, A extends object>(
  def: SettingsDefinition<T>,
  host: SettingsHost,
  actions: (update: SettingsUpdate<T>) => A
): SettingsStore<T, A> {
  const fields = Object.keys(def.defaults());
  const data = (state: T & A): T =>
    Object.fromEntries(fields.map(k => [k, (state as Record<string, unknown>)[k]])) as T;

  /** The value as last written or read: what the next write's changes are counted from */
  let synced = host.read(def);
  let applying = false;

  const store = create<T & A>()(set => ({
    ...synced,
    ...actions(recipe =>
      set(state => {
        const next = readSettingsValue(def, recipe(data(state)));
        return next.ok ? (next.value as Partial<T & A>) : {};
      })
    ),
  }));

  /** Another window's value shown: set without being written back */
  const apply = (value: T) => {
    if (sameJson(value, data(store.getState()))) return;
    applying = true;
    try {
      store.setState(value as Partial<T & A>);
    } finally {
      applying = false;
    }
  };

  const write = debounce(() => {
    const changes = leafChanges(synced, data(store.getState()), def.entries);
    if (changes.length === 0) return;
    host.write(def, changes);
    // What is stored now: these changes over what other windows wrote
    synced = host.read(def);
    apply(synced);
  }, WRITE_DELAY);

  store.subscribe(() => {
    if (!applying) write();
  });
  onBeforeStorageFlush(() => write.flush());

  host.watch(def.key, () => {
    // This window's pending change first, then what is stored now
    write.flush();
    synced = host.read(def);
    apply(synced);
  });

  return Object.assign(store, {
    flush: () => void write.flush(),
    refresh: () => host.refresh?.(),
  });
}
