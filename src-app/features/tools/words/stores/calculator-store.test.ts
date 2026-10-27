import { BitInt } from '@shared/data-access/bitint';
import { SignMap } from '@shared/data-access/signmap';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from './calculator-store';

const updateBitsSheet = jest.fn();

jest.mock('./sheets-store', () => ({
  useSheetsStore: { getState: () => ({ updateBitsSheet, updateCalculatorSheet: jest.fn() }) },
}));

const link: CalculatorNode = {
  id: 'link',
  type: CalculatorNodeTypes.Number,
  x: 0,
  y: 0,
  refId: 'sheet-1',
  data: null,
  connections: {},
};

function setup(value: bigint, bits: 8 | 16 | 32 | 64) {
  updateBitsSheet.mockClear();
  useCalculatorStore.getState().reset();
  useCalculatorStore.setState({ nodes: [link] });
  useCalculatorStore.getState().bitsSheetReferences.set('sheet-1', {
    id: 'sheet-1',
    displayName: 'Number A',
    int: new BitInt(value, bits),
    signMap: new SignMap(),
  });
}

const referenceInt = () =>
  useCalculatorStore.getState().bitsSheetReferences.get('sheet-1')?.int as BitInt;

describe('updateNumberNodeReference', () => {
  it('with a width merges only the low bits into the reference and sends the merged value', () => {
    setup(0xff0000ffn, 32);
    useCalculatorStore.getState().updateNumberNodeReference('link', { int: 0n }, { width: 8 });

    expect(referenceInt().getValue()).toBe(0xff000000n);
    expect(referenceInt().getResolution()).toBe(32);
    expect(updateBitsSheet).toHaveBeenCalledWith('sheet-1', {
      int: 0xff000000n,
      signMap: undefined,
    });
  });

  it('with a width at the resolution writes the whole value', () => {
    setup(0xff0000ffn, 32);
    useCalculatorStore
      .getState()
      .updateNumberNodeReference('link', { int: 0x11223344n }, { width: 32 });

    expect(referenceInt().getValue()).toBe(0x11223344n);
    expect(updateBitsSheet).toHaveBeenCalledWith('sheet-1', {
      int: 0x11223344n,
      signMap: undefined,
    });
  });

  it('without a width writes the whole value at the reference resolution', () => {
    setup(0xffffn, 16);
    useCalculatorStore.getState().updateNumberNodeReference('link', { int: 0x12345n });

    expect(referenceInt().getValue()).toBe(0x2345n);
    expect(referenceInt().getResolution()).toBe(16);
    expect(updateBitsSheet).toHaveBeenCalledWith('sheet-1', { int: 0x2345n, signMap: undefined });
  });
});
