import { CalculatorSheetV2, NumberSheetV2 } from '@shared/format/document';
import { BitOperations } from '@shared/tools/words/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { Edge } from '../features/calculator/graph/edges';
import { useCalculatorStore } from './calculator-store';
import { useDocumentStore } from './document-store';
import { createCalculatorSheet, createNumberSheet } from './document/sheets';

const link: CalculatorNode = {
  id: 'link',
  type: CalculatorNodeTypes.Number,
  x: 0,
  y: 0,
  refId: 'sheet-1',
};

const store = () => useCalculatorStore.getState();
const documentStore = () => useDocumentStore.getState();

/** A calculator sheet 'calc' with `nodes`, shown by the calculator store */
function showCalculator(nodes: CalculatorNode[]) {
  documentStore().addSheet({ ...createCalculatorSheet('calc', 'Calculator A'), nodes });
  store().reset();
  store().setSheet('calc');
}

const calculator = () => documentStore().sheets.calc as CalculatorSheetV2;
const edges = () => calculator().edges;
const nodes = () => calculator().nodes;

beforeEach(() => {
  documentStore().reset();
});

describe('Number Link writes go to the linked number sheet', () => {
  function setup(value: bigint, bits: 8 | 16 | 32 | 64) {
    documentStore().addSheet({
      ...createNumberSheet('sheet-1', 'Number A'),
      int: value,
      intResolution: bits,
    });
    showCalculator([link]);
  }

  const sheet = () => documentStore().sheets['sheet-1'] as NumberSheetV2;

  it('with a width merges only the low bits into the sheet', () => {
    setup(0xff0000ffn, 32);
    store().setNumberNodeLowBits('link', 0n, 8);

    expect(sheet()).toMatchObject({ int: 0xff000000n, intResolution: 32 });
  });

  it('with a width at the resolution writes the whole value', () => {
    setup(0xff0000ffn, 32);
    store().setNumberNodeLowBits('link', 0x11223344n, 32);

    expect(sheet().int).toBe(0x11223344n);
  });

  it('without a width writes the whole value at the sheet resolution', () => {
    setup(0xffffn, 16);
    store().setNumberNodeValue('link', 0x12345n);

    expect(sheet()).toMatchObject({ int: 0x2345n, intResolution: 16 });
  });

  it('the sign sets the top word of the sheet and keeps the others', () => {
    setup(0xffffn, 16);
    documentStore().setNumberSigns('sheet-1', { '1:8': true });
    store().setNumberNodeSign('link', 16, true);

    expect(sheet().signMap).toEqual({ '1:8': true, '0:16': true });
  });
});

describe('connection actions', () => {
  const node = (id: string, fields: object) => ({ id, x: 0, y: 0, ...fields }) as CalculatorNode;
  const number = (id: string) =>
    node(id, {
      type: CalculatorNodeTypes.Number,
      refId: null,
      int: 1n,
      intResolution: 8,
      signMap: {},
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

  beforeEach(() => {
    showCalculator([number('a'), number('b'), and('and', 3), monitor('m'), words('w')]);
  });

  it('connectNodes adds an edge to the document', () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    expect(edges()).toEqual([edge('a:output', 'and:input-a')]);
  });

  it('an action that changes nothing keeps the document as it is', () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    const before = documentStore().sheets;
    store().connectNodes('a', 'output', 'and', 'input-a');
    store().disconnectPoint('b', 'output');
    expect(documentStore().sheets).toBe(before);
  });

  it("connectNodes replaces the receiver's edge", () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    store().connectNodes('b', 'output', 'and', 'input-a');
    expect(edges()).toEqual([edge('b:output', 'and:input-a')]);
  });

  it('disconnectPoint removes every edge of the port, on both ends (no stale transmitter)', () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    store().connectNodes('a', 'output', 'and', 'input-b');
    store().disconnectPoint('and', 'input-a');
    expect(edges()).toEqual([edge('a:output', 'and:input-b')]);

    store().disconnectPoint('a', 'output');
    expect(edges()).toEqual([]);
  });

  it('disconnectTransmitterConnection removes the edge of the receiver', () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    store().connectNodes('a', 'output', 'm', 'input');
    store().disconnectTransmitterConnection('a', 'output', 'm', 'input');
    expect(edges()).toEqual([edge('a:output', 'and:input-a')]);
  });

  it('removeNode removes the node and all its edges, and its z-order entry', () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    store().connectNodes('and', 'output', 'm', 'input');
    store().connectNodes('b', 'output', 'and', 'input-b');
    store().removeNode('and');
    expect(nodes().map(n => n.id)).toEqual(['a', 'b', 'm', 'w']);
    expect(edges()).toEqual([]);
    expect(store().nodeZIndexStack).toEqual(['a', 'b', 'm', 'w']);
  });

  it('lowering an input count removes the edges of the removed inputs', () => {
    store().connectNodes('a', 'output', 'and', 'input-a');
    store().connectNodes('b', 'output', 'and', 'input-c');
    store().connectNodes('and', 'output', 'm', 'input');
    store().updateNodeInputCount('and', 2);
    expect(edges()).toEqual([edge('a:output', 'and:input-a'), edge('and:output', 'm:input')]);
    expect(nodes().find(n => n.id === 'and')).toMatchObject({ inputCount: 2 });
  });

  it('updateComposerWords sets the words; a lower count removes the dropped inputs’ edges', () => {
    documentStore().addNode('calc', {
      id: 'join',
      type: CalculatorNodeTypes.Composer,
      x: 0,
      y: 0,
      composerType: 'integer-words',
      wordBits: 16,
      wordCount: 4,
    });
    store().connectNodes('a', 'output', 'join', 'input-0');
    store().connectNodes('b', 'output', 'join', 'input-3');
    store().connectNodes('join', 'output', 'm', 'input');

    store().updateComposerWords('join', { wordBits: 8 });
    expect(nodes().find(n => n.id === 'join')).toMatchObject({ wordBits: 8, wordCount: 4 });
    expect(edges()).toHaveLength(3);

    store().updateComposerWords('join', { wordCount: 2 });
    expect(nodes().find(n => n.id === 'join')).toMatchObject({ wordBits: 8, wordCount: 2 });
    expect(edges()).toEqual([edge('a:output', 'join:input-0'), edge('join:output', 'm:input')]);

    // Refused (over 1024 bits) or unchanged: the document stays as it is
    const before = documentStore().sheets;
    store().updateComposerWords('join', { wordBits: 512, wordCount: 4 });
    store().updateComposerWords('join', { wordBits: 8 });
    expect(documentStore().sheets).toBe(before);
  });

  it('updateSwitchNodeOn and updateLedMonitorColor write the shown sheet; edges stay', () => {
    documentStore().addNode('calc', { id: 'sw', type: 'switch', x: 0, y: 0, on: false });
    documentStore().addNode('calc', { id: 'led', type: 'monitor', x: 0, y: 0, monitorType: 'led' });
    store().connectNodes('sw', 'output', 'led', 'input');

    store().updateSwitchNodeOn('sw', true);
    expect(nodes().find(n => n.id === 'sw')).toMatchObject({ on: true });
    store().updateLedMonitorColor('led', 'blue');
    expect(nodes().find(n => n.id === 'led')).toMatchObject({ ledColor: 'blue' });
    store().updateLedMonitorColor('led', 'green');
    expect(nodes().find(n => n.id === 'led')).not.toHaveProperty('ledColor');
    expect(edges()).toEqual([edge('sw:output', 'led:input')]);

    const before = documentStore().sheets;
    store().updateSwitchNodeOn('sw', true);
    store().updateLedMonitorColor('led', 'green');
    expect(documentStore().sheets).toBe(before);
  });

  it('toggling an Integer Words word selects it; deselecting removes its edges', () => {
    store().toggleIntegerWordsSelection('w', { bits: 32, index: 1 });
    store().toggleIntegerWordsSelection('w', { bits: 8, index: 0 });
    store().connectNodes('a', 'output', 'w', 'input');
    store().connectNodes('w', 'output-32-1', 'm', 'input');
    expect(nodes().find(n => n.id === 'w')).toMatchObject({
      selections: [
        { bits: 32, index: 1 },
        { bits: 8, index: 0 },
      ],
    });

    store().toggleIntegerWordsSelection('w', { bits: 32, index: 1 });
    expect(nodes().find(n => n.id === 'w')).toMatchObject({
      selections: [{ bits: 8, index: 0 }],
    });
    expect(edges()).toEqual([edge('a:output', 'w:input')]);
  });
});
