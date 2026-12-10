import '@i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { NumberInputNode as NumberInputModel } from '@shared/tools/bitsmixer/projection/sheet';
import type { BmNodeProps } from './bm-node-frame';
import { NumberInputNode } from './number-input-node';

const mockSetInputFields = jest.fn();

jest.mock('@/bitsmixer/stores/sheet-store', () => ({
  useSheetStore: { getState: () => ({ setInputFields: mockSetInputFields }) },
}));
jest.mock('@/bitsmixer/stores/history', () => ({ historyTyping: jest.fn() }));
jest.mock('./bm-node-frame', () => ({
  BmNodeFrame: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('./result-strip', () => ({ ResultStrip: () => null }));

beforeEach(() => {
  mockSetInputFields.mockClear();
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
