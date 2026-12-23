/** @jest-environment node */
import { brokenPageLinks, brokenSourceLinks, headingAnchors } from './check-anchors';

const PAGES: Record<string, string> = {
  'docs/en/HOST.md': '# Host\n\n## VS Code\n\n## Bindings\n',
  'docs/en/deep/HOST.md': '# Deep\n\n## Only here\n',
  'docs/en/a.md': '# A page\n\n## Tests\n\n## Tests\n',
};
const reading = { read: (file: string) => PAGES[file] };
const inPage = (text: string) =>
  brokenPageLinks([{ file: 'docs/en/a.md', text }], {
    read: file => (file === 'docs/en/a.md' ? `${PAGES[file]}${text}` : PAGES[file]),
  });
const inSource = (text: string) =>
  brokenSourceLinks([{ file: 'src/x.ts', line: 7, text }], Object.keys(PAGES), reading);

it.each([
  ['## The `Save to file` node', 'the-save-to-file-node'],
  ['## 2. Measure: the walker', '2-measure-the-walker'],
  ['### PNG against the screen (browser, CDP)', 'png-against-the-screen-browser-cdp'],
  ['## A [link](x.md#y), *stressed* and **bold**', 'a-link-stressed-and-bold'],
  ['## _Stressed_ and snake_case_name', 'stressed-and-snake_case_name'],
  ['## `Array<T>` stays, <b>tags</b> go', 'arrayt-stays-tags-go'],
  ['## A – B', 'a--b'],
  ['## Closed ##', 'closed'],
  ['## Ελληνικά', 'ελληνικά'],
])('%s is #%s', (heading, anchor) => {
  expect([...headingAnchors(heading)]).toEqual([anchor]);
});

it('numbers repeated headings, and reads none in fenced code', () => {
  const page = '## Tests\n```sh\n# a comment\n```\n## Tests\n## Tests-1\n## Tests\n';
  expect([...headingAnchors(page)]).toEqual(['tests', 'tests-1', 'tests-1-1', 'tests-2']);
});

it.each([
  '[x](HOST.md#vs-code)',
  '[x](./deep/HOST.md#only-here "A title")',
  '[x](#tests-1)',
  '[x]: HOST.md#bindings',
  '[x](https://example.com/a.md#none)',
  '`[x](HOST.md#none)`',
  '```\n[x](HOST.md#none)\n```',
])('a page may have %s', text => {
  expect(inPage(text)).toEqual([]);
});

it.each([
  [
    'a heading that is not there',
    '\n\n[x](HOST.md#none)',
    '3: HOST.md#none: docs/en/HOST.md has no such heading',
  ],
  ['one of its own', '[x](#none)', '1: #none: docs/en/a.md has no such heading'],
  ['a page that is not there', '[x](none.md#a)', '1: none.md#a: there is no docs/en/none.md'],
  ['a definition', '[x]: HOST.md#none', '1: HOST.md#none: docs/en/HOST.md has no such heading'],
  [
    'a link after a code span over two lines',
    '`a\nb` [x](#none)',
    '2: #none: docs/en/a.md has no such heading',
  ],
])('finds %s in a page', (_, text, problem) => {
  expect(inPage(text)).toEqual([`docs/en/a.md:${problem}`]);
});

it.each([
  '// See docs/en/HOST.md#vs-code.',
  ' * ([HOST.md, Bindings](../../docs/en/HOST.md#bindings)): more',
  '// a host refuses (HOST.md#bindings), or HOST.md#only-here',
  '# https://github.com/a/b/blob/master/INSTALL.md#none',
])('a source may have %s', text => {
  expect(inSource(text)).toEqual([]);
});

it.each([
  ['// See docs/en/HOST.md#none.', 'docs/en/HOST.md#none: the page has no such heading'],
  ['// See docs/en/HOST.md#only-here', 'docs/en/HOST.md#only-here: the page has no such heading'],
  ['// (HOST.md#none)', 'HOST.md#none: the page has no such heading'],
  ['// NONE.md#a', 'NONE.md#a: there is no such page'],
])('finds a wrong one in %s', (text, problem) => {
  expect(inSource(text)).toEqual([`src/x.ts:7: ${problem}`]);
});
