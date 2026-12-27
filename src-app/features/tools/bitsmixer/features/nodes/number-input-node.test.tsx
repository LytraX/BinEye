import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Activity, type ReactNode } from 'react';
import type { NumberInputNode as NumberInputModel } from '@shared/tools/bitsmixer/projection/sheet';
import type { BmNodeProps } from './bm-node-frame';
import { NumberInputNode } from './number-input-node';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useLinkedValues, type LinkedDocument } from '@/bitsmixer/stores/linked-values';
import { linkedFileKey } from '@shared/tools/bitsmixer/links/words-link';
import type { WordsLink } from '@shared/format/bitsmixer/schema';

const mockSetInputFields = jest.fn();

jest.mock('./bm-node-frame', () => ({
  BmNodeFrame: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('./result-strip', () => ({ ResultStrip: () => null }));

beforeEach(() => {
  mockSetInputFields.mockClear();
  useSheetStore.setState({ setInputFields: mockSetInputFields });
});

function showFloat(text: string, widthChosen = false) {
  const props = {
    node: {
      id: 'value',
      kind: 'input.number',
      x: 0,
      y: 0,
      text,
      bits: 8,
      signed: false,
      widthChosen,
    },
  } as BmNodeProps<NumberInputModel>;
  render(<NumberInputNode {...props} />);
  fireEvent.click(screen.getByRole('radio', { name: 'Integer' }));
}

it.each([
  ['1000.5', '1000', 16, false],
  ['-2.5', '-2', 8, true],
])('adapts the truncated value of %s in Auto', (float, text, bits, signed) => {
  showFloat(float);
  expect(mockSetInputFields).toHaveBeenCalledWith('value', { text, bits, signed });
});

it.each([
  ['1000.5', '255'],
  ['-2.5', '0'],
])('clamps %s at the chosen width', (float, text) => {
  showFloat(float, true);
  expect(mockSetInputFields).toHaveBeenCalledWith('value', { text });
});

it.each(['NaN', 'Infinity', '-Infinity'])('keeps %s in Float and shows a refusal', float => {
  showFloat(float);
  expect(mockSetInputFields).not.toHaveBeenCalled();
  expect(screen.getByRole('radio', { name: 'Float' })).toBeChecked();
  expect(screen.getByRole('alert')).toHaveTextContent(/integer/i);
});

it('keeps a finite Float when its exact integer needs more than 1024 bits in Auto', () => {
  showFloat(String(-Number.MAX_VALUE));
  expect(mockSetInputFields).not.toHaveBeenCalled();
  expect(screen.getByRole('radio', { name: 'Float' })).toBeChecked();
  expect(screen.getByRole('alert')).toHaveTextContent('1,024 bits');
});

describe('linked to Words', () => {
  const link: WordsLink = {
    ...{ kind: 'words', name: 'keys.words.bineye', sheet: 's', node: 'k', port: 'output' },
    ...{ label: 'Key length', value: '32' },
  };
  function show(state: LinkedDocument['state'], value?: object | null) {
    const at = () =>
      value === undefined ? undefined : { sheet: 's', node: 'k', label: 'Key size', value };
    const document = { link, state, values: { at, list: () => [] } } as unknown as LinkedDocument;
    useLinkedValues.setState({ last: {}, documents: { [linkedFileKey(link)]: document } });
    const node = {
      ...{ id: 'value', kind: 'input.number', x: 0, y: 0 },
      ...{ text: '32', bits: 8, signed: false, widthChosen: true, link },
    };
    render(<NumberInputNode {...({ node } as BmNodeProps<NumberInputModel>)} />);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  }

  it.each([
    ...['1.5', '1e3', 'abc', '-0x10', ''].map(text => [text, text]),
    ['999…', '9'.repeat(5000)],
  ])('is drawn whatever its text is, though no document gives it “%s”', (_, text) => {
    useLinkedValues.setState({ last: {}, documents: {} });
    const node = {
      ...{ id: 'value', kind: 'input.number', x: 0, y: 0, text, bits: 8, signed: false },
      ...{ widthChosen: true, link: { ...link, value: text, label: 'x'.repeat(100_000) } },
    };
    render(<NumberInputNode {...({ node } as BmNodeProps<NumberInputModel>)} />);
    expect(screen.getByText('From Words')).toBeInTheDocument();
  });

  it('shows the value of now under its name of now, with nothing to type in', () => {
    show('ready', { value: 0xfffen, bits: 16, signed: true });
    expect(screen.getByText('Key size')).toBeInTheDocument();
    expect(screen.getByText('-2')).toBeInTheDocument();
    expect(screen.getByText('16 BIT')).toBeInTheDocument();
  });

  it.each([
    ['no value', null, 'IN WORDS'],
    ['a float', { value: 1n, bits: 64, signed: false, float: 'binary64' }, 'NOT A WHOLE NUMBER'],
    ['one bit', { value: 1n, bits: 1, signed: false }, 'ONE BIT'],
  ])('says that it has none for %s', (_what, value, why) => {
    show('ready', value);
    expect(screen.getByText('No value')).toBeInTheDocument();
    expect(screen.getByText(why)).toBeInTheDocument();
    expect(screen.queryByText('32')).toBeNull();
  });

  it('shows the value that came while the tool was hidden', () => {
    const has = (value: bigint) => {
      const values = {
        at: () => ({ label: 'Key length', value: { value, bits: 8, signed: false } }),
        list: () => [],
      };
      const document = { link, state: 'ready', values } as unknown as LinkedDocument;
      useLinkedValues.setState({ last: {}, documents: { [linkedFileKey(link)]: document } });
    };
    has(48n);
    const node = {
      ...{ id: 'value', kind: 'input.number', x: 0, y: 0, text: '32', bits: 8, signed: false },
      ...{ widthChosen: true, link },
    };
    const number = (selected: boolean) => (
      <NumberInputNode {...({ node, selected } as unknown as BmNodeProps<NumberInputModel>)} />
    );
    const page = (mode: 'visible' | 'hidden', shown: ReactNode) => (
      <Activity mode={mode}>{shown}</Activity>
    );
    const { rerender } = render(page('visible', number(false)));
    // Drawn again with the value it had, as when it's selected
    const selected = number(true);
    rerender(page('visible', selected));
    rerender(page('hidden', selected));
    act(() => has(7n));
    rerender(page('visible', selected));
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('shows the last value while the document can’t be read', () => {
    show('missing');
    expect(screen.getByText('32')).toBeInTheDocument();
    expect(screen.getByText('Key length')).toBeInTheDocument();
  });
});
