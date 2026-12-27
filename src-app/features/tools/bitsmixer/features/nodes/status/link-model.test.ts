/** What a linked Number's mark says and offers in each state */
import { i18n } from '@i18n';
import type { WordsLink } from '@shared/format/bitsmixer/schema';
import { documentValues } from '@shared/tools/words/document-values';
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';
import type { LinkAnswer, LinkedDocument } from '@/bitsmixer/stores/linked-values';
import { linkView } from './link-model';

const link: WordsLink = {
  ...{ kind: 'words', name: 'keys.words.bineye', sheet: 's', node: 'k', port: 'output' },
  ...{ label: 'Key length', value: '32' },
};
const PATH = 'C:\\Cases\\keys.words.bineye';
const number = { text: '32', bits: 8, signed: false } as const;

function view(state: LinkAnswer['state'], document: Partial<LinkedDocument> = {}) {
  const read = { path: PATH, real: PATH, size: 10, mtime: null };
  const answer = {
    ...{ state, number, last: number, label: link.label, from: 'last' },
    document: { link, state, read, ...document },
  } as LinkAnswer;
  const { lines, ...rest } = linkView(answer, link);
  const t = i18n.t as unknown as (key: string, values?: object) => string;
  return { ...rest, said: lines.map(({ key, values }) => t(`tools.bitsmixer.${key}`, values)) };
}

it('has no mark where the link works, and says where the value is from', () => {
  for (const state of ['ready', 'resolving', 'unread'] as const) {
    expect(view(state).glyph).toBeNull();
    expect(view(state).said[0]).toContain('“Key length” of keys.words.bineye');
    expect(view(state).actions).toContain('breakLink');
  }
});

it('says when the value is the open document’s, saved or not', () => {
  const answer = { state: 'ready', number, last: number, label: link.label } as const;
  const said = (from: LinkAnswer['from']) =>
    linkView({ ...answer, from } as LinkAnswer, link).lines.map(({ key }) => key);
  expect([said('open'), said('file')]).toEqual([['link.fromOpen'], ['link.from']]);
});

it.each([
  ['missing', {}, ['locate', 'breakLink']],
  ['gone', {}, ['menuAnother', 'breakLink']],
  ['error', { detail: 'notWords' }, ['locate', 'retry', 'breakLink']],
  ['blocked', { detail: 'denied' }, ['retry', 'breakLink']],
  ['unsupported-here', { detail: 'tooLarge' }, ['locate', 'breakLink']],
] as const)('says that the last value stays: %s', (state, document, actions) => {
  const { glyph, said, actions: offered } = view(state, document);
  expect(glyph).not.toBeNull();
  expect(said).toHaveLength(2);
  expect(said[1]).toBe('The Number keeps the last value');
  expect(offered).toEqual(actions);
  for (const line of said) expect(line).not.toContain('tools.');
});

it('says that a document has no such value, and opens the sheet it was on if that is there', () => {
  const open = (sheet: string) => documentValues([createCalculatorSheet(sheet, 'Keys')]);
  expect(view('gone', { open: open('s') }).actions[0]).toBe('openInWords');
  expect(view('gone', { open: open('other') }).actions).toEqual(['menuAnother', 'breakLink']);
  expect(view('gone').said[0]).toBe('keys.words.bineye has no “Key length”');
});

it('doesn’t say that a value stays where the calculation has none', () => {
  for (const state of ['none', 'float', 'narrow'] as const) {
    expect(view(state).said).toHaveLength(1);
    expect(view(state).actions).toEqual(['openInWords', 'menuAnother', 'breakLink']);
  }
});

it('asks before the file is read: where it is, or really is, or on which computer', () => {
  const waiting = (document: object) =>
    view('awaiting-approval', { read: undefined, path: PATH, ...document });
  expect(waiting({}).said[0]).toContain(PATH);
  expect(waiting({ detail: 'real:D:\\x.bineye' }).said[0]).toContain('D:\\x.bineye');
  expect(waiting({}).actions).toEqual(['allow', 'dontRead']);
  expect(waiting({ detail: 'dontRead' }).actions).toEqual(['allow', 'breakLink']);
  expect(waiting({ network: true }).said[0]).not.toBe(waiting({}).said[0]);
});
