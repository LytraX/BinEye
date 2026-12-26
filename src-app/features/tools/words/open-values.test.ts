/** Words' open document as another tool reads it (open-words.ts) */
import { parseDocument } from '@shared/format/words';
import { onOpenWords, openWords } from '@features/tools/open-words';
import * as words from '@/words/stores';
import './open-values';

const PATH = 'C:\\Cases\\keys.words.bineye';
const at = { x: 0, y: 0 };
const place = { sheet: 's', node: 'a', port: 'output' };

function open(path?: string): void {
  const node = { ...at, id: 'a', type: 'number', refId: null, int: '0x20', intResolution: 8 };
  const nodes = [{ ...node, signMap: {} }];
  const sheet = { id: 's', displayName: 'Keys', type: 'calculator', zoom: 1, pan: at, edges: [] };
  const parsed = parseDocument(
    JSON.stringify({ tool: 'words', version: 2, sheets: [{ ...sheet, nodes }] })
  );
  if (!parsed.success) throw new Error('the test document');
  words.openDocument(parsed.document, { name: 'keys.words.bineye', path });
}
const value = () => openWords()?.values.at(place)?.value;

beforeEach(() => words.closeDocument());

it('is none while nothing is open, and for a new document nobody touched', () => {
  expect(openWords()).toBeNull();
  words.newDocument('calculator');
  expect(openWords()).toBeNull();
});

it('has the values of now, saved or not, and tells of each change', () => {
  open(PATH);
  expect(openWords()).toMatchObject({ name: 'keys.words.bineye', path: PATH });
  expect(value()).toMatchObject({ value: 32n });
  const { values } = openWords() ?? {};
  expect(openWords()?.values).toBe(values);

  const told = jest.fn();
  const stop = onOpenWords(told);
  words.useDocumentStore.getState().setNumberNodeValue('s', 'a', { int: 48n });
  expect(told).toHaveBeenCalled();
  expect(value()).toMatchObject({ value: 48n });
  told.mockClear();
  words.closeDocument();
  expect(told).toHaveBeenCalled();
  stop();
});

it('has no path before its first save', () => {
  open();
  expect(openWords()?.path).toBeNull();
});

it('shows a value’s sheet and selects its node, and says when it has none', () => {
  open(PATH);
  words.addSheet('number');
  expect(openWords()?.show({ sheet: 's', node: 'gone', port: 'output' })).toBe(false);
  expect(openWords()?.show(place)).toBe(true);
  expect(words.useViewStateStore.getState().activeSheetId).toBe('s');
  expect(words.useCalculatorStore.getState().selected).toEqual(['a']);
});
