/**
 * The engine as the shown sheet sees it: the sheet's own node ids in its requests, its statuses and its
 * errors, whatever instance the sheet is open from.
 */
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmRequestOptions } from '@shared/tools/bitsmixer/client/types';
import { stepOptions } from '@/bitsmixer/stores/chain-step';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { chainInputEnd } from '@/bitsmixer/stores/open-chain';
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

/**
 * A client whose node ids are the shown sheet's: inside a definition opened from an instance,
 * each is the engine's under the instance's path (its prefix and the id).
 *
 * `valueNamed` names the value an engine node has (`GraphSync.inputTaken`): what the engine answers
 * around an edit of the node may be of the value before it or after it, whatever the asker took it
 * for. Such an answer is stale, as the engine says itself of one it knows of, and is asked again.
 */
export function scopedClient(
  client: BmClient,
  prefix: () => string,
  valueNamed: (node: string) => string | null | undefined = () => undefined
): BmClient {
  // Under an instance run per item or repeating: the item and pass the stepper shows
  const ask = <O>(node: string, port: string | undefined, options: O) => {
    const end = engineEnd(prefix(), node, port);
    return { ...end, options: { ...options, ...stepOptions(end.node) } };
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
          const shown = ask(node, port, options);
          const asked = valueNamed(shown.node);
          const r = target.request(shown.node, shown.port, offset, length, shown.options);
          if (asked === undefined) return r;
          const result = r.result.then(w => {
            if (asked !== null && valueNamed(shown.node) === asked) return w;
            throw new BmError('stale', 'the value changed while it was read');
          });
          return { ...r, result };
        };
      if (prop === 'writeValue')
        return (
          ...[node, port, offset, length, into, options]: Parameters<BmClient['writeValue']>
        ) => {
          const shown = ask(node, port, options);
          return target.writeValue(shown.node, shown.port, offset, length, into, shown.options);
        };
      if (prop === 'cancelNode') return (node: string) => target.cancelNode(prefix() + node);
      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}
