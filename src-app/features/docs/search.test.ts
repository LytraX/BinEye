/** What the documentation's search finds first */
import entries from 'virtual:bineye-docs/search';
import { searchable, searchDocs } from './search';

const hits = searchable(entries);
const titles = (query: string) => searchDocs(hits, query).map(entry => entry.title);

it('an exact title comes first, whatever else has the words', () => {
  for (const title of ['Base64 decode', 'XOR', 'Query', 'Merge', 'NOT'])
    expect([title, titles(title.toLowerCase())[0]]).toEqual([title, title]);
});

it('the systems’ names find their install notes first', () => {
  for (const name of ['windows', 'macos', 'linux'])
    expect(searchDocs(hits, name)[0].address).toBe(`/help/en/install/${name}`);
});

it('every page is found by its title, and an op by its id', () => {
  for (const { title, address, id } of entries) {
    expect(searchDocs(hits, title).map(entry => entry.address)).toContain(address);
    if (id) expect(searchDocs(hits, id).map(entry => entry.address)).toContain(address);
  }
});

it('another name that is exactly the query comes before titles that only have it in them', () => {
  const [op] = entries.filter(
    ({ aliases }) =>
      aliases.length &&
      !entries.some(other => other.title.toLowerCase() === aliases[0].toLowerCase())
  );
  const [first] = searchDocs(hits, op.aliases[0]);
  const names = first.aliases.map(alias => alias.toLowerCase());
  expect(names).toContain(op.aliases[0].toLowerCase());
});

it('a guide is found by its headings, and a result leads to the heading', () => {
  const found = searchDocs(hits, 'Change a bit');
  expect(found[0].address).toBe('/help/en/guides/words/bits-sheet#change-a-bit');
});

it('nothing typed finds nothing', () => {
  expect(titles('   ')).toEqual([]);
});
