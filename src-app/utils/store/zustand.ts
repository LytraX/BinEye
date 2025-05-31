import { PersistStorage } from 'zustand/middleware';
import superjson, { SuperJSON } from 'superjson';
import { BitInt } from '@data-access/bitint';

SuperJSON.registerCustom<BitInt, string>(
  {
    isApplicable: (v): v is BitInt => v instanceof BitInt,
    serialize: v => v.toJSON() ?? '',
    deserialize: v => BitInt.fromJSON(v),
  },
  'bitint'
);

export function createStorageSuperJson<T>() {
  return {
    getItem: (key: string) => {
      const str = localStorage.getItem(key);
      if (!str) return null;
      return superjson.parse(str);
    },
    setItem: (key: string, value: string) => {
      localStorage.setItem(key, superjson.stringify(value));
    },
    removeItem: (key: string) => localStorage.removeItem(key),
  } as unknown as PersistStorage<T>;
}
