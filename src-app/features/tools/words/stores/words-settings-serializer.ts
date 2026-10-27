import type { SerializationStrategy } from 'valtio-persist';
import { keepUnreadable, KeyValueStorage, localStorageStorage } from '@utils/store/host-storage';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A JSON object whose `sheets` and `sheets.calculator`, when present, are objects */
function isReadable(value: unknown): boolean {
  if (!isObject(value)) return false;
  if (value.sheets === undefined) return true;
  if (!isObject(value.sheets)) return false;
  return value.sheets.calculator === undefined || isObject(value.sheets.calculator);
}

/**
 * The settings' JSON serialization (what valtio-persist's default writes for plain data). A stored
 * value that can't be read is kept under `<key>.unreadable.<ISO timestamp>` and the defaults are
 * used, instead of `persist()` rejecting and the settings module failing to load.
 */
export function createSettingsSerializer<T extends object>(
  key: string,
  storage: KeyValueStorage = localStorageStorage
): SerializationStrategy<T, false> {
  return {
    isAsync: false,
    serialize: state => JSON.stringify(state),
    deserialize: data => {
      let value: unknown;

      try {
        value = JSON.parse(data);
      } catch {
        value = undefined;
      }

      if (isReadable(value)) {
        return value as T;
      }

      keepUnreadable(storage, key, data);
      // valtio-persist uses the initial state when there is nothing stored
      return null as unknown as T;
    },
  };
}
