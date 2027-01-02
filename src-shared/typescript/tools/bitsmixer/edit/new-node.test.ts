/** A seed that an op needs is there from the start, each node's its own */
import { newNodeOf, type NewNode } from './new-node';

const placed = (node: NewNode) => {
  const made = newNodeOf(node, { id: 'n1', at: { x: 0, y: 0 }, nodes: [] });
  if (made?.kind !== 'op') throw new Error('not an op');
  return made.params;
};

const PASSWORD = { kind: 'op', op: 'generate.password.make' } as const;

it('a password node has a seed of its own', () => {
  const seeds = [placed(PASSWORD).seed, placed(PASSWORD).seed];
  for (const seed of seeds) expect(seed).toMatch(/^[0-9a-f]{64}$/);
  expect(seeds[0]).not.toBe(seeds[1]);
  expect(placed({ ...PASSWORD, params: { seed: 'mine', length: 8 } })).toMatchObject({
    seed: 'mine',
    length: 8,
    of: 'characters',
  });
});

it('a seed that may be empty stays so', () => {
  expect(placed({ kind: 'op', op: 'generate.uuid.make' }).seed).toBe('');
});
