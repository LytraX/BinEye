/** The list a Number is linked from: its sheets, what can't be chosen, and the search */
import '@i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import { parseDocument } from '@shared/format/words';
import type { WordsLink } from '@shared/format/bitsmixer/schema';
import { linkedFileKey } from '@shared/tools/bitsmixer/links/words-link';
import { documentValues } from '@shared/tools/words/document-values';
import { useLinkedValues } from '@/bitsmixer/stores/linked-values';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { linkNumber } from '@/bitsmixer/features/document/words-links';
import { useValuePicker, WordsValuePicker } from './words-value-picker';

jest.mock('@/bitsmixer/features/document/words-links', () => ({
  linkNumber: jest.fn(),
  chooseWordsFile: jest.fn(() => Promise.resolve(null)),
}));

const at = { x: 0, y: 0 };
const number = (id: string, name: string, int: string) => ({
  ...{ ...at, id, type: 'number', refId: null, int, intResolution: 8, signMap: {}, name },
});
const sheet = (id: string, displayName: string, nodes: object[]) => ({
  ...{ id, displayName, type: 'calculator', zoom: 1, pan: at, nodes, edges: [] },
});
function values(sheets: object[]) {
  const parsed = parseDocument(JSON.stringify({ tool: 'words', version: 2, sheets }));
  if (!parsed.success) throw new Error('the test document');
  return documentValues(parsed.document.sheets);
}
const link: Pick<WordsLink, 'name' | 'path'> = { name: 'keys.words.bineye' };

beforeEach(() => {
  Element.prototype.scrollIntoView = jest.fn();
  useLinkedValues.setState({
    last: {},
    documents: {
      [linkedFileKey(link)]: {
        ...{ link, state: 'ready' },
        values: values([
          sheet('a', 'Key length', [
            number('salt', 'Salt', '0x10'),
            { ...at, id: 'div', type: 'operation', operation: 'div' },
            number('key', 'Key length', '0x20'),
          ]),
          sheet('b', 'Κεφαλίδα', [number('gr', 'Μήκος', '0x3')]),
        ]),
      },
    },
  });
  useSheetStore.setState({
    nodes: [{ ...at, id: 'n', kind: 'input.number', text: '1', bits: 8, signed: false }],
  });
  useValuePicker.setState({ picking: { node: 'n', at } });
  render(<WordsValuePicker />);
});

const rows = () =>
  [...document.querySelectorAll('[data-drop-add-row]')].map(row => row.textContent);
const type = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText('Search…'), { target: { value } });

it('has the sheets as groups, and what can’t be linked with why', () => {
  expect(rows()).toEqual([
    ...['Salt16 · 8 bits', 'DIVno value', 'Key length32 · 8 bits', 'Μήκος3 · 8 bits'],
    'Another file…',
  ]);
  expect(screen.getByText('Κεφαλίδα')).toBeInTheDocument();
  fireEvent.click(screen.getByText('DIV'));
  expect(linkNumber).not.toHaveBeenCalled();
});

it('finds a value by its name before the others of a sheet called like it, and links it', () => {
  type('key length');
  expect(rows()).toEqual(['Key length32 · 8 bits', 'Another file…']);
  fireEvent.keyDown(screen.getByPlaceholderText('Search…'), { key: 'Enter' });
  expect(linkNumber).toHaveBeenCalledWith('n', link, expect.objectContaining({ node: 'key' }));
  expect(useValuePicker.getState().picking).toBeNull();
});

it('finds letters of any alphabet whatever their accents, a number, and a sheet', () => {
  type('μηκος');
  expect(rows()[0]).toBe('Μήκος3 · 8 bits');
  type('16');
  expect(rows()[0]).toBe('Salt16 · 8 bits');
  type('κεφαλιδα');
  expect(rows()).toEqual(['Μήκος3 · 8 bits', 'Another file…']);
});
