/**
 * @jest-environment node
 *
 * What a static page of the documentation has to hold, and where its file is
 */
import type { DocPage } from '../../src-shared/typescript/docs/page';
import { missingWords } from './static-page-check';

const page: DocPage = {
  address: '/help/en/guides/app/a',
  kind: 'guide',
  section: 'app',
  title: 'A & B',
  description: ['Two letters'],
  trail: [],
  search: { aliases: [], words: [] },
  body: [
    { kind: 'list', start: 1, items: [[{ kind: 'paragraph', children: ['Press it'] }]] },
    {
      kind: 'paragraph',
      children: [
        {
          kind: 'component',
          name: 'Setting',
          data: { title: 'Grid', section: 'General', address: '/settings' },
        },
        { kind: 'link', href: 'https://example.com/a', children: ['outside'] },
      ],
    },
  ],
};

const HTML =
  '<h1>A &amp; B</h1><p>Two letters</p><ol><li>Press it</li></ol>' +
  '<p><a href="/settings">Grid</a><a href="https://example.com/a">outside</a></p>';

it('a page with every word of its text form lacks none', () => {
  expect(missingWords(HTML, page)).toEqual([]);
});

it('a key that only a Mac has isn’t missing, another system’s is', () => {
  const data = { ways: [['Delete']], mac: [['Delete'], ['Backspace']] };
  const keys: DocPage = {
    ...page,
    body: [{ kind: 'paragraph', children: [{ kind: 'component', name: 'Keys', data }] }],
  };
  expect(missingWords(`${HTML}<kbd>Delete</kbd>`, keys)).toEqual([]);
  expect(missingWords(HTML, keys)).toEqual(['delete']);
});

it('a word that isn’t in the page’s text is missing, also when markup has it', () => {
  expect(missingWords(HTML.replace('Two letters', '<b class="letters">Two</b>'), page)).toEqual([
    'letters',
  ]);
  expect(missingWords('', page)).toContain('press');
});
