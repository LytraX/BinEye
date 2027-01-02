/** An engine that only has values, for the tests of what reads them */
import type { BmClient } from './client';
import { BmError } from './errors';

/** What it has of a node; undefined: an error in the place of a value */
export type ValueOf = (
  node: string,
  port: string
) => Promise<string | undefined> | string | undefined;

export function engineWith(valueOf: ValueOf = () => ''): BmClient {
  const request: BmClient['request'] = (node, port = '', offset, length) => {
    const read = async () => {
      const text = await valueOf(node, port);
      if (text === undefined) throw new BmError('op-error', `no value at ${node}`);
      const whole = new TextEncoder().encode(text);
      const bytes = whole.slice(offset, offset + length);
      return { bytes, offset, size: whole.length, state: 'done' as const };
    };
    return { id: 0, result: read(), cancel: () => undefined };
  };
  const engine: Pick<BmClient, 'request'> = { request };
  return engine as BmClient;
}
