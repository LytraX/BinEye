import { isKnownNode, NODE_SUBTYPES } from '@shared/format/words';
import type { BitOperation } from '@shared/domain/blocks';
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import * as calculator from '@/words/stores/document/calculator-sheet';
import { getNodeConnectionDefinitions } from '../helpers/connection-helpers';
import { droppedWire } from '../helpers/wire-rules';
import { NODE_MODELS } from './models';
import { estimatedSizes } from './node-sizes';

type Size = [width: number, height: number];

/** `offsetWidth` and `offsetHeight` in the app, with nothing wired and with 8, 64 and 256 bits */
const MEASURED: Record<string, Size[]> = {
  number: [[200, 149], [200, 149], [354, 159], [354, 253]],
  'mapper.bits': [[360, 158], [360, 158], [383, 164], [511, 580]],
  'mapper.color32': [[384, 375], [384, 375], [384, 375], [384, 375]],
  'selector.integer-words': [[280, 84], [322, 188], [322, 288], [422, 412]],
  'selector.color-rgba': [[200, 249], [200, 249], [200, 249], [200, 249]],
  'selector.bit-range': [[280, 176], [280, 140], [280, 140], [280, 140]],
  'composer.integer-words': [[300, 141], [300, 107], [300, 107], [300, 107]],
  'composer.color-rgba': [[210, 283], [210, 249], [210, 249], [210, 249]],
  'converter.endianness': [[240, 84], [240, 92], [240, 92], [240, 200]],
  'monitor.number': [[202, 108], [202, 275], [346, 289], [346, 500]],
  'monitor.color': [[202, 108], [202, 108], [376, 247], [376, 247]],
  'monitor.bits': [[202, 108], [360, 158], [383, 164], [511, 580]],
  'monitor.led': [[202, 156], [202, 156], [204, 171], [578, 171]],
  switch: [[200, 86], [200, 86], [200, 86], [200, 86]],
  reroute: [[32, 32], [32, 32], [32, 32], [32, 32]],
  'bitwise-not': [[360, 146], [360, 146], [394, 150], [394, 244]],
  'bitwise-and': [[360, 146], [360, 146], [394, 150], [394, 244]],
  'bitwise-or': [[360, 146], [360, 146], [394, 150], [394, 244]],
  'bitwise-xor': [[360, 146], [360, 146], [394, 150], [394, 221]],
  'shift-left': [[360, 205], [360, 205], [394, 209], [394, 280]],
  'shift-right': [[360, 205], [360, 205], [394, 209], [394, 280]],
  'shift-right-unsigned': [[360, 205], [360, 205], [394, 209], [394, 280]],
  add: [[360, 172], [360, 172], [394, 200], [394, 366]],
  sub: [[360, 172], [360, 172], [394, 176], [394, 247]],
  mul: [[360, 172], [360, 172], [394, 205], [394, 400]],
  div: [[360, 172], [360, 218], [394, 222], [394, 294]],
  mod: [[360, 146], [360, 146], [394, 150], [394, 221]],
  negate: [[360, 172], [360, 172], [394, 200], [394, 366]],
  absolute: [[360, 172], [360, 172], [394, 176], [394, 270]],
  min: [[360, 146], [360, 146], [394, 150], [394, 244]],
  max: [[360, 146], [360, 146], [394, 150], [394, 244]],
  'rotate-left': [[360, 205], [360, 205], [394, 209], [394, 303]],
  'rotate-right': [[360, 205], [360, 205], [394, 209], [394, 303]],
  popcount: [[360, 146], [360, 146], [394, 150], [394, 221]],
  'leading-zeros': [[360, 146], [360, 146], [394, 150], [394, 221]],
  'trailing-zeros': [[360, 146], [360, 146], [394, 150], [394, 221]],
  'highest-bit': [[360, 146], [360, 146], [394, 150], [394, 221]],
  parity: [[360, 146], [360, 146], [360, 146], [360, 146]],
  'bit-test': [[360, 183], [360, 183], [360, 183], [360, 183]],
  equals: [[360, 146], [360, 146], [360, 146], [360, 146]],
  'not-equals': [[360, 146], [360, 146], [360, 146], [360, 146]],
  'less-than': [[360, 146], [360, 146], [360, 146], [360, 146]],
  'less-or-equal': [[360, 146], [360, 146], [360, 146], [360, 146]],
  'sign-extend': [[360, 192], [360, 192], [360, 192], [360, 192]],
  'zero-extend': [[360, 192], [360, 192], [360, 192], [360, 192]],
  truncate: [[360, 192], [360, 192], [360, 192], [360, 192]],
  resize: [[360, 192], [360, 192], [360, 192], [360, 192]],
  'as-signed': [[360, 146], [360, 146], [394, 150], [394, 244]],
  'as-unsigned': [[360, 146], [360, 146], [394, 150], [394, 244]],
  'bitwise-nand': [[360, 146], [360, 146], [394, 150], [394, 244]],
  'bitwise-nor': [[360, 146], [360, 146], [394, 150], [394, 244]],
  'bitwise-xnor': [[360, 146], [360, 146], [394, 150], [394, 244]],
  'half-adder': [[360, 192], [360, 192], [394, 196], [394, 291]],
  'full-adder': [[360, 192], [360, 192], [394, 196], [394, 314]],
  mux: [[360, 146], [360, 146], [360, 146], [360, 146]],
  'float-add': [[360, 322], [360, 322], [394, 322], [394, 323]],
  'float-sub': [[360, 322], [360, 322], [394, 322], [394, 322]],
  'float-mul': [[360, 322], [360, 322], [394, 322], [394, 322]],
  'float-div': [[360, 344], [360, 344], [394, 344], [394, 344]],
  'float-sqrt': [[360, 278], [360, 278], [394, 278], [394, 278]],
  'float-fma': [[360, 322], [360, 322], [394, 322], [394, 323]],
  'float-negate': [[360, 192], [360, 192], [394, 192], [394, 193]],
  'float-absolute': [[360, 192], [360, 192], [394, 192], [394, 193]],
  'float-min': [[360, 214], [360, 214], [394, 214], [394, 215]],
  'float-max': [[360, 214], [360, 214], [394, 214], [394, 215]],
  'float-equals': [[360, 214], [360, 214], [360, 214], [360, 214]],
  'float-less-than': [[360, 214], [360, 214], [360, 214], [360, 214]],
  'float-less-or-equal': [[360, 214], [360, 214], [360, 214], [360, 214]],
  'float-unordered': [[360, 214], [360, 214], [360, 214], [360, 214]],
  'int-to-float': [[360, 278], [360, 278], [394, 278], [394, 279]],
  'float-to-int': [[360, 300], [394, 300], [394, 300], [394, 300]],
  'float-convert': [[360, 364], [394, 364], [394, 364], [394, 364]],
};
const WIDTHS = [0, 8, 64, 256];
/** A place may take more room than the node, and never less */
const SPARE = 40;

const OPERATIONS: readonly string[] = NODE_SUBTYPES.operation.known;
const KINDS = Object.keys(NODE_MODELS).filter(kind => kind !== 'operation');

/** One node with every input it has wired to a Number of so many bits */
function estimated(called: string, bits: number): Size {
  const models = NODE_MODELS as Record<string, { create(...args: unknown[]): CalculatorNode }>;
  const node = OPERATIONS.includes(called)
    ? models.operation.create({ x: 0, y: 0 }, { operation: called as BitOperation })
    : models[called].create({ x: 0, y: 0 }, called === 'number' ? { refId: null } : {});
  const source = models.number.create({ x: 0, y: 0 }, { refId: null });
  const value = { int: BigInt('0x' + '9c'.repeat(bits / 8 || 1)), intResolution: bits as 8 };
  let sheet = createCalculatorSheet('c', 'C');
  for (const one of [source, node]) {
    sheet = calculator.addNode(sheet, one as never);
    if (bits && isKnownNode(one) && one.type === 'number')
      sheet = calculator.setNumberNodeValue(sheet, one.id, value);
  }
  const [out] = getNodeConnectionDefinitions(source).filter(p => p.type === 'transmitter');
  for (const port of getNodeConnectionDefinitions(node)) {
    if (!bits || port.type !== 'receiver') continue;
    const [from, to] = [
      { node: source.id, port: out.id },
      { node: node.id, port: port.id },
    ];
    const nodes = sheet.nodes as CalculatorNode[];
    if (droppedWire(nodes, sheet.edges, from, to, null))
      sheet = calculator.connect(sheet, from, to, {});
  }
  const nodes = sheet.nodes as CalculatorNode[];
  const { width, height } = estimatedSizes(nodes, sheet.edges, new Map()).get(node.id)!;
  return [width, height];
}

describe('the sizes Words nodes will be drawn with', () => {
  it('are known for every type', () => {
    expect(Object.keys(MEASURED).sort()).toEqual([...KINDS, ...OPERATIONS].sort());
  });

  it.each(Object.keys(MEASURED))('hold a %s as the app draws it', called => {
    WIDTHS.forEach((bits, i) => {
      const [width, height] = estimated(called, bits);
      const [drawnWidth, drawnHeight] = MEASURED[called][i];
      const spare = [width - drawnWidth, height - drawnHeight];
      const fits = spare.every(left => left >= 0 && left <= SPARE);
      expect({ bits, spare, fits }).toMatchObject({ fits: true });
    });
  });
});
