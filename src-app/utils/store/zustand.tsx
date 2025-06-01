import { Context, PropsWithChildren, useContext, useRef } from 'react';
import { StoreApi } from 'zustand';
import { useStoreWithEqualityFn } from 'zustand/traditional';
import { PersistStorage } from 'zustand/middleware';
import superjson, { SuperJSON } from 'superjson';
import { BitInt } from '@data-access/bitint';
import { BitsSheet } from '@data-access/bitssheet';

export function createStoreContextHook<S>(context: Context<StoreApi<S>>) {
  return function <T>(
    selector: (state: S) => T,
    equalityFn?: (left: T, right: T) => boolean
  ) {
    const store = useContext(context);
    if (!store) {
      throw new Error('Missing StoreProvider');
    }
    return useStoreWithEqualityFn(store, selector, equalityFn);
  };
}

export function createStoreContextProvider<S>(
  store: StoreApi<S>,
  context: Context<StoreApi<S>>
) {
  return function StoreContextProvider({ children }: PropsWithChildren) {
    const storeRef = useRef(store);

    return (
      <context.Provider value={storeRef.current}>{children}</context.Provider>
    );
  };
}

export function createAtomicStoreContextProvider<S>(
  createStore: (initProps?: Partial<S>) => StoreApi<S>,
  context: Context<StoreApi<S>>
) {
  return function StoreContextProvider({
    init,
    children,
  }: PropsWithChildren<{ init?: Partial<S> }>) {
    const storeRef = useRef(createStore(init));

    return (
      <context.Provider value={storeRef.current}>{children}</context.Provider>
    );
  };
}

SuperJSON.registerCustom<BitInt, string>(
  {
    isApplicable: (v): v is BitInt => v instanceof BitInt,
    serialize: v => v.toJSON() ?? '',
    deserialize: v => BitInt.fromJSON(v),
  },
  'bitint'
);

SuperJSON.registerCustom<BitsSheet, string>(
  {
    isApplicable: (v): v is BitsSheet => v instanceof BitsSheet,
    serialize: v => v.toJSON() ?? '',
    deserialize: v => BitsSheet.fromJSON(v),
  },
  'bitssheet'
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
