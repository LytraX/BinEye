/**
 * A store's value in a component that can be hidden. React keeps a tool mounted while another page
 * is shown (`<Activity>`), stops its subscriptions, and looks for what changed meanwhile only where
 * the component's last render gave the store a new function to read with. One that is the same at
 * each render leaves the old value on the screen until something else draws it. So these give a new
 * one each time, and every read with a function of its own name goes through them (ESLint's
 * `shown-value/new-reader`).
 */
import { useSyncExternalStore } from 'react';
import type { StoreApi, UseBoundStore } from 'zustand';

/**
 * `useSyncExternalStore`, whatever `read` is. `onServer`: the value in the documentation's static
 * pages; React refuses to draw a component there without it
 */
export function useSnapshot<T>(
  subscribe: (changed: () => void) => () => void,
  read: () => T,
  onServer?: () => T
): T {
  return useSyncExternalStore(subscribe, () => read(), onServer);
}

/**
 * A zustand store read with a selector that has a name. One that makes a new object each time gives
 * a new one at each render, which an effect or a memo would see as a change
 */
export function useSelected<State, T>(
  useStore: UseBoundStore<StoreApi<State>>,
  select: (state: State) => T
): T {
  return useStore(state => select(state));
}
