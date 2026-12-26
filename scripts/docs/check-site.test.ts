/**
 * @jest-environment node
 *
 * The words for the errors' values, and what a tool's nodes need. What a guide may not have, and the links, are tried by
 * check.mjs itself at each run: Jest can't load the Markdown packages.
 */
import type { DocNode } from '../../src-shared/typescript/docs/nodes-reference';
import type { DocPage } from '../../src-shared/typescript/docs/page';
import { errorWordProblems, nodeProblems, pictureProblems, shortcutProblems } from './check-site';

const values = { 'bytes.an.op': ['a', 'offset'], 'bytes.other.op': ['offset'] };

it('a short name needs words, the op’s own or the shared ones', () => {
  expect(errorWordProblems(values, { slots: {}, opSlots: {} })).toEqual([
    expect.stringMatching(/^bytes\.an\.op: the error value "a" has no words/),
  ]);
  expect(errorWordProblems(values, { slots: { a: 'size of A' }, opSlots: {} })).toEqual([]);
  expect(
    errorWordProblems(values, { slots: {}, opSlots: { 'bytes.an.op': { a: 'size of A' } } })
  ).toEqual([]);
});

it('an op’s own word for a value it no longer has is a problem', () => {
  const opSlots = { 'bytes.an.op': { a: 'size of A' }, 'bytes.other.op': { a: 'x', offset: 'y' } };
  expect(errorWordProblems(values, { slots: {}, opSlots })).toEqual([
    expect.stringMatching(/^bytes\.other\.op: no error of it has a value "a"/),
  ]);
  expect(errorWordProblems(values, { slots: { a: 'x' }, opSlots: { gone: { a: 'x' } } })).toEqual([
    expect.stringMatching(/^gone: no error of it has a value "a"/),
  ]);
});

describe('a node of a tool', () => {
  const drawn = { id: 'n', kind: 'op' as const, title: 'AND', category: 'words/bits' };
  const sides = { inputs: [], params: [], outputs: [] };
  const drawing = (text?: string) => ({
    tool: 'words' as const,
    nodes: [{ ...drawn, ...sides, ...(text ? { value: { form: 'text' as const, text } } : {}) }],
    wires: [],
  });
  const node: DocNode = {
    key: 'operation.and',
    name: 'and',
    title: 'And',
    description: 'Each bit is 1 where both have a 1.',
    category: 'words/bits',
    aliases: [],
    inputs: [{ id: 'a', name: 'A', type: 'a number', text: '' }],
    outputs: [],
    settings: [],
    drawing: drawing(),
    examples: [{ id: 'mask', caption: 'A mask', drawing: drawing('5'), document: {} }],
  };
  const problems = (changed: Partial<DocNode>, left: { page?: false; document?: false } = {}) => {
    const { search, ...group } = {
      name: 'logic',
      title: 'Logic',
      line: 'Gates',
      category: 'words/bits',
      search: { aliases: [], words: [] },
    };
    return nodeProblems({
      nodes: [
        {
          tool: 'words',
          sheets: [
            {
              ...group,
              search,
              body: [],
              groups: [{ ...group, nodes: [{ ...node, ...changed }] }],
            },
          ],
        },
      ],
      pages:
        left.page === false
          ? []
          : [{ section: 'words', search: { ...search, id: node.key } } as unknown as DocPage],
      documents: left.document === false ? {} : { 'words/operation.and#mask': {} },
    });
  };

  it('has all it needs', () => expect(problems({})).toEqual([]));

  it.each([
    ['without a page', problems({}, { page: false }), /a node without a page/],
    ['without a description', problems({ description: ' ' }), /without a description/],
    ['without an example', problems({ examples: [] }), /without an example/],
    ['an example that opens nothing', problems({}, { document: false }), /"mask" opens nothing/],
    [
      'an example without a value',
      problems({ examples: [{ ...node.examples[0], drawing: drawing() }] }),
      /"mask" shows no value/,
    ],
  ])('%s is a problem', (_, found, words) => {
    expect(found).toEqual([expect.stringMatching(words)]);
  });
});

it('a shortcut needs its row, with what it does and its keys', () => {
  const row = (text: string) => [[text], ['Ctrl+Z']];
  const problems = (rowIds: string[], text = 'Undo') =>
    shortcutProblems({
      language: 'en',
      pages: [
        {
          address: '/help/en/reference/shortcuts',
          body: [{ kind: 'table', head: [], rows: rowIds.map(() => row(text)), rowIds }],
        } as unknown as DocPage,
      ],
    });
  expect(problems([])).toContain('history.undo: a shortcut without a row');
  expect(problems(['history-undo']).join()).not.toContain('history.undo');
  expect(problems(['history-undo'], '')).toContain('history.undo: a row that misses its words');
});

it('a picture needs its scene, and a scene its document and a page that shows it', () => {
  const scenes = { 'a.png': 'a.words.bineye', 'b.png': 'b.words.bineye' };
  expect(pictureProblems(['a.png', 'b.png', 'a.png'], scenes)).toEqual([]);
  expect(pictureProblems(['a.png', 'b.png', 'c.png'], scenes)).toEqual([
    expect.stringMatching(/^c\.png: a picture without a scene/),
  ]);
  expect(pictureProblems(['a.png'], scenes)).toEqual([
    'b.png: a scene whose picture no page shows',
  ]);
  expect(pictureProblems(['a.png'], { 'a.png': undefined })).toEqual([
    expect.stringMatching(/^a\.png: a scene without a document/),
  ]);
});
