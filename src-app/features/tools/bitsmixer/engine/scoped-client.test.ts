import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { scopedClient } from './scoped-client';

/** A read's answer, or its error's code, when the node's value has these names at its ends */
async function read(asked: string | null | undefined, answered: string | null | undefined) {
  let name = asked;
  const client = {
    request: () => ({ id: 1, cancel: () => undefined, result: Promise.resolve('bytes') }),
  } as unknown as BmClient;
  const r = scopedClient(
    client,
    () => '',
    () => name
  ).request('n', undefined, 0, 16);
  name = answered;
  return r.result.catch((error: { code: string }) => error.code);
}

it('gives a value’s bytes only when it was one value all the time', async () => {
  expect(await read('a', 'a')).toBe('bytes');
  expect(await read(undefined, undefined)).toBe('bytes');
  // Changed meanwhile, on its way at the request, on its way at the answer
  expect(await read('a', 'b')).toBe('stale');
  expect(await read(null, 'b')).toBe('stale');
  expect(await read('a', null)).toBe('stale');
});
