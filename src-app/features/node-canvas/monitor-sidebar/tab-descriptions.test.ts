import { tabDescriptions, type TabSource } from './tab-descriptions';

const sources: Record<string, TabSource | null> = {
  a: { node: 'Base64 decode', output: 'Value' },
  b: { node: 'Gunzip', output: 'Value' },
  c: { node: 'Query', output: 'Values' },
  d: { node: 'Query', output: 'Matches' },
  e: null,
  f: { node: 'Hash', output: 'Value' },
  g: { node: 'Number', output: '' },
};
const of = (id: string) => sources[id] ?? null;

it('describes only tabs whose title another tab has', () => {
  const d = tabDescriptions(
    [
      { id: 'a', title: 'Text' },
      { id: 'b', title: 'Text' },
      { id: 'f', title: 'Hex' },
    ],
    of
  );
  expect([...d]).toEqual([
    ['a', 'Base64 decode'],
    ['b', 'Gunzip'],
  ]);
});

it('leaves out the name of an output that has none', () => {
  const tabs = ['g', 'g2'].map(id => ({ id, title: 'Number' }));
  expect([...tabDescriptions(tabs, () => of('g')).values()]).toEqual(['Number', 'Number']);
});

it("adds the output's name when the source titles are the same too", () => {
  const d = tabDescriptions(
    [
      { id: 'a', title: 'Tree' },
      { id: 'c', title: 'Tree' },
      { id: 'd', title: 'Tree' },
      { id: 'e', title: 'Tree' },
    ],
    of
  );
  expect(d.get('a')).toBe('Base64 decode');
  expect(d.get('c')).toBe('Query · Values');
  expect(d.get('d')).toBe('Query · Matches');
  // Nothing wired in: nothing to tell it by
  expect(d.has('e')).toBe(false);
});
