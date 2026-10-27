import { BitInt } from '@shared/data-access/bitint';
import { SignMap } from '@shared/data-access/signmap';
import { BitOperations } from '@shared/tools/words/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { Edge } from '../features/calculator/graph/edges';
import { useCalculatorStore } from './calculator-store';

const updateBitsSheet = jest.fn();
const updateCalculatorSheet = jest.fn();

jest.mock('./sheets-store', () => ({
  useSheetsStore: { getState: () => ({ updateBitsSheet, updateCalculatorSheet }) },
}));

const link: CalculatorNode = {
  id: 'link',
  type: CalculatorNodeTypes.Number,
  x: 0,
  y: 0,
  refId: 'sheet-1',
  data: null,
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

describe('connection actions', () => {
  const node = (id: string, fields: object) => ({ id, x: 0, y: 0, ...fields }) as CalculatorNode;
  const number = (id: string) =>
    node(id, {
      type: CalculatorNodeTypes.Number,
      refId: null,
      data: { int: new BitInt(1n, 8), signMap: new SignMap() },
    });
  const and = (id: string, inputCount: number) =>
    node(id, {
      type: CalculatorNodeTypes.Operation,
      operation: BitOperations.BitwiseAnd,
      inputCount,
    });
  const monitor = (id: string) =>
    node(id, {
      type: CalculatorNodeTypes.Monitor,
      monitorType: 'number',
      converters: [],
      signed: false,
    });
  const words = (id: string) =>
    node(id, { type: CalculatorNodeTypes.Selector, selectorType: 'integer-words', selections: [] });
  const edge = (from: string, to: string): Edge => {
    const [fromNode, fromPort] = from.split(':');
    const [toNode, toPort] = to.split(':');
    return { from: { node: fromNode, port: fromPort }, to: { node: toNode, port: toPort } };
  };

  const store = () => useCalculatorStore.getState();

  beforeEach(() => {
    updateCalculatorSheet.mockClear();
    store().reset();
    useCalculatorStore.setState({
      sheetId: 'calc',
      nodes: [number('a'), number('b'), and('and', 3), monitor('m'), words('w')],
    });
  });

  it('connectNodes adds an edge and persists the edges', () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    expect(store().edges).toEqual([edge('a:output', 'and:input-a')]);
    expect(updateCalculatorSheet).toHaveBeenLastCalledWith(
      'calc',
      { edges: store().edges },
      { store: true }
    );
  });

  it("connectNodes replaces the receiver's edge", () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    store().connectNodes('b', 'output', 'and', 'input-a');
    expect(store().edges).toEqual([edge('b:output', 'and:input-a')]);
  });

  it('disconnectPoint removes every edge of the port, on both ends (no stale transmitter)', () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    store().connectNodes('a', 'output', 'and', 'input-b');
    store().disconnectPoint('and', 'input-a');
    expect(store().edges).toEqual([edge('a:output', 'and:input-b')]);

    store().disconnectPoint('a', 'output');
    expect(store().edges).toEqual([]);
  });

  it('disconnectTransmitterConnection removes the edge of the receiver', () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    store().connectNodes('a', 'output', 'm', 'input');
    store().disconnectTransmitterConnection('a', 'output', 'm', 'input');
    expect(store().edges).toEqual([edge('a:output', 'and:input-a')]);
  });

  it('removeNode removes the node and all its edges', () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    store().connectNodes('and', 'output', 'm', 'input');
    store().connectNodes('b', 'output', 'and', 'input-b');
    store().removeNode('and');
    expect(store().nodes.map(n => n.id)).toEqual(['a', 'b', 'm', 'w']);
    expect(store().edges).toEqual([]);
  });

  it('lowering an input count removes the edges of the removed inputs', () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    store().connectNodes('b', 'output', 'and', 'input-c');
    store().connectNodes('and', 'output', 'm', 'input');
    store().updateNodeInputCount('and', 2);
    expect(store().edges).toEqual([edge('a:output', 'and:input-a'), edge('and:output', 'm:input')]);
    expect(store().nodes.find(n => n.id === 'and')).toMatchObject({ inputCount: 2 });
  });

  it('toggling an Integer Words word selects it; deselecting removes its edges', () => {
    store().toggleIntegerWordsSelection('w', { bits: 32, index: 1 });
    store().toggleIntegerWordsSelection('w', { bits: 8, index: 0 });
    store().connectNodes('a', 'output', 'w', 'input');
    store().connectNodes('w', 'output-32-1', 'm', 'input');
    expect(store().nodes.find(n => n.id === 'w')).toMatchObject({
      selections: [
        { bits: 32, index: 1 },
        { bits: 8, index: 0 },
      ],
    });

    store().toggleIntegerWordsSelection('w', { bits: 32, index: 1 });
    expect(store().nodes.find(n => n.id === 'w')).toMatchObject({
      selections: [{ bits: 8, index: 0 }],
    });
    expect(store().edges).toEqual([edge('a:output', 'w:input')]);
  });
});
