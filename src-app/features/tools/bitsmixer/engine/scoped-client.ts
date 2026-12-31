/**
 * The engine as the shown sheet sees it: the sheet's own node ids in its requests, its statuses and its
 * errors, whatever instance the sheet is open from.
 */
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { BmRequestOptions } from '@shared/tools/bitsmixer/client/types';
import { stepOptions } from '@/bitsmixer/stores/chain-step';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { chainInputEnd } from '@/bitsmixer/stores/open-chain';
import type { ValueAsks } from './value-asks';
import type { BmNodeStatus } from '@shared/tools/bitsmixer/client/types';

/**
 * An engine node an error names, as the shown sheet names it: inside an instance, the id under the
 * instance's path (`n5/rev` → `rev`; `n5/part/dec` → `part/dec`, the inner instance's); a node
 * outside the path keeps its engine path behind a `/` (`/src`), never an id of the shown sheet
 */
export function shownErrorNode(prefix: string, node: string | undefined): string | undefined {
  if (!prefix || node === undefined) return node;
  return node.startsWith(prefix) ? node.slice(prefix.length) : '/' + node;
}

/** The engine's own name of a node that an error of the shown sheet names (`shownErrorNode`) */
export function enginePath(prefix: string, node: string): string {
  if (!prefix) return node;
  return node.startsWith('/') ? node.slice(1) : prefix + node;
}

export function shownStatus(prefix: string, st: BmNodeStatus): BmNodeStatus {
  if (!prefix || !st.error?.node) return st;
  return { ...st, error: { ...st.error, node: shownErrorNode(prefix, st.error.node) } };
}

/**
 * A shown node's value in the engine: under the instance's path; a Chain input's is what feeds the
 * instance's port (it has no engine node of its own inside an instance)
 */
export function engineEnd(prefix: string, node: string, port: string | undefined) {
  if (!prefix) return { node, port };
  const shown = useSheetStore.getState().nodes.find(n => n.id === node);
  // Under an instance run per item or repeating, a Chain input's value is its item's (or its
  // pass's): the engine gives it by the node's own path
  if (shown?.kind === 'chainInput' && Object.keys(stepOptions(prefix + node)).length)
    return { node: prefix + node, port };
  if (shown?.kind === 'chainInput') {
    const end = chainInputEnd(node);
    if (end) return { node: end.node, port: end.port === 'out' ? undefined : end.port };
  }
  return { node: prefix + node, port };
}

export interface ScopedOptions {
  /** For what the user asks for, as a copy, a save or a field opened (`BmRequestOptions.now`) */
  now?: boolean;
  /** The secrets' nodes whose values the asker may show or write (`BmRequestOptions.shown`) */
  shown?: readonly string[];
}

/**
 * A client whose node ids are the shown sheet's: inside a definition opened from an instance,
 * each is the engine's under the instance's path (its prefix and the id). A window asked while
 * the engine's value isn't the page's ends as stale (`asks`); a write doesn't, as nothing may be
 * written once it has ended: who writes checks each piece itself (steady-reads.ts)
 */
export function scopedClient(
  client: BmClient,
  prefix: () => string,
  asks: ValueAsks,
  { now = false, shown }: ScopedOptions = {}
): BmClient {
  // Under an instance run per item or repeating: the item and pass the stepper shows
  const ask = <O>(node: string, port: string | undefined, options: O) => {
    const end = engineEnd(prefix(), node, port);
    return {
      ...end,
      options: { ...options, ...stepOptions(end.node), ...(shown ? { shown } : {}) },
    };
  };
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === 'request')
        return (
          node: string,
          port: string | undefined,
          offset: number,
          length: number,
          options: BmRequestOptions = {}
        ) => {
          const own = ask(node, port, options);
          return asks.ask(node, own.node, own.port, value =>
            target.request(own.node, own.port, offset, length, { ...own.options, value, now })
          );
        };
      if (prop === 'writeValue')
        return (
          ...[node, port, offset, length, into, options]: Parameters<BmClient['writeValue']>
        ) => {
          const own = ask(node, port, options);
          return target.writeValue(own.node, own.port, offset, length, into, own.options);
        };
      if (prop === 'cancelNode') return (node: string) => target.cancelNode(prefix() + node);
      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}
