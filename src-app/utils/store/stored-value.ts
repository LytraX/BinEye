/**
 * A setting kept as text under a key of its own in the settings' storage, which the agents' server
 * reads there too (src-shared/cpp/running/settings.cpp). On the desktop another window may change
 * it: what its storage takes in shows here
 */
import { useSyncExternalStore } from 'react';
import { desktop, settingsStorage } from './host-storage';

export interface StoredValue<T> {
  get: () => T;
  set: (value: T) => void;
  use: () => T;
}

export function storedValue<T>(
  key: string,
  parse: (text: string | null) => T,
  write: (value: T) => string
): StoredValue<T> {
  const listeners = new Set<() => void>();
  let text = settingsStorage.getItem(key);
  let value = parse(text);
  const get = () => {
    const now = settingsStorage.getItem(key);
    if (now !== text) {
      text = now;
      value = parse(now);
    }
    return value;
  };
  return {
    get,
    set(next) {
      text = write(next);
      value = next;
      settingsStorage.setItem(key, text);
      listeners.forEach(fn => fn());
    },
    use: () =>
      useSyncExternalStore(fn => {
        listeners.add(fn);
        const unhear = desktop?.onTakenIn(keys => keys.includes(key) && fn());
        return () => {
          listeners.delete(fn);
          unhear?.();
        };
      }, get),
  };
}

/** A list kept as JSON: each entry that `read` takes, and none for text that isn't a list */
export function parseList<T>(text: string | null, read: (entry: unknown) => T | null): T[] {
  if (!text) return [];
  try {
    const list: unknown = JSON.parse(text);
    return Array.isArray(list) ? list.flatMap(entry => read(entry) ?? []) : [];
  } catch {
    return [];
  }
}
