import { Context, PropsWithChildren, useContext, useRef } from 'react';
import { StoreApi } from 'zustand';
import { useStoreWithEqualityFn } from 'zustand/traditional';
import { PersistStorage } from 'zustand/middleware';
import superjson, { SuperJSON } from 'superjson';
import { SignMap } from '@shared/data-access/signmap';
import { BitInt } from '@shared/data-access/bitint';
import { CalculatorSheet } from '@data-access/calculatorsheet';
import { BitsSheet } from '@data-access/bitssheet';
import { ScrollMap } from '@data-access/scrollmap';
import { vscodeApi } from '@utils/system';

export function createStoreContextHook<S>(context: Context<StoreApi<S>>) {
  return function <T>(selector: (state: S) => T, equalityFn?: (left: T, right: T) => boolean) {
    const store = useContext(context);
    if (!store) {
      throw new Error('Missing StoreProvider');
    }
    return useStoreWithEqualityFn(store, selector, equalityFn);
  };
}

export function createStoreContextProvider<S>(store: StoreApi<S>, context: Context<StoreApi<S>>) {
  return function StoreContextProvider({ children }: PropsWithChildren) {
    const storeRef = useRef(store);

    return <context.Provider value={storeRef.current}>{children}</context.Provider>;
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

    return <context.Provider value={storeRef.current}>{children}</context.Provider>;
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

SuperJSON.registerCustom<CalculatorSheet, string>(
  {
    isApplicable: (v): v is CalculatorSheet => v instanceof CalculatorSheet,
    serialize: v => v.toJSON() ?? '',
    deserialize: v => CalculatorSheet.fromJSON(v),
  },
  'calculatorsheet'
);

SuperJSON.registerCustom<ScrollMap, string>(
  {
    isApplicable: (v): v is ScrollMap => v instanceof ScrollMap,
    serialize: v => v.toJSON() ?? '',
    deserialize: v => ScrollMap.fromJSON(v),
  },
  'scrollmap'
);

SuperJSON.registerCustom<SignMap, string>(
  {
    isApplicable: (v): v is SignMap => v instanceof SignMap,
    serialize: v => v.toJSON() ?? '',
    deserialize: v => SignMap.fromJSON(v),
  },
  'signmap'
);

// Webview state: one serialized string per storage key
type VsCodeState = Record<string, string | undefined>;

export function createStorageSuperJson<T>() {
  return {
    getItem: (key: string): Partial<T> | null => {
      let str: string | null = null;

      if (vscodeApi) {
        const state = vscodeApi.getState<VsCodeState>() || {};
        str = state[key] ?? null;
      } else {
        str = localStorage.getItem(key);
      }

      if (!str) {
        return null;
      }

      return superjson.parse<Partial<T> | null>(str);
    },

    setItem: (key: string, value: Partial<T>) => {
      const serialized = superjson.stringify(value);

      if (vscodeApi) {
        const state = vscodeApi.getState<VsCodeState>() || {};
        state[key] = serialized;
        vscodeApi.setState(state);
      } else {
        localStorage.setItem(key, serialized);
      }
    },

    removeItem: (key: string) => {
      if (vscodeApi) {
        const state = vscodeApi.getState<VsCodeState>();

        if (state === undefined || state === null) return;

        if (!Object.prototype.hasOwnProperty.call(state, key)) return;

        delete state[key];
        vscodeApi.setState(state);
      } else {
        localStorage.removeItem(key);
      }
    },
  } as unknown as PersistStorage<T>;
}
